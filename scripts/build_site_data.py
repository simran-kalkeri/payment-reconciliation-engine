"""Write site/assets/data.js from the engine itself and the committed evidence.

The reconciliation board on the project site is not hand-drawn: the example rows below go through the real
normalization, matcher and classifier, and the page replays the passes in the order the engine ran them.
Benchmark figures come from artifacts/evidence and config/model-card.json.

Run from the repository root:  python scripts/build_site_data.py
"""

import json
from datetime import date, timedelta
from pathlib import Path

from reconciliation.contracts import local_start, normalize
from reconciliation.matching import Payment, Rules, classify, match
from reconciliation.statements import parse

ROOT = Path(__file__).resolve().parents[1]
DAY = date(2025, 5, 12)
COMMON = dict(merchant="merchant-07", account="account-1", currency="INR")

# What the merchant expected (ledger) and what the bank file said (credits), with what each case shows.
LEDGER = [
    ("L1", "INV3100421K7MZQ", "1499.00", "512345678901", "The bank replaced the reference; the UTR still matches"),
    ("L2", "ORD2025051288213", "249.00", "", "The bank added a UPI/ prefix, removed during normalization"),
    ("L3", "ORD2025051288214", "999.00", "", "Paid in two parts that add up to the order"),
    ("L4", "ORD2025051288215", "1299.00", "", "Same reference, but ₹5 short"),
    ("L5", "INV3100422ABCDE", "799.00", "", "The bank cut the reference to 12 characters"),
    ("L6", "ORD2025051288217", "349.00", "", "Two characters swapped by the bank"),
    ("L7", "ORD2025051288218", "149.00", "", "Settled together with the next two in one payout"),
    ("L8", "ORD2025051288219", "199.00", "", "Part of the same payout"),
    ("L9", "ORD2025051288220", "299.00", "", "Part of the same payout"),
    ("L10", "ORD2025051288221", "599.00", "", "No money arrived"),
    ("L11", "AQWERTY2345ZXCVB", "450.00", "", "Two entries equally close to one credit"),
    ("L12", "BQWERTY2345ZXCVB", "450.00", "", "Two entries equally close to one credit"),
]
CREDITS = [
    ("B1", "BANKREF77X2LQ9DM", "1496.25", "2.75", "512345678901", "payment"),
    ("B2", "UPI/ORD2025051288213", "248.50", "0.50", "", "payment"),
    ("B3", "ORD2025051288214", "399.20", "0.80", "", "payment"),
    ("B4", "ORD2025051288214", "597.80", "1.20", "", "payment"),
    ("B5", "ORD2025051288215", "1291.40", "2.60", "", "payment"),
    ("B6", "INV3100422AB", "797.40", "1.60", "", "payment"),
    ("B7", "ORD2025051288271", "348.30", "0.70", "", "payment"),
    ("B8", "PAYOUT0513M07", "645.70", "1.30", "", "payment"),
    ("B9", "CQWERTY2345ZXCVB", "449.10", "0.90", "", "payment"),
    ("B10", "NEFT-8842QPLM", "500.00", "0.00", "", "payment"),
    ("B11", "ORD2025051288213", "249.00", "0.00", "", "reversal"),
]
PASS_ORDER = ["utr", "exact", "split", "diagnostic", "fuzzy", "batch"]


def rows():
    ledger, credits, notes = [], [], {}
    for number, (key, reference, gross, utr, note) in enumerate(LEDGER, 1):
        cells = dict(id=key, reference=reference, gross=gross, collection_date=DAY.isoformat(),
                     deadline_date=(DAY + timedelta(days=1)).isoformat(), utr=utr, **COMMON)
        data = normalize("ledger", "ledger", {"cells": cells, "extra": []}, "iso")
        ledger.append(Payment(number, **{k: data.get(k) for k in Payment.__slots__ if k not in ("id", "entry_type")}))
        notes[key] = note
    for number, (key, reference, net, fee, utr, kind) in enumerate(CREDITS, 100):
        # The reversal comes a day after its payment; the stray credit lands on the board's own day.
        day = DAY + timedelta(days={"reversal": 2}.get(kind, 0 if key == "B10" else 1))
        cells = dict(id=key, reference=reference, net=net, fee=fee, settlement_date=day.isoformat(),
                     available_at=(local_start(day) + timedelta(hours=11)).isoformat(), utr=utr, entry_type=kind,
                     **COMMON)
        data = normalize("settlement", "bank", {"cells": cells, "extra": []}, "iso")
        credits.append(Payment(number, **{k: data.get(k) for k in Payment.__slots__ if k not in ("id", "entry_type")},
                               entry_type=data.get("entry_type", "payment")))
    return ledger, credits, notes


