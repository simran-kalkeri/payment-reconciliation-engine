"""Matching passes beyond exact references: UTR, split payments, batch payouts, reversals and the model."""

import json
from datetime import date, timedelta
from pathlib import Path

import pytest

from reconciliation import offline
from reconciliation.contracts import InvalidRow, columns_valid, local_start, normalize
from reconciliation.evaluation import linked, score_results
from reconciliation.matching import FEATURES, Rules, classify, match, subset_sums
from reconciliation.matching import Payment as Row
from reconciliation.scale import measure
from reconciliation.statements import StatementError, parse
from reconciliation.stress import generate_stress

DAY = date(2025, 5, 12)
CUTOFF = local_start(DAY + timedelta(days=5))
EXAMPLES = Path(__file__).resolve().parents[2] / "examples" / "statements"
DECLARED = {"merchant": "merchant-07", "account": "account-1", "published_at": "18:30"}
MODEL = Rules(model={"weights": {"similarity": 1.0, "prefix": 1.8, "amount_equal": -0.4, "amount_gap": -0.2,
                                 "date_gap": -0.3, "lead_forward": 0.9, "lead_reverse": 5.2},
                     "intercept": -1.2, "threshold": 0.5})


def ledger(key, reference, gross=10000, **updates):
    return Row(int(key[1:]), "ledger", "led", key, "m1", "a1", reference, "INR", gross, DAY,
               local_start(DAY + timedelta(days=2)), **updates)


def credit(key, reference, gross=10000, days=1, **updates):
    day = DAY + timedelta(days=days)
    return Row(1000 + int(key[1:]), "settlement", "bank", key, "m1", "a1", reference, "INR", gross, day,
               available_at=local_start(day) + timedelta(hours=12), net=gross, fee=0, **updates)


def links_of(result):
    return {left.external_id: (sorted(row.external_id for row in rights), method)
            for left, (rights, method, _) in result[0].items()}


def test_optional_columns_and_rail_prefixes():
    base = ("id", "merchant", "account", "reference", "currency", "net", "fee", "settlement_date", "available_at")
    assert columns_valid("settlement", base) and columns_valid("settlement", (*base, "utr", "entry_type"))
    assert not columns_valid("settlement", (*base, "surprise")) and not columns_valid("ledger", (*base, "utr"))
    cells = dict(zip(base, ("S", "m", "a", "NEFT-abc 123", "INR", "1.00", "0", "2025-05-13",
                            "2025-05-13T12:00:00+05:30")))
    row = normalize("settlement", "bank", {"cells": cells, "extra": []}, "iso")
    assert row["reference"] == "ABC123" and "utr" not in row and "entry_type" not in row
    with pytest.raises(InvalidRow, match="utr"):
        normalize("settlement", "bank", {"cells": {**cells, "utr": "12345"}, "extra": []}, "iso")
    with pytest.raises(InvalidRow, match="entry_type"):
        normalize("settlement", "bank", {"cells": {**cells, "entry_type": "refund"}, "extra": []}, "iso")
    with pytest.raises(InvalidRow, match="reference"):
        normalize("settlement", "bank", {"cells": {**cells, "reference": "UPI/"}, "extra": []}, "iso")


def test_utr_links_rewritten_references_and_blocks_conflicts():
    result = match([ledger("L1", "AAAABBBBCCCCDDDD", utr="512345678901")],
                   [credit("S1", "BANK00000000XYZW", utr="512345678901")], Rules())
    assert links_of(result) == {"L1": (["S1"], "utr")}
    # One typo would pass the fuzzy rules, but two different UTRs are two different payments.
    result = match([ledger("L1", "AAAABBBBCCCCDDDD", utr="512345678901")],
                   [credit("S1", "AAAABBBBCCCCDDDE", utr="512345678902")], Rules())
    assert not result[0]


def test_split_payment_links_all_parts_only_when_unique():
    parts = [credit("S1", "SPLITREF00000001", 3000), credit("S2", "SPLITREF00000001", 7000)]
    assert links_of(match([ledger("L1", "SPLITREF00000001")], parts, Rules())) == {"L1": (["S1", "S2"], "split")}
    # Two ways to make 10000 from these parts: hold for review.
    parts = [credit(f"S{i}", "SPLITREF00000001", gross) for i, gross in enumerate((3000, 7000, 3000, 7000), 1)]
    assert not match([ledger("L1", "SPLITREF00000001")], parts, Rules())[0]


def test_batch_payout_needs_a_unique_subset():
    rows = [ledger(f"L{i}", f"BATCHMEMBER0000{i}", gross) for i, gross in enumerate((1000, 2500, 4000), 1)]
    payout = credit("S9", "PAYOUTREFERENCE1", 7500)
    assert links_of(match(rows, [payout], Rules())) == {row.external_id: (["S9"], "batch") for row in rows}
    # One row left out of the payout: still a unique subset, and the leftover stays unmatched.
    rows.append(ledger("L4", "BATCHMEMBER00004", 900))
    assert set(links_of(match(rows, [payout], Rules()))) == {"L1", "L2", "L3"}
    # Two equal rows make two subsets that fit: neither is linked, both go to review.
    tied = [ledger("L1", "BATCHMEMBER00001", 1000), ledger("L2", "BATCHMEMBER00002", 1000),
            ledger("L3", "BATCHMEMBER00003", 500)]
    links, unresolved, _ = match(tied, [credit("S9", "PAYOUTREFERENCE1", 1500)], Rules())
    assert not links and {row.external_id for row in unresolved} == {"L1", "L2", "L3"}
    assert subset_sums([tied[0], tied[2]], 1500, 2) and not subset_sums([tied[0]], 1500, 2)


