import json
import math
from collections import defaultdict
from dataclasses import asdict, dataclass
from datetime import date, datetime, timedelta

from rapidfuzz.distance import DamerauLevenshtein

from .contracts import local_start, public_id

MATCHER_VERSION = "2.0.0"
# Inputs to the match-probability model, in the order its weights are stored.
FEATURES = ("similarity", "prefix", "amount_equal", "amount_gap", "date_gap", "lead_forward", "lead_reverse")
SPLIT_CANDIDATES = 8      # same-reference settlements searched for a split payment
SPLIT_PARTS = 4           # most parts one payment may be split into
BATCH_CANDIDATES = 12      # ledger rows searched for one payout; a whole collection day may be any size
PREFIX_MIN = 10           # a shorter reference must keep this many characters to count as truncated
BLOCK = 6                 # reference prefix/suffix length used to find unequal-amount candidates
AMOUNT_TOLERANCE = 0.05   # largest relative amount difference a model candidate may have,
AMOUNT_FLOOR = 1000       # ...or this many paise, whichever is larger


@dataclass(frozen=True)
class Rules:
    minimum_score: int = 88
    minimum_margin: int = 8
    date_window: int = 4
    grace_hours: int = 0
    # Optional match-probability model: {"weights": {name: float}, "intercept": float, "threshold": float}.
    # Without one, the fuzzy pass uses the score floor and margin above.
    model: dict | None = None

    def __post_init__(self):
        integers = (self.minimum_score, self.minimum_margin, self.date_window, self.grace_hours)
        if (any(type(value) is not int for value in integers) or
                not (1 <= self.minimum_score <= 100 and 1 <= self.minimum_margin <= 100 and
                     0 <= self.date_window <= 31 and 0 <= self.grace_hours <= 720)):
            raise ValueError("Invalid matcher rules")
        if self.model is not None:
            weights = self.model.get("weights", {})
            numbers = [*weights.values(), self.model.get("intercept"), self.model.get("threshold")]
            if (set(weights) != set(FEATURES) or any(type(value) not in (int, float) for value in numbers)
                    or not 0 < self.model["threshold"] < 1):
                raise ValueError("Invalid match-probability model")

    def data(self):
        """Serializable rules; a configuration without a model keeps its original shape and hash."""
        values = asdict(self)
        if self.model is None:
            del values["model"]
        return values

    @classmethod
    def read(cls, path):
        return cls(**json.loads(path.read_text(encoding="utf-8")))


@dataclass(frozen=True, slots=True, eq=False)
class Payment:
    id: int
    kind: str
    source: str
    external_id: str
    merchant: str
    account: str
    reference: str
    currency: str
    gross: int
    business_date: date
    deadline_at: datetime | None = None
    available_at: datetime | None = None
    net: int | None = None
    fee: int | None = None
    utr: str | None = None
    entry_type: str = "payment"

    @property
    def key(self):
        return public_id(self.source, self.external_id)

    @property
    def scope(self):
        return self.merchant, self.account, self.currency


def evidence(ledger, settlement, score):
    return dict(ledger=ledger.key, settlement=settlement.key, settlements=[settlement.key], score=score,
                ledger_reference=ledger.reference, settlement_reference=settlement.reference,
                amount_difference=settlement.gross - ledger.gross,
                date_difference=(settlement.business_date - ledger.business_date).days)


def group_evidence(ledgers, settlements, method):
    """Evidence shared by every member of a split payment or batch payout."""
    first, last = min(row.business_date for row in settlements), max(row.business_date for row in settlements)
    return dict(settlement=settlements[0].key, settlements=sorted(row.key for row in settlements),
                group_ledgers=sorted(row.key for row in ledgers), score=100,
                settlement_reference=settlements[0].reference,
                amount_difference=sum(row.gross for row in settlements) - sum(row.gross for row in ledgers),
                parts=len(settlements) if method == "split" else len(ledgers),
                date_difference=(last - min(row.business_date for row in ledgers)).days,
                first_settlement_date=first.isoformat())