def board():
    rules = Rules.read(ROOT / "config" / "model.json")
    ledger, credits, notes = rows()
    cutoff = local_start(DAY + timedelta(days=5))
    payments = [row for row in credits if row.entry_type == "payment"]
    links, unresolved, _ = match(ledger, payments, rules)
    _, _, _, issues, _, _ = classify(DAY, cutoff, ledger, credits, rules)
    raw = {key: reference for key, reference, *_ in CREDITS}
    flags = {}
    for issue in issues:
        flags.setdefault(issue["subject"].split(":", 1)[1], []).append(issue["category"])
    steps = []
    for method in PASS_ORDER:
        found = [dict(ledger=left.external_id, credits=[row.external_id for row in rights],
                      probability=proof.get("probability"))
                 for left, (rights, kind, proof) in links.items() if kind == method]
        steps.append(dict(method=method, links=sorted(found, key=lambda item: int(item["ledger"][1:]))))
    return dict(
        ledger=[dict(id=row.external_id, reference=row.reference, gross=row.gross, utr=row.utr,
                     note=notes[row.external_id], flags=sorted(set(flags.get(row.external_id, []))))
                for row in ledger],
        credits=[dict(id=row.external_id, reference=raw[row.external_id], normalized=row.reference, gross=row.gross,
                      fee=row.fee, utr=row.utr, entry_type=row.entry_type,
                      flags=sorted(set(flags.get(row.external_id, [])))) for row in credits],
        steps=steps, review=sorted(row.external_id for row in unresolved))


def statement():
    raw = (ROOT / "examples" / "statements" / "upi-settlement.mt940").read_text(encoding="utf-8")
    entries = parse("mt940", raw.encode(), {"merchant": "merchant-07", "account": "account-1", "published_at": "18:30"})
    lines = [line for line in raw.splitlines() if line.startswith((":61:", ":86:"))]
    return dict(lines=lines, rows=[{k: entry[k] for k in ("reference", "net", "utr", "entry_type", "settlement_date")}
                                   for entry in entries])


def evidence():
    comparison = json.loads((ROOT / "artifacts" / "evidence" / "comparison.json").read_text(encoding="utf-8"))
    card = json.loads((ROOT / "config" / "model-card.json").read_text(encoding="utf-8"))
    scale = json.loads((ROOT / "artifacts" / "evidence" / "scale.json").read_text(encoding="utf-8"))
    keep = ("true_links", "predicted_links", "false_links", "missed_links", "held_for_review", "link_recall",
            "link_precision", "links_by_pass", "error_metrics")
    return dict(
        comparison={bench: {name: {key: run[key] for key in keep} for name, run in runs.items()}
                    for bench, runs in comparison.items()},
        curve=[{key: row[key] for key in ("threshold", "model_links", "precision", "review_queue")}
               for row in card["threshold_curve"]],
        threshold=card["chosen_threshold"], pairs=card["pairs"],
        scale={key: scale[key] for key in ("ledger_rows", "settlement_rows", "match_seconds", "rows_per_second",
                                           "match_peak_mib", "links", "held_for_review", "run")})


def main():
    data = dict(board=board(), statement=statement(), **evidence())
    target = ROOT / "site" / "assets" / "data.js"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("window.RECON = " + json.dumps(data, indent=1, ensure_ascii=False) + ";\n", encoding="utf-8",
                      newline="\n")
    print(json.dumps({step["method"]: [link["ledger"] for link in step["links"]] for step in data["board"]["steps"]}),
          "review", data["board"]["review"])
    for row in data["board"]["ledger"] + data["board"]["credits"]:
        if row["flags"]:
            print(row["id"], row["flags"])


if __name__ == "__main__":
    main()
