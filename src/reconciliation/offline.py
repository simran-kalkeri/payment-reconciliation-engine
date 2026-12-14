"""Run the matcher over generated CSV files in memory, without the database.

The database pipeline remains the system of record. This path exists to train and calibrate the match
model, to compare configurations quickly, and to measure throughput on inputs too large to stage locally.
"""

import csv
from datetime import datetime
from pathlib import Path

from .contracts import BUSINESS_TZ, InvalidRow, normalize, timestamp
from .db import digest
from .matching import MATCHER_VERSION, Payment, classify, match

FIELDS = tuple(Payment.__dataclass_fields__)


def load(inputs, manifest):
    """Normalize every row of a generated dataset; rejected rows are counted, not loaded."""
    ledger, settlement, rejected = [], [], 0
    for item in manifest["files"]:
        with (Path(inputs) / item["name"]).open(encoding="utf-8", newline="") as stream:
            for row in csv.DictReader(stream):
                try:
                    data = normalize(item["kind"], item["source"], {"cells": row, "extra": []}, item["date_format"])
                except InvalidRow:
                    rejected += 1
                    continue
                payment = Payment(id=len(ledger) + len(settlement) + 1,
                                  **{key: data.get(key) for key in FIELDS if key not in ("id", "entry_type")},
                                  entry_type=data.get("entry_type", "payment"))
                (ledger if payment.kind == "ledger" else settlement).append(payment)
    return ledger, settlement, rejected


def available(ledger, settlement, cutoff):
    day = cutoff.astimezone(BUSINESS_TZ).date()
    return ([row for row in ledger if row.business_date <= day],
            [row for row in settlement if row.available_at <= cutoff])


def run(inputs, manifest, rules, *, cutoff=None, loaded=None):
    """Reconcile each business date of a dataset and return result exports the evaluator accepts."""
    cutoff = cutoff or timestamp(manifest["final_cutoff"])
    ledger, settlement, _ = loaded or load(inputs, manifest)
    ledger, settlement = available(ledger, settlement, cutoff)
    payments = [row for row in settlement if row.entry_type == "payment"]
    matched = match(ledger, payments, rules)
    config_hash = digest({"version": MATCHER_VERSION, "rules": rules.data()})
    files = [{key: item[key] for key in ("kind", "source", "date_format", "sha256")} for item in manifest["files"]]
    results = []
    for day in manifest["business_dates"]:
        focal, _, links, issues, _, _ = classify(datetime.fromisoformat(day).date(), cutoff, ledger, settlement,
                                                 rules, matched=matched)
        report = dict(status="complete", business_date=day, cutoff=cutoff.isoformat(), grace_hours=rules.grace_hours,
                      inputs=files, config_hash=config_hash)
        results.append(dict(report=report, matches=[dict(method=method, **proof) for _, method, proof in links.values()],
                            exceptions=issues))
    return results