def score_reference(left, right):
    distance = DamerauLevenshtein.distance(left, right)
    width = max(len(left), len(right))
    return ((width - distance) * 100) // width


def truncated(left, right):
    short, long = sorted((left, right), key=len)
    return len(short) >= PREFIX_MIN and short != long and long.startswith(short)


def utr_conflict(left, right):
    return bool(left.utr and right.utr and left.utr != right.utr)


def tolerance(left, right):
    return max(AMOUNT_FLOOR, AMOUNT_TOLERANCE * max(left.gross, right.gross))


def features(left, right, similarity, lead_forward, lead_reverse, window):
    return (similarity / 100, float(truncated(left.reference, right.reference)), float(left.gross == right.gross),
            min(1.0, abs(right.gross - left.gross) / tolerance(left, right)),
            (right.business_date - left.business_date).days / max(1, window),
            lead_forward / 100, lead_reverse / 100)


def probability(model, values):
    z = model["intercept"] + sum(model["weights"][name] * value for name, value in zip(FEATURES, values))
    return 1 / (1 + math.exp(-max(-60.0, min(60.0, z))))


def subset_sums(rows, target, minimum, limit=2):
    """Find up to `limit` subsets of at least `minimum` rows whose gross adds up to target."""
    rows = sorted(rows, key=lambda row: (row.gross, row.key))
    half = len(rows) // 2
    left_side, right_side = rows[:half], rows[half:]

    def enumerate_half(items):
        sums = defaultdict(list)
        for mask in range(1 << len(items)):
            total = size = 0
            for bit, row in enumerate(items):
                if mask >> bit & 1:
                    total += row.gross
                    size += 1
                    if total > target:
                        break
            else:
                sums[total].append((mask, size))
        return sums

    right_sums = enumerate_half(right_side)
    found = []
    for total, masks in sorted(enumerate_half(left_side).items()):
        for left_mask, left_size in masks:
            for right_mask, right_size in right_sums.get(target - total, ()):
                if left_size + right_size < minimum:
                    continue
                found.append([row for bit, row in enumerate(left_side) if left_mask >> bit & 1] +
                             [row for bit, row in enumerate(right_side) if right_mask >> bit & 1])
                if len(found) >= limit:
                    return found
    return found


