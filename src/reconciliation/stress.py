"""A harder, independent benchmark: the failure modes real bank files add on top of the standard set.

Besides the standard errors it seeds batch payouts (one credit for many ledger rows), split payments,
fees the bank deducted without declaring them, references the bank rewrote (rail prefixes, truncation
to 12 characters, swapped characters, or replaced outright with only the UTR left in common), errors
that occur together, and reversals. Every case is recorded in a separate answer key.
"""

import random
from datetime import date, timedelta
from pathlib import Path

from .contracts import FIELDS, OPTIONAL, SCHEMA_VERSION, local_start, public_id
from .generator import (ALPHABET, FIRST_DAY, LEDGER_SOURCE, SETTLEMENT_BATCHES, SETTLEMENT_SOURCE, money,
                        provider_fee, timestamp, typical_amount, write_csv)
from .reporting import json_file
from .storage import file_hash

STRESS_DEV_SEED = 31337
STRESS_EVAL_SEED = 271828
STANDARD_CATEGORIES = ("missing_settlement", "duplicate_settlement", "amount_mismatch", "late_settlement",
                       "reference_mismatch")
CATEGORIES = STANDARD_CATEGORIES + ("split_settlement", "reversed_payment")
# Seeded cases per benchmark. Each is a ledger row (or, for batches, a payout) with known ground truth.
CASES = {
    "missing": 120, "duplicate": 120, "declared_amount": 80, "late": 120, "typo": 80,
    "rail_prefix": 300, "truncated": 100, "transposed": 80, "undeclared_fee": 100,
    "typo_and_amount": 60, "late_and_duplicate": 40, "utr_only": 100, "split": 100, "reversal": 60,
    # The standard benchmark's tie (two ledger rows equally close to one settlement), where the bank's
    # UTR is also on the true ledger row. Reference text alone cannot decide these; the UTR can.
    "utr_tie": 12,
}
AMBIGUOUS = 12
UNEXPECTED = 24
ORPHAN_REVERSALS = 10
BATCH_MERCHANTS = range(43, 47)
# These merchants number their invoices in sequence, so neighbouring references differ by a digit or two
# and every rewritten reference has close, wrong look-alikes.
SEQUENTIAL_MERCHANTS = range(31, 41)
UTR_SHARE = 0.5           # share of ordinary payments whose ledger row and settlement both carry a UTR


