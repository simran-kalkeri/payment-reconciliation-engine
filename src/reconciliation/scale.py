"""Measure matcher throughput and memory on synthetic volumes far larger than the benchmarks.

Rows are built in memory with the same kinds of errors as the stress benchmark, at realistic rates, then
matched in one call. The database is not involved: this measures the matching algorithm, not ingestion.
"""

import gc
import platform
import random
import sys
import time
import tracemalloc
from collections import Counter
from datetime import datetime, timedelta

from .contracts import local_start
from .generator import ALPHABET, FIRST_DAY, provider_fee, typical_amount
from .matching import Payment, match

RATES = {"missing": 0.01, "duplicate": 0.005, "typo": 0.01, "truncated": 0.005, "amount": 0.005,
         "split": 0.003, "utr_only": 0.005}
BATCH_SHARE = 0.03        # share of ledger rows that belong to merchants settling in daily payouts


def build(rows, seed=7, days=30, merchants=200):
    rng = random.Random(seed)
    ledger, settlement = [], []
    next_id = iter(range(1, 10 * rows + 1000))
    cumulative, total = [], 0.0
    for kind, rate in RATES.items():
        total += rate
        cumulative.append((total, kind))
    batches = {}

    def ref():
        return "".join(rng.choices(ALPHABET, k=16))

    def settle(common, reference, gross, day, utr=None, hour=11):
        fee = provider_fee(gross, int(common["merchant"][9:]))
        settlement.append(Payment(next(next_id), "settlement", "bank", f"s{len(settlement)}", **common,
                                  reference=reference, currency="INR", gross=gross, business_date=day,
                                  available_at=datetime.combine(day, datetime.min.time(), tzinfo=None)
                                  .replace(tzinfo=local_start(day).tzinfo) + timedelta(hours=hour),
                                  net=gross - fee, fee=fee, utr=utr))

    for index in range(rows):
        day = FIRST_DAY + timedelta(days=rng.randrange(days))
        merchant = rng.randrange(1, merchants + 1)
        common = dict(merchant=f"merchant-{merchant:03d}", account=f"account-{rng.randrange(1, 4)}")
        gross = typical_amount(rng, merchant)
        reference = ref()
        utr = f"{rng.randrange(10 ** 11, 10 ** 12)}" if rng.random() < 0.5 else None
        ledger.append(Payment(next(next_id), "ledger", "ledger", f"l{index}", **common, reference=reference,
                              currency="INR", gross=gross, business_date=day,
                              deadline_at=local_start(day + timedelta(days=2)), utr=utr))
        if rng.random() < BATCH_SHARE:
            batches.setdefault((merchant, common["account"], day), []).append(gross)
            continue
        draw, kind = rng.random(), "clean"
        for bound, name in cumulative:
            if draw < bound:
                kind = name
                break
        settle_day = day + timedelta(days=1)
        if kind == "missing":
            continue
        if kind == "split":
            first = gross // 3
            settle(common, reference, first, settle_day)
            settle(common, reference, gross - first, settle_day)
            continue
        bank_ref, bank_gross, bank_utr = reference, gross, utr
        if kind == "typo":
            pos = rng.randrange(16)
            bank_ref = reference[:pos] + rng.choice(ALPHABET.replace(reference[pos], "")) + reference[pos + 1:]
        elif kind == "truncated":
            bank_ref = reference[:12]
        elif kind == "amount":
            bank_gross += rng.choice((100, -100, 500))
        elif kind == "utr_only":
            bank_ref, bank_utr = "BANK" + ref()[:12], utr or f"{rng.randrange(10 ** 11, 10 ** 12)}"
            ledger[-1] = Payment(**{**{key: getattr(ledger[-1], key) for key in Payment.__slots__},
                                    "utr": bank_utr})
        settle(common, bank_ref, bank_gross, settle_day, bank_utr)
        if kind == "duplicate":
            settle(common, bank_ref, bank_gross, settle_day, bank_utr, hour=15)
    for (merchant, account, day), amounts in batches.items():
        common = dict(merchant=f"merchant-{merchant:03d}", account=account)
        settle(common, "PAYOUT" + ref()[:10], sum(amounts), day + timedelta(days=1), hour=18)
    return ledger, settlement


def measure(rows, rules, *, seed=7, memory=True):
    started = time.perf_counter()
    ledger, settlement = build(rows, seed)
    built = time.perf_counter() - started
    gc.collect()
    started = time.perf_counter()
    links, unresolved, duplicates = match(ledger, settlement, rules)
    seconds = time.perf_counter() - started
    result = dict(ledger_rows=len(ledger), settlement_rows=len(settlement), build_seconds=round(built, 2),
                  match_seconds=round(seconds, 2), rows_per_second=round((len(ledger) + len(settlement)) / seconds),
                  links=len(links), links_by_method=dict(sorted(Counter(m for _, m, _ in links.values()).items())),
                  held_for_review=len(unresolved), duplicates=len(duplicates),
                  python=platform.python_version(), machine=platform.machine(), system=platform.system())
    if memory:
        # A second, traced run: tracing slows matching, so time comes from the run above.
        del links, unresolved, duplicates
        gc.collect()
        tracemalloc.start()
        match(ledger, settlement, rules)
        result["match_peak_mib"] = round(tracemalloc.get_traced_memory()[1] / 2 ** 20, 1)
        tracemalloc.stop()
    result["input_mib_estimate"] = round(sum(sys.getsizeof(row) + sys.getsizeof(row.reference)
                                             for row in (*ledger, *settlement)) / 2 ** 20, 1)
    return result