def match(ledgers, settlements, rules, *, progress=None, pairs=None):
    """Link ledger rows to settlements, strongest evidence first, and hold anything uncertain for review.

    Returns links {ledger: (settlements, method, proof)}, unresolved {ledger: evidence} and
    duplicates {ledger: [extra settlements]}. When `pairs` is a list, every model candidate pair is
    appended to it as (ledger key, settlement key, features) for offline training.
    """
    ledgers = sorted(ledgers, key=lambda row: row.key)
    settlements = sorted((row for row in settlements if row.entry_type == "payment"), key=lambda row: row.key)
    by_reference, by_amount, by_utr, by_block = (defaultdict(list) for _ in range(4))
    for row in settlements:
        by_reference[(*row.scope, row.reference)].append(row)
        by_amount[(*row.scope, row.gross, row.business_date)].append(row)
        if row.utr:
            by_utr[(*row.scope, row.utr)].append(row)
        if len(row.reference) >= BLOCK + 2:
            by_block[(*row.scope, "^", row.reference[:BLOCK])].append(row)
            by_block[(*row.scope, "$", row.reference[-BLOCK:])].append(row)
    links, unresolved, duplicates = {}, {}, {}
    used, held, held_ledgers = set(), set(), set()

    def eligible(left, right):
        return 0 <= (right.business_date - left.business_date).days <= rules.date_window

    def free(right):
        return right not in used and right not in held

    def accept(left, rights, method, proof):
        links[left] = tuple(rights), method, proof
        used.update(rights)

    def reason_for(method):
        return {"utr": "unique_utr_or_observed_original", "exact": "unique_exact_or_observed_original",
                "diagnostic": "unique_exact_reference_with_unequal_amount"}[method]

    def keyed_pass(method, lookup, wanted):
        if progress:
            progress(method)
        forward, reverse = {}, defaultdict(list)
        for left in ledgers:
            if left in links or left in held_ledgers:
                continue
            key = lookup(left)
            if key is None:
                continue
            candidates = [right for right in by_reference[key] if eligible(left, right) and free(right)
                          and not utr_conflict(left, right) and wanted(left, right)] if method != "utr" else [
                          right for right in by_utr[key] if eligible(left, right) and free(right)]
            if candidates:
                forward[left] = candidates
                for right in candidates:
                    reverse[right].append(left)
        for left, candidates in forward.items():
            items = [evidence(left, row, 100) for row in candidates]
            if all(len(reverse[row]) == 1 for row in candidates):
                if len(candidates) == 1:
                    accept(left, candidates, method, {**items[0], "reason": reason_for(method),
                                                      "runner_up": None, "candidates": items})
                    continue
                same_amount = len({row.gross for row in candidates}) == 1
                if method in ("exact", "utr") and same_amount and len({row.source for row in candidates}) == 1:
                    ordered = sorted(candidates, key=lambda row: (row.business_date, row.available_at))
                    first, second = ordered[:2]
                    if (first.business_date, first.available_at) != (second.business_date, second.available_at):
                        accept(left, [first], method, {**evidence(left, first, 100), "reason": reason_for(method),
                                                       "runner_up": 100, "candidates": items})
                        duplicates[left] = ordered[1:]
                        held.update(ordered[1:])
                        continue
            held_ledgers.add(left)
            held.update(candidates)
            unresolved[left] = {"reason": f"competing_{method}_claims", "candidates": items}

    keyed_pass("utr", lambda left: (*left.scope, left.utr) if left.utr else None, lambda left, right: True)
    keyed_pass("exact", lambda left: (*left.scope, left.reference), lambda left, right: left.gross == right.gross)
    split_pass(ledgers, by_reference, links, held_ledgers, eligible, free, accept, progress)
    keyed_pass("diagnostic", lambda left: (*left.scope, left.reference),
               lambda left, right: left.gross != right.gross)
    if rules.model is None:
        legacy_fuzzy(ledgers, by_amount, links, held_ledgers, unresolved, free, accept, rules, progress)
    else:
        model_fuzzy(ledgers, by_amount, by_block, links, held_ledgers, unresolved, eligible, free, accept, rules,
                    progress, pairs)
    batch_pass(ledgers, settlements, links, held_ledgers, unresolved, eligible, free, accept, held, rules, progress)
    return links, unresolved, duplicates


def split_pass(ledgers, by_reference, links, held_ledgers, eligible, free, accept, progress):
    """One ledger row paid in several parts that share its reference and add up to its gross."""
    if progress:
        progress("split")
    claimants = defaultdict(int)
    for left in ledgers:
        if left not in links and left not in held_ledgers:
            claimants[(*left.scope, left.reference)] += 1
    for left in ledgers:
        if left in links or left in held_ledgers or claimants[(*left.scope, left.reference)] != 1:
            continue
        candidates = [right for right in by_reference[(*left.scope, left.reference)]
                      if eligible(left, right) and free(right) and not utr_conflict(left, right)
                      and right.gross < left.gross]
        if not 2 <= len(candidates) <= SPLIT_CANDIDATES:
            continue
        solutions = [rows for rows in subset_sums(candidates, left.gross, 2) if len(rows) <= SPLIT_PARTS]
        if len(solutions) == 1:
            parts = sorted(solutions[0], key=lambda row: (row.business_date, row.key))
            accept(left, parts, "split", {**group_evidence([left], parts, "split"), "ledger": left.key,
                                          "ledger_reference": left.reference, "reason": "unique_parts_sum_to_gross",
                                          "candidates": [evidence(left, row, 100) for row in candidates]})