def generate_stress(inputs, truth_dir, seed, count=9000, business_days=3, first_day=FIRST_DAY):
    inputs, truth_dir = Path(inputs), Path(truth_dir)
    if (inputs.resolve() == truth_dir.resolve() or inputs.resolve() in truth_dir.resolve().parents
            or truth_dir.resolve() in inputs.resolve().parents):
        raise ValueError("Use separate sibling directories for inputs and evaluation truth")
    if count < sum(CASES.values()) + AMBIGUOUS:
        raise ValueError("Dataset is too small for the seeded cases")
    inputs.mkdir(parents=True, exist_ok=True)
    truth_dir.mkdir(parents=True, exist_ok=True)
    rng = random.Random(seed)
    ledger, settlement, truths, invalid, unexpected, ambiguous = [], [], [], [], [], []
    plan = [kind for kind, number in CASES.items() for _ in range(number)] + ["ambiguous"] * AMBIGUOUS
    plan += ["clean"] * (count - len(plan))
    rng.shuffle(plan)
    used_utrs = set()
    counters = {merchant: rng.randrange(10_000, 900_000) for merchant in SEQUENTIAL_MERCHANTS}

    def opaque_id():
        return f"{rng.getrandbits(96):024x}"

    def reference():
        return "".join(rng.choices(ALPHABET, k=16))

    def utr():
        while True:
            value = f"{rng.randrange(10 ** 11, 10 ** 12)}"
            if value not in used_utrs:
                used_utrs.add(value)
                return value

    def settlement_row(common, ref, gross, fee, day, hour=11, minute=0, *, bank_utr="", entry_type="payment"):
        row = dict(id=opaque_id(), **common, reference=ref, net=money(gross - fee), fee=money(fee),
                   settlement_date=day.isoformat(), available_at=timestamp(day, hour, minute), utr=bank_utr,
                   entry_type=entry_type)
        settlement.append(row)
        return row

    def rewrite(ref, how):
        if how == "rail_prefix":
            return rng.choice(("UPI/", "NEFT-", "IMPS/", "upi/")) + ref
        if how == "truncated":
            return ref[:12]
        if how == "transposed":
            pos = rng.randrange(len(ref) - 1)
            while ref[pos] == ref[pos + 1]:
                pos = rng.randrange(len(ref) - 1)
            return ref[:pos] + ref[pos + 1] + ref[pos] + ref[pos + 2:]
        if how == "typo":
            pos = rng.randrange(len(ref))
            return ref[:pos] + rng.choice(ALPHABET.replace(ref[pos], "")) + ref[pos + 1:]
        return ref

    def link(truth, rows, settle_day):
        truth.update(settlement=public_id(SETTLEMENT_SOURCE, rows[0]["id"]),
                     settlements=sorted(public_id(SETTLEMENT_SOURCE, row["id"]) for row in rows),
                     available_at=max(row["available_at"] for row in rows),
                     settlement_day_start=local_start(settle_day).isoformat())

    day_offsets = range(business_days)
    for index, kind in enumerate(plan):
        day = first_day + timedelta(days=rng.choice(day_offsets))
        deadline = day + timedelta(days=1)
        merchant = rng.randrange(1, 41)
        common = dict(merchant=f"merchant-{merchant:02d}", account=f"account-{rng.randrange(1, 4)}", currency="INR")
        if kind == "ambiguous":
            common.update(merchant="merchant-41", account=f"account-{len(ambiguous) // 2}")
        if kind == "utr_tie":
            common.update(merchant="merchant-41", account=f"utr-tie-{index}")
        gross = typical_amount(rng, merchant)
        fee = provider_fee(gross, merchant)
        ref = reference()
        if merchant in counters and kind not in ("ambiguous", "utr_tie"):
            counters[merchant] += 1
            ref = f"INV{merchant:02d}{counters[merchant]:06d}" + "".join(rng.choices(ALPHABET, k=5))
        hour, minute = SETTLEMENT_BATCHES[(merchant - 1) % len(SETTLEMENT_BATCHES)]
        minute += rng.randrange(20)
        has_utr = kind in ("utr_only", "utr_tie") or (kind not in ("split", "ambiguous") and rng.random() < UTR_SHARE)
        # Rewritten references are the hard part: keep them off the UTR path so text and amounts decide.
        if kind in ("truncated", "transposed", "undeclared_fee", "typo_and_amount"):
            has_utr = False
        payment_utr = utr() if has_utr else ""
        left = dict(id=opaque_id(), **common, reference=ref, gross=money(gross), collection_date=day.isoformat(),
                    deadline_date=deadline.isoformat(), utr=payment_utr)
        ledger.append(left)
        labels = {
            "missing": ["missing_settlement"], "duplicate": ["duplicate_settlement"],
            "declared_amount": ["amount_mismatch"], "late": ["late_settlement"], "typo": ["reference_mismatch"],
            "truncated": ["reference_mismatch"], "transposed": ["reference_mismatch"],
            "undeclared_fee": ["amount_mismatch"], "typo_and_amount": ["reference_mismatch", "amount_mismatch"],
            "late_and_duplicate": ["late_settlement", "duplicate_settlement"], "utr_only": ["reference_mismatch"],
            "split": ["split_settlement"], "reversal": ["reversed_payment"], "utr_tie": ["reference_mismatch"],
        }.get(kind, [])
        truth = dict(ledger=public_id(LEDGER_SOURCE, left["id"]), business_date=day.isoformat(),
                     deadline=local_start(deadline + timedelta(days=1)).isoformat(), labels=labels, case=kind,
                     settlement=None, settlements=[], available_at=None, extras=[], reversal=None)
        truths.append(truth)
        if kind == "missing":
            continue
        settle_day = deadline + timedelta(days=int(kind in ("late", "late_and_duplicate")))
        if kind == "split":
            parts = rng.choice((2, 2, 3))
            cuts = sorted(rng.sample(range(100, gross - 100), parts - 1)) if gross > 100 * parts + 100 else []
            if len(cuts) != parts - 1:
                parts, cuts = 2, [gross // 2]
            amounts = [b - a for a, b in zip([0, *cuts], [*cuts, gross])]
            rows = [settlement_row(common, ref, amount, provider_fee(amount, merchant),
                                   settle_day if part == 0 else settle_day + timedelta(days=rng.randrange(2)),
                                   hour, minute + part, bank_utr=utr()) for part, amount in enumerate(amounts)]
            link(truth, rows, max(date_of(row) for row in rows))
            continue
        bank_ref = rewrite(ref, {"rail_prefix": "rail_prefix", "truncated": "truncated", "transposed": "transposed",
                                 "typo": "typo", "typo_and_amount": "typo"}.get(kind, ""))
        if kind == "utr_only":
            bank_ref = "BANK" + "".join(rng.choices(ALPHABET, k=12))
        bank_gross, bank_fee = gross, fee
        if kind in ("declared_amount", "typo_and_amount"):
            bank_gross += rng.choice((100, 199, 500, -100))
            bank_fee = provider_fee(bank_gross, merchant)
        if kind == "undeclared_fee":
            # The bank paid the net amount and reported no fee: the credit looks short by the fee.
            hidden = max(200, (gross * rng.choice((90, 150, 200)) + 5000) // 10000)
            bank_gross, bank_fee = gross - hidden, 0
        if kind in ("ambiguous", "utr_tie"):
            clone = dict(left, id=opaque_id(), reference="B" + ref[1:], utr="")
            left["reference"] = "A" + ref[1:]
            bank_ref = "C" + ref[1:]
            ledger.append(clone)
            if kind == "ambiguous":
                ambiguous.extend(public_id(LEDGER_SOURCE, row["id"]) for row in (left, clone))
            truths.append(dict(truth, ledger=public_id(LEDGER_SOURCE, clone["id"]), labels=["missing_settlement"],
                               case=f"{kind}_twin"))
            truth["labels"] = ["reference_mismatch"]
        right = settlement_row(common, bank_ref, bank_gross, bank_fee, settle_day, hour, minute, bank_utr=payment_utr)
        link(truth, [right], settle_day)
        if kind in ("duplicate", "late_and_duplicate"):
            extra = settlement_row(common, bank_ref, bank_gross, bank_fee, settle_day, hour + 2, minute,
                                   bank_utr=payment_utr)
            truth["extras"].append(dict(settlement=public_id(SETTLEMENT_SOURCE, extra["id"]),
                                        available_at=extra["available_at"]))
        if kind == "reversal":
            back = settlement_row(common, bank_ref, bank_gross, 0, settle_day + timedelta(days=1), 9, minute,
                                  bank_utr=payment_utr, entry_type="reversal")
            truth["reversal"] = dict(settlement=public_id(SETTLEMENT_SOURCE, back["id"]),
                                     available_at=back["available_at"])

    # Batch merchants settle each account's collection day in one payout. A third of those days also
    # have a payment the provider left out, so the payout covers only a subset of the open rows.
    batch_payouts = 0
    for merchant in BATCH_MERCHANTS:
        for account in range(1, 4):
            for offset in day_offsets:
                day = first_day + timedelta(days=offset)
                common = dict(merchant=f"merchant-{merchant:02d}", account=f"account-{account}", currency="INR")
                members = []
                for _ in range(rng.randrange(3, 9)):
                    gross = typical_amount(rng, merchant)
                    left = dict(id=opaque_id(), **common, reference=reference(), gross=money(gross),
                                collection_date=day.isoformat(), deadline_date=(day + timedelta(days=1)).isoformat(),
                                utr="")
                    ledger.append(left)
                    truth = dict(ledger=public_id(LEDGER_SOURCE, left["id"]), business_date=day.isoformat(),
                                 deadline=local_start(day + timedelta(days=2)).isoformat(), labels=[], case="batch",
                                 settlement=None, settlements=[], available_at=None, extras=[], reversal=None)
                    truths.append(truth)
                    members.append((gross, truth))
                if rng.randrange(3) == 0:
                    members[-1][1].update(labels=["missing_settlement"], case="batch_left_out")
                    members = members[:-1]
                total = sum(gross for gross, _ in members)
                settle_day = day + timedelta(days=1)
                payout = settlement_row(common, "PAYOUT" + "".join(rng.choices(ALPHABET, k=10)), total,
                                        sum(provider_fee(gross, merchant) for gross, _ in members), settle_day,
                                        18, rng.randrange(30), bank_utr=utr())
                for _, truth in members:
                    link(truth, [payout], settle_day)
                batch_payouts += 1

    for _ in range(UNEXPECTED):
        common = dict(merchant="merchant-42", account="account-1", currency="INR")
        day = first_day + timedelta(days=rng.randrange(business_days))
        right = settlement_row(common, reference(), 14900, 20, day, bank_utr=utr())
        unexpected.append(dict(settlement=public_id(SETTLEMENT_SOURCE, right["id"]), business_date=day.isoformat(),
                               available_at=right["available_at"]))
    for _ in range(ORPHAN_REVERSALS):
        common = dict(merchant=f"merchant-{rng.randrange(1, 41):02d}", account="account-1", currency="INR")
        day = first_day + timedelta(days=rng.randrange(business_days))
        right = settlement_row(common, reference(), 24900, 0, day, bank_utr=utr(), entry_type="reversal")
        unexpected.append(dict(settlement=public_id(SETTLEMENT_SOURCE, right["id"]), business_date=day.isoformat(),
                               available_at=right["available_at"]))

    for rows, source, mutations in (
        (ledger, LEDGER_SOURCE, (("gross", "not-a-number"), ("merchant", ""), ("utr", "12345"),
                                 ("currency", "USD"))),
        (settlement, SETTLEMENT_SOURCE, (("fee", "1.234"), ("reference", "UPI/"), ("entry_type", "refund?"),
                                         ("utr", "UTR-NOT-DIGITS"))),
    ):
        for field, bad in mutations:
            malformed = dict(rows[0], id=opaque_id(), **{field: bad})
            rows.append(malformed)
            invalid.append(dict(source=source, id=malformed["id"], invalid_field=field))

    rng.shuffle(ledger)
    rng.shuffle(settlement)
    files = []
    for kind, source, rows, name in (("ledger", LEDGER_SOURCE, ledger, "ledger.csv"),
                                     ("settlement", SETTLEMENT_SOURCE, settlement, "settlements.csv")):
        path = inputs / name
        write_csv(path, list(FIELDS[kind]) + list(OPTIONAL[kind]), rows)
        files.append(dict(name=name, kind=kind, source=source, date_format="iso", rows=len(rows),
                          sha256=file_hash(path)))

    cutoff = local_start(first_day + timedelta(days=business_days + 3)).isoformat()
    dates = [(first_day + timedelta(days=offset)).isoformat() for offset in day_offsets]
    configuration = dict(profile="stress", ledger_count=count, cases=CASES, ambiguous_cases=AMBIGUOUS,
                         batch_payouts=batch_payouts, utr_share=UTR_SHARE)
    manifest = dict(seed=seed, schema_version=SCHEMA_VERSION, business_dates=dates, final_cutoff=cutoff,
                    configuration=configuration, files=files)
    json_file(inputs / "manifest.json", manifest)
    answer = dict(seed=seed, schema_version=SCHEMA_VERSION, categories=list(CATEGORIES), rows=truths,
                  invalid_rows=invalid, unexpected=unexpected, deliberate_ambiguity=sorted(ambiguous), files=files,
                  business_dates=dates, final_cutoff=cutoff)
    json_file(truth_dir / "answer_key.json", answer)
    return manifest


def date_of(row):
    return date.fromisoformat(row["settlement_date"])
