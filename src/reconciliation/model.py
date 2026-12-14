"""Train and calibrate the match-probability model on development data only.

Candidate pairs come from the matcher itself, so the model sees exactly the pairs it will later
score. Labels come from the development answer keys. The evaluation seeds are never read here.
"""

import json
import math
from pathlib import Path

from . import offline
from .contracts import timestamp
from .evaluation import linked
from .matching import FEATURES, Rules, match

# A model that accepts nothing, used only to collect candidate pairs.
COLLECTOR = {"weights": dict.fromkeys(FEATURES, 0.0), "intercept": -30.0, "threshold": 0.999}
THRESHOLDS = (0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95, 0.97, 0.98, 0.99, 0.995)


def candidate_pairs(inputs, truth_path, base):
    manifest = json.loads((Path(inputs) / "manifest.json").read_text(encoding="utf-8"))
    truth = json.loads(Path(truth_path).read_text(encoding="utf-8"))
    answers = {row["ledger"]: set(linked(row)) for row in truth["rows"] if row["settlement"]}
    ledger, settlement, _ = offline.load(inputs, manifest)
    ledger, settlement = offline.available(ledger, settlement, timestamp(manifest["final_cutoff"]))
    pairs = []
    match(ledger, [row for row in settlement if row.entry_type == "payment"],
          Rules(**{**base.data(), "model": COLLECTOR}), pairs=pairs)
    return [(values, float(right in answers.get(left, ()))) for left, right, values in pairs]


def fit(samples, *, rate=0.5, rounds=4000, penalty=1e-3):
    """Full-batch gradient descent on L2-regularised log loss. Deterministic for a given input order."""
    weights, intercept = [0.0] * len(FEATURES), 0.0
    count = len(samples)
    for _ in range(rounds):
        gradient, bias = [0.0] * len(FEATURES), 0.0
        for values, label in samples:
            z = intercept + sum(w * x for w, x in zip(weights, values))
            error = 1 / (1 + math.exp(-max(-60.0, min(60.0, z)))) - label
            bias += error
            for index, x in enumerate(values):
                gradient[index] += error * x
        weights = [w - rate * (g / count + penalty * w) for w, g in zip(weights, gradient)]
        intercept -= rate * bias / count
    return {"weights": {name: round(w, 4) for name, w in zip(FEATURES, weights)}, "intercept": round(intercept, 4)}


def calibrate(datasets, base, fitted, *, target_precision=1.0):
    """Choose the lowest threshold whose model links on development data meet the target precision."""
    curve = []
    for threshold in THRESHOLDS:
        rules = Rules(**{**base.data(), "model": {**fitted, "threshold": threshold}})
        accepted = correct = held = 0
        for inputs, truth_path in datasets:
            manifest = json.loads((Path(inputs) / "manifest.json").read_text(encoding="utf-8"))
            truth = json.loads(Path(truth_path).read_text(encoding="utf-8"))
            answers = {row["ledger"]: linked(row) for row in truth["rows"] if row["settlement"]}
            for result in offline.run(inputs, manifest, rules):
                for link in result["matches"]:
                    if link["method"] == "fuzzy":
                        accepted += 1
                        correct += answers.get(link["ledger"]) == linked(link)
                held += sum(row["category"] == "ambiguous_match" for row in result["exceptions"])
        curve.append(dict(threshold=threshold, model_links=accepted, correct=correct,
                          precision=correct / accepted if accepted else None, review_queue=held))
    passing = [row for row in curve if row["precision"] is not None and row["precision"] >= target_precision]
    chosen = min(passing, key=lambda row: row["threshold"]) if passing else curve[-1]
    return chosen["threshold"], curve


def train(datasets, base):
    samples = [sample for inputs, truth in datasets for sample in candidate_pairs(inputs, truth, base)]
    fitted = fit(samples)
    threshold, curve = calibrate(datasets, base, fitted)
    rules = Rules(**{**base.data(), "model": {**fitted, "threshold": threshold}})
    positives = sum(label for _, label in samples)
    return rules, dict(pairs=len(samples), positive_pairs=int(positives), threshold_curve=curve,
                       chosen_threshold=threshold, target_precision=1.0)