def test_reversal_is_reported_against_its_payment():
    left = ledger("L1", "AAAABBBBCCCCDDDD", utr="512345678901")
    paid = credit("S1", "AAAABBBBCCCCDDDD", utr="512345678901")
    back = credit("S2", "AAAABBBBCCCCDDDD", days=2, utr="512345678901", entry_type="reversal")
    stray = credit("S3", "ZZZZBBBBCCCCDDDD", days=0, entry_type="reversal")
    _, _, links, issues, _, reversals = classify(DAY, CUTOFF, [left], [paid, back, stray], Rules())
    categories = {(issue["category"], issue["subject"]) for issue in issues}
    assert ("reversed_payment", "led:L1") in categories and ("unexpected_settlement", "bank:S3") in categories
    assert len(links) == 1 and len(reversals) == 2


def test_model_links_truncated_references_and_holds_ties():
    left, right = ledger("L1", "INV31000123ABCDE"), credit("S1", "INV31000123A")
    assert not match([left], [right], Rules())[0]
    result = match([left], [right], MODEL)
    assert links_of(result) == {"L1": (["S1"], "fuzzy")} and result[0][left][2]["probability"] >= 0.5
    twins = [ledger("L1", "AQWERTYUPASDFGHJ"), ledger("L2", "BQWERTYUPASDFGHJ")]
    links, unresolved, _ = match(twins, [credit("S1", "CQWERTYUPASDFGHJ")], MODEL)
    assert not links and len(unresolved) == 2
    with pytest.raises(ValueError):
        Rules(model={**MODEL.model, "threshold": 1.0})
    with pytest.raises(ValueError):
        Rules(model={**MODEL.model, "weights": dict.fromkeys(FEATURES[:-1], 0.0)})
    assert "model" not in Rules().data() and Rules().data() == Rules(**Rules().data()).data()


@pytest.mark.parametrize("name,file_format", [("upi-settlement.mt940", "mt940"),
                                              ("upi-settlement.camt053.xml", "camt053")])
def test_statements_become_settlement_rows(name, file_format):
    rows = [normalize("settlement", "bank", {"cells": cells, "extra": []}, "iso")
            for cells in parse(file_format, (EXAMPLES / name).read_bytes(), DECLARED)]
    assert [(row["reference"], row["gross"], row.get("utr"), row.get("entry_type", "payment")) for row in rows] == [
        ("K7MZQ2RWX4", 14900, "512345678901", "payment"), ("P3XH8TBV2N", 9900, "512345678902", "payment"),
        ("K7MZQ2RWX4", 14900, "512345678901", "reversal")]
    assert rows[0]["available_at"].isoformat() == "2025-05-13T13:00:00+00:00"
    assert len({row["external_id"] for row in rows}) == 3


def test_statement_rejections():
    camt = (EXAMPLES / "upi-settlement.camt053.xml").read_bytes()
    with pytest.raises(StatementError, match="DTD"):
        parse("camt053", b'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]>' + camt[38:], DECLARED)
    with pytest.raises(StatementError, match="merchant"):
        parse("camt053", camt, {"merchant": "", "account": "a"})
    with pytest.raises(StatementError, match="opening balance"):
        parse("mt940", b":20:X\n:61:2505130513C1,00NTRFREF\n", DECLARED)
    with pytest.raises(StatementError, match="malformed"):
        parse("mt940", b":20:X\n:60F:C250512INR0,00\n:61:not a line\n", DECLARED)


def test_stress_benchmark_scores_groups(tmp_path):
    manifest = generate_stress(tmp_path / "in", tmp_path / "truth", 7, count=2000)
    truth = json.loads((tmp_path / "truth" / "answer_key.json").read_text(encoding="utf-8"))
    assert {"split", "batch", "reversal", "utr_only"} <= {row["case"] for row in truth["rows"]}
    assert any(len(row["settlements"]) > 1 for row in truth["rows"])
    summary, _ = score_results(tmp_path / "truth" / "answer_key.json", offline.run(tmp_path / "in", manifest, MODEL))
    assert summary["link_precision"] == 1.0 and summary["link_recall"] > 0.98
    assert summary["error_metrics"]["split_settlement"]["fn"] == 0
    assert linked({"settlement": "b", "settlements": ["c", "a"]}) == ("a", "c") and linked({"settlement": "b"}) == ("b",)


def test_scale_measure_runs_small():
    result = measure(5000, MODEL, memory=False)
    assert result["ledger_rows"] == 5000 and result["links"] > 4500 and result["rows_per_second"] > 0
