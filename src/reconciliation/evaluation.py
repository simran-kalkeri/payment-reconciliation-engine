"""Score completed reconciliation results against a separate answer key."""

import json
from collections import Counter
from datetime import timedelta
from pathlib import Path

from .contracts import timestamp
from .reporting import json_file

CATEGORIES = ("missing_settlement", "duplicate_settlement", "amount_mismatch", "late_settlement",
              "reference_mismatch")
METHODS = ("utr", "exact", "split", "diagnostic", "fuzzy", "batch")


def linked(row):
    """The settlements a truth row or a predicted link covers, as a sorted tuple."""
    return tuple(sorted(row.get("settlements") or [row["settlement"]]))


def shown(value):
    """One settlement as its key; a group as a list."""
    return None if value is None else value[0] if len(value) == 1 else list(value)


def metrics(expected, predicted):
    tp, fp, fn = len(expected & predicted), len(predicted - expected), len(expected - predicted)
    return dict(tp=tp, fp=fp, fn=fn, support=tp + fn,
                precision=tp / (tp + fp) if tp + fp else None,
                recall=tp / (tp + fn) if tp + fn else None)


def evaluate(truth_path, result_paths, output):
    results = [json.loads(Path(path).read_text(encoding="utf-8")) for path in result_paths]
    summary, analysis = score_results(truth_path, results)
    output = Path(output)
    json_file(output / "metrics.json", summary)
    json_file(output / "mistake-analysis.json", analysis)
    return summary


def score_results(truth_path, results):
    truth = json.loads(Path(truth_path).read_text(encoding="utf-8"))
    if not results or any(row["report"]["status"] != "complete" for row in results):
        raise ValueError("Evaluate one or more complete result exports")
    reports = {row["report"]["business_date"]: row["report"] for row in results}
    if len(reports) != len(results) or not reports.keys() <= set(truth["business_dates"]):
        raise ValueError("Use exactly one result per evaluated date")
    if len({row["config_hash"] for row in reports.values()}) != 1:
        raise ValueError("All evaluated dates must use the same matcher configuration")
    keys = ("kind", "source", "date_format", "sha256")
    expected_inputs = {tuple(row[key] for key in keys) for row in truth["files"]}
    if any({tuple(row[key] for key in keys) for row in report["inputs"]} != expected_inputs
           for report in reports.values()):
        raise ValueError("Result input hashes do not agree with the evaluation manifest")
    cutoffs = {day: timestamp(report["cutoff"]) for day, report in reports.items()}
    available_truth = {}
    categories = tuple(truth.get("categories", CATEGORIES))
    expected = {name: set() for name in categories}
    for row in truth["rows"]:
        if row["business_date"] not in cutoffs:
            continue
        cutoff = cutoffs[row["business_date"]]
        left = row["ledger"]
        if row["available_at"] is None or timestamp(row["available_at"]) > cutoff:
            if cutoff >= timestamp(row["deadline"]) + timedelta(hours=reports[row["business_date"]]["grace_hours"]):
                expected["missing_settlement"].add(left)
            continue
        available_truth[left] = linked(row)
        for category in set(row["labels"]) & {"amount_mismatch", "reference_mismatch", "split_settlement"}:
            expected[category].add(left)
        reversal = row.get("reversal")
        if reversal and timestamp(reversal["available_at"]) <= cutoff:
            expected["reversed_payment"].add(left)
        if timestamp(row["settlement_day_start"]) >= (
                timestamp(row["deadline"]) + timedelta(hours=reports[row["business_date"]]["grace_hours"])):
            expected["late_settlement"].add(left)
        extras = tuple(sorted(item["settlement"] for item in row["extras"] if timestamp(item["available_at"]) <= cutoff))
        if extras:
            expected["duplicate_settlement"].add((left, row["settlement"], extras))

    predictions = [row for result in results for row in result["matches"]]
    exceptions = [row for result in results for row in result["exceptions"]]
    predicted = {name: set() for name in categories}
    abstentions = {}
    for row in exceptions:
        category, subject = row["category"], row["subject"]
        if category == "duplicate_settlement":
            ev = row["evidence"]
            predicted[category].add((subject, ev["original"], tuple(sorted(ev["extras"]))))
        elif category in categories:
            predicted[category].add(subject)
        elif category == "ambiguous_match":
            abstentions[subject] = row["evidence"]
    wrong, misses = [], []
    matched = {row["ledger"]: linked(row) for row in predictions}
    for row in predictions:
        correct = available_truth.get(row["ledger"])
        if linked(row) != correct:
            wrong.append(dict(**row, true_settlement=shown(correct),
                              likely_reason=("No eligible true settlement at this cutoff" if correct is None else
                                             "A competing reference was chosen instead of the true settlement")))
    for ledger, settlement in available_truth.items():
        if matched.get(ledger) != settlement:
            reason = abstentions.get(ledger, {}).get("reason", "different_link" if ledger in matched else
                                                    "no_eligible_or_retained_candidate")
            misses.append(dict(ledger=ledger, true_settlement=shown(settlement), reason=reason))
    false_by_pass = Counter(row["method"] for row in wrong)
    breakdown = {name: metrics(expected[name], predicted[name]) for name in categories}
    links = metrics({(ledger, value) for ledger, value in available_truth.items()},
                    {(ledger, value) for ledger, value in matched.items()})
    summary = dict(seed=truth["seed"], business_dates=sorted(reports), cutoffs={day: val.isoformat()
                   for day, val in cutoffs.items()}, config_hash=next(iter(reports.values()))["config_hash"],
                   excluded_invalid_rows=len(truth["invalid_rows"]), error_metrics=breakdown,
                   false_matches={name: false_by_pass[name] for name in METHODS
                                  if name in ("exact", "diagnostic", "fuzzy") or false_by_pass[name]},
                   links_by_pass=dict(sorted(Counter(row["method"] for row in predictions).items())),
                   link_precision=links["precision"], link_recall=links["recall"],
                   true_links=len(available_truth), predicted_links=len(predictions), missed_true_links=len(misses),
                   abstentions=len(abstentions), deliberate_ambiguities_retained=len(
                       set(truth["deliberate_ambiguity"]) & abstentions.keys()),
                   missed_link_reasons=dict(Counter(row["reason"] for row in misses)))
    return summary, {
        "false_fuzzy_matches": [row for row in wrong if row["method"] == "fuzzy"],
        "all_incorrect_links": wrong, "missed_true_links": misses, "abstentions": abstentions,
    }