def legacy_fuzzy(ledgers, by_amount, links, held_ledgers, unresolved, free, accept, rules, progress):
    """Score-floor and margin rule used when no probability model is configured."""
    if progress:
        progress("fuzzy")
    forward, reverse = defaultdict(list), defaultdict(list)
    for left in ledgers:
        if left in links or left in held_ledgers:
            continue
        for offset in range(rules.date_window + 1):
            for right in by_amount[(*left.scope, left.gross, left.business_date + timedelta(days=offset))]:
                if not free(right) or utr_conflict(left, right):
                    continue
                score = score_reference(left.reference, right.reference)
                if score >= max(1, rules.minimum_score - rules.minimum_margin):
                    forward[left].append((score, right))
                    reverse[right].append((score, left))

    def rank(pairs):
        return sorted(pairs, key=lambda pair: (-pair[0], pair[1].key))

    for left, pairs in forward.items():
        ranked = rank(pairs)
        score, right = ranked[0]
        runner = ranked[1][0] if len(ranked) > 1 else None
        contenders = rank(reverse[right])
        reverse_runner = contenders[1][0] if len(contenders) > 1 else None
        items = [evidence(left, row, value) for value, row in ranked]
        reverse_items = [evidence(row, right, value) for value, row in contenders if row != left]
        if (score >= rules.minimum_score and (runner is None or score - runner >= rules.minimum_margin)
                and contenders[0][1] == left
                and (reverse_runner is None or score - reverse_runner >= rules.minimum_margin)):
            accept(left, [right], "fuzzy", {**evidence(left, right, score), "runner_up": runner,
                                            "reverse_runner_up": reverse_runner, "candidates": items + reverse_items,
                                            "reason": "reciprocal_top_score_and_margin"})
        else:
            unresolved[left] = dict(reason="below_score_or_reciprocal_margin",
                                    candidates=items + reverse_items, runner_up=runner,
                                    reverse_runner_up=reverse_runner)


def model_candidates(ledgers, by_amount, by_block, links, held_ledgers, eligible, free, rules):
    """Pairs worth scoring: equal amounts in the date window, or a shared reference prefix or suffix
    with an amount within tolerance. Scored by reference similarity, kept if similar or truncated."""
    forward, reverse = defaultdict(dict), defaultdict(dict)
    for left in ledgers:
        if left in links or left in held_ledgers:
            continue
        seen = {}
        for offset in range(rules.date_window + 1):
            for right in by_amount[(*left.scope, left.gross, left.business_date + timedelta(days=offset))]:
                seen[right] = None
        if len(left.reference) >= BLOCK + 2:
            for key in ((*left.scope, "^", left.reference[:BLOCK]), (*left.scope, "$", left.reference[-BLOCK:])):
                for right in by_block[key]:
                    if eligible(left, right) and abs(right.gross - left.gross) <= tolerance(left, right):
                        seen[right] = None
        for right in seen:
            if not free(right) or utr_conflict(left, right):
                continue
            score = score_reference(left.reference, right.reference)
            if score >= 50 or truncated(left.reference, right.reference):
                forward[left][right] = score
                reverse[right][left] = score
    return forward, reverse


