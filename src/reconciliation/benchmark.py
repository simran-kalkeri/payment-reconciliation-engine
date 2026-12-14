"""Train the match model and compare matcher configurations on both benchmarks, without the database."""

import json
from pathlib import Path

from . import model, offline
from .evaluation import score_results
from .generator import DEV_SEED, EVAL_SEED, generate
from .matching import Rules
from .reporting import json_file
from .stress import STRESS_DEV_SEED, STRESS_EVAL_SEED, generate_stress

DEVELOPMENT = (("standard", generate, DEV_SEED), ("stress", generate_stress, STRESS_DEV_SEED))
EVALUATION = (("standard", generate, EVAL_SEED), ("stress", generate_stress, STRESS_EVAL_SEED))


def dataset(work_dir, name, create, seed):
    inputs, truth = Path(work_dir) / "inputs" / f"{name}-{seed}", Path(work_dir) / "truth" / f"{name}-{seed}"
    if not (inputs / "manifest.json").exists():
        create(inputs, truth, seed)
    return inputs, truth / "answer_key.json"


def train_model(out, card, base, work_dir):
    datasets = [dataset(work_dir, *item) for item in DEVELOPMENT]
    rules, info = model.train(datasets, Rules.read(Path(base)))
    json_file(Path(out), rules.data())
    summary = dict(trained_on={name: seed for name, _, seed in DEVELOPMENT}, features=list(rules.model["weights"]),
                   **info)
    json_file(Path(card), summary)
    return summary


def summarize(summary):
    return dict(link_precision=summary["link_precision"], link_recall=summary["link_recall"],
                true_links=summary["true_links"], predicted_links=summary["predicted_links"],
                false_links=sum(summary["false_matches"].values()), missed_links=summary["missed_true_links"],
                held_for_review=summary["abstentions"], links_by_pass=summary["links_by_pass"],
                missed_link_reasons=summary["missed_link_reasons"],
                error_metrics={name: {key: value[key] for key in ("tp", "fp", "fn", "precision", "recall")}
                               for name, value in summary["error_metrics"].items()})


def compare(rule_paths, out, work_dir):
    table = {}
    for name, create, seed in EVALUATION:
        inputs, truth = dataset(work_dir, name, create, seed)
        manifest = json.loads((inputs / "manifest.json").read_text(encoding="utf-8"))
        loaded = offline.load(inputs, manifest)
        for path in rule_paths:
            summary, _ = score_results(truth, offline.run(inputs, manifest, Rules.read(Path(path)), loaded=loaded))
            table.setdefault(name, {})[Path(path).stem] = dict(seed=seed, **summarize(summary))
    json_file(Path(out), table)
    return table