def explain_misses(analysis, minimum_score, minimum_margin):
    """Explain each missed link using recorded evidence and the active rules."""
    wrong = {row["ledger"]: row for row in analysis["all_incorrect_links"]}
    summaries = {
        "competing_exact_claims": ("Competing exact matches", "The exact pass held this entry for review."),
        "competing_diagnostic_claims": ("Competing amount checks",
                                        "The amount mismatch check held this entry for review."),
        "no_eligible_or_retained_candidate": (
            "No candidate retained",
            "The engine kept no candidate for this entry. The recorded evidence can't identify which check excluded it.",
        ),
    }
    cases = []
    for miss in analysis["missed_true_links"]:
        ledger = miss["ledger"]
        reason = miss["reason"]
        abstention = analysis["abstentions"].get(ledger, {})
        candidates = abstention.get("candidates", [])
        if ledger in wrong:
            method = {"exact": "exact", "diagnostic": "amount mismatch", "fuzzy": "fuzzy"}[wrong[ledger]["method"]]
            label, detail = "Wrong settlement linked", f"The {method} pass linked this entry to a different settlement."
        elif reason == "below_score_or_reciprocal_margin" and candidates:
            label, detail = explain_fuzzy_rejection(ledger, candidates, minimum_score, minimum_margin)
        else:
            label, detail = summaries.get(reason, ("Reason unavailable", "The result contains no specific reason."))
        cases.append({**miss, "label": label, "detail": detail, "candidates": candidates})
    return {
        "reason_counts": dict(Counter(case["label"] for case in cases)),
        "cases": cases,
    }


def explain_fuzzy_rejection(ledger, candidates, minimum_score, minimum_margin):
    own = sorted((row for row in candidates if row["ledger"] == ledger),
                 key=lambda row: (-row["score"], row["settlement"]))
    top = own[0]
    score = top["score"]
    if score < minimum_score:
        return "Reference score too low", f"The best reference scored {score}/100. The minimum is {minimum_score}."
    competitors = [
        ("Another settlement for this ledger entry", own[1]["score"] if len(own) > 1 else None),
        ("Another ledger entry for this settlement", max(
            (row["score"] for row in candidates
             if row["ledger"] != ledger and row["settlement"] == top["settlement"]), default=None)),
    ]
    for description, rival_score in competitors:
        if rival_score is not None and score - rival_score < minimum_margin:
            label = "Tied candidates" if score == rival_score else "Competing candidates too close"
            return label, (f"{description} scored {rival_score}/100. This pair scored {score}/100 and "
                           f"needed a lead of at least {minimum_margin} points.")
    return "Match confidence check failed", "The recorded candidates did not meet the match confidence checks."