def model_fuzzy(ledgers, by_amount, by_block, links, held_ledgers, unresolved, eligible, free, accept, rules,
                progress, pairs):
    """Accept a pair when the model's match probability clears the threshold and both rows prefer it."""
    if progress:
        progress("fuzzy")
    model = rules.model
    forward, reverse = model_candidates(ledgers, by_amount, by_block, links, held_ledgers, eligible, free, rules)

    def lead(scores, own, exclude):
        others = [value for row, value in scores.items() if row is not exclude]
        return own - max(others) if others else 100

    scored = defaultdict(list)
    for left, options in forward.items():
        for right, score in options.items():
            values = features(left, right, score, lead(options, score, right), lead(reverse[right], score, left),
                              rules.date_window)
            chance = probability(model, values)
            scored[left].append((chance, score, right))
            if pairs is not None:
                pairs.append((left.key, right.key, values))
    # A settlement prefers the ledger row with the highest probability; a tie means it prefers none.
    best_for_settlement = {}
    for left, options in scored.items():
        for chance, _, right in options:
            prior = best_for_settlement.get(right)
            if prior is None or chance > prior[0]:
                best_for_settlement[right] = (chance, left)
            elif chance == prior[0]:
                best_for_settlement[right] = (chance, None)
    ordered = sorted(scored, key=lambda row: row.key)
    ranking = {left: sorted(scored[left], key=lambda item: (-item[0], item[2].key)) for left in ordered}
    for left in ordered:
        chance, score, right = ranking[left][0]
        if chance >= model["threshold"] and best_for_settlement[right][1] is left and free(right):
            items = [{**evidence(left, row, value), "probability": round(p, 4)} for p, value, row in ranking[left]]
            rivals = [{**evidence(row, right, reverse[right][row]), "probability": None}
                      for row in sorted(reverse[right], key=lambda row: row.key) if row is not left]
            accept(left, [right], "fuzzy", {**evidence(left, right, score), "probability": round(chance, 4),
                                            "runner_up": ranking[left][1][1] if len(ranking[left]) > 1 else None,
                                            "candidates": items + rivals,
                                            "reason": "reciprocal_top_probability_above_threshold"})
    # A row whose candidates were all taken by confident links has no candidate left: it is not a review case.
    for left in ordered:
        if left in links:
            continue
        remaining = [(p, value, row) for p, value, row in ranking[left] if free(row)]
        if not remaining:
            continue
        chance, _, right = remaining[0]
        items = [{**evidence(left, row, value), "probability": round(p, 4)} for p, value, row in remaining]
        rivals = [{**evidence(row, right, reverse[right][row]), "probability": None}
                  for row in sorted(reverse[right], key=lambda row: row.key) if row is not left and row not in links]
        unresolved[left] = dict(reason="below_probability_threshold_or_not_reciprocal",
                                candidates=items + rivals, probability=round(chance, 4),
                                runner_up=remaining[1][1] if len(remaining) > 1 else None)


def batch_pass(ledgers, settlements, links, held_ledgers, unresolved, eligible, free, accept, held, rules, progress):
    """One payout that settles several ledger rows from the same merchant, account and collection day."""
    if progress:
        progress("batch")
    contested = {item["settlement"] for data in unresolved.values() for item in data["candidates"]}
    open_ledgers = defaultdict(list)
    for left in ledgers:
        if left not in links and left not in held_ledgers and left not in unresolved:
            open_ledgers[(*left.scope, left.business_date)].append(left)
    for right in settlements:
        if not free(right) or right.key in contested:
            continue
        solutions = []
        for offset in range(rules.date_window + 1):
            day = right.business_date - timedelta(days=offset)
            group = [row for row in open_ledgers.get((*right.scope, day), ()) if row not in links]
            if not group:
                continue
            if len(group) >= 2 and sum(row.gross for row in group) == right.gross:
                solutions.append(group)
            elif 2 <= len(group) <= BATCH_CANDIDATES:
                solutions.extend(subset_sums(group, right.gross, 2))
            if len(solutions) > 1:
                break
        if len(solutions) == 1:
            members = sorted(solutions[0], key=lambda row: row.key)
            shared = group_evidence(members, [right], "batch")
            for left in members:
                accept(left, [right], "batch", {**shared, "ledger": left.key, "ledger_reference": left.reference,
                                                "reason": "unique_ledger_subset_sums_to_payout"})
        elif solutions:
            held.add(right)
            for left in sorted({row for rows in solutions for row in rows}, key=lambda row: row.key):
                unresolved[left] = dict(reason="ambiguous_batch_payout",
                                        candidates=[{**evidence(left, right, None), "probability": None}])


def match_reversals(reversals, links):
    """Pair each reversal with the linked payment it returns: same scope, UTR or reference, and amount."""
    linked = defaultdict(list)
    for left, (rights, _, _) in links.items():
        for right in rights:
            linked[(*right.scope, right.gross)].append(right)
    reversed_by, taken = {}, set()
    for row in sorted(reversals, key=lambda item: item.key):
        options = [right for right in linked[(*row.scope, row.gross)] if right not in taken
                   and right.business_date <= row.business_date
                   and (right.utr == row.utr if row.utr and right.utr else right.reference == row.reference)]
        if len(options) == 1:
            reversed_by[row] = options[0]
            taken.add(options[0])
    return reversed_by


def classify(day, cutoff, ledgers, settlements, rules, *, progress=None, matched=None):
    """Turn one matching run into a business date's links, exceptions and pending rows.

    `matched` lets a caller that classifies several dates over the same inputs match only once.
    """
    payments = [row for row in settlements if row.entry_type == "payment"]
    reversals = [row for row in settlements if row.entry_type == "reversal"]
    links, unresolved, duplicates = matched or match(ledgers, payments, rules, progress=progress)
    focal = [row for row in ledgers if row.business_date == day]
    owned = {right: left for left, (rights, _, _) in links.items() for right in rights}
    owned.update({right: left for left, rows in duplicates.items() for right in rows})
    contested = {item["settlement"] for data in unresolved.values() for item in data["candidates"]}
    reversed_by = match_reversals(reversals, links)
    returned = defaultdict(list)
    for reversal, payment in reversed_by.items():
        returned[payment].append(reversal)
    scoped = [right for right in payments
              if (owned[right].business_date if right in owned else right.business_date) == day]
    scoped_reversals = [row for row in reversals
                        if (owned[reversed_by[row]].business_date if row in reversed_by else row.business_date) == day]
    issues, pending = [], []

    def add(category, row, value, **details):
        issues.append(dict(category=category, subject=row.key, merchant=row.merchant, amount=value,
                           evidence={row.kind: row.key, **details}))

    for left in focal:
        deadline = left.deadline_at + timedelta(hours=rules.grace_hours)
        if left in links:
            rights, method, proof = links[left]
            if method != "batch" and proof["amount_difference"]:
                add("amount_mismatch", left, abs(proof["amount_difference"]), **proof)
            if method in ("fuzzy", "utr") and proof["ledger_reference"] != proof["settlement_reference"]:
                add("reference_mismatch", left, left.gross, **proof)
            if method == "split":
                add("split_settlement", left, left.gross, **proof)
            if local_start(max(row.business_date for row in rights)) >= deadline:
                add("late_settlement", left, left.gross, **proof)
            reversals_here = [row for right in rights for row in returned[right]]
            if reversals_here:
                add("reversed_payment", left, sum(row.gross for row in reversals_here), **proof,
                    reversals=sorted(row.key for row in reversals_here))
        elif left in unresolved:
            add("ambiguous_match", left, left.gross, **unresolved[left])
        elif cutoff >= deadline:
            add("missing_settlement", left, left.gross)
        else:
            pending.append(left)
        if left in duplicates:
            extras = duplicates[left]
            add("duplicate_settlement", left, sum(row.gross for row in extras),
                original=links[left][0][0].key, extras=[row.key for row in extras])
    for right in scoped:
        if right not in owned and right.key not in contested:
            add("unexpected_settlement", right, right.gross)
    for row in scoped_reversals:
        if row not in reversed_by:
            add("unexpected_settlement", row, row.gross, entry_type="reversal")
    return focal, scoped, {left: links[left] for left in focal if left in links}, issues, pending, scoped_reversals
