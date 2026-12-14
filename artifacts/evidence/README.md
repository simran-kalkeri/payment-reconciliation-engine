# Verification evidence

The standard-benchmark artifacts below came from matcher 1.0.0 on Python 3.14.4 and native PostgreSQL 17.12 on Windows; matcher 2.0.0 reproduces the same links and exception counts on that benchmark. A fresh virtual environment installed from the lockfile and passed `pip check`. The current test report records 51 passing tests on Python 3.14.4 against a local PostgreSQL 16.2 server; the suite also passed on Python 3.12. The GitHub Actions workflow also passed the PostgreSQL suite and completed the full demo with the matcher in its restricted Compose container. [Local test report](test-results.xml) · [Verified Compose run](https://github.com/simran-kalkeri/payment-reconciliation-engine/actions/runs/43580549621)

| Deliverable | Evidence |
| --- | --- |
| Synthetic development data | [Manifest](datasets/development/manifest.json), [ledger](datasets/development/ledger.csv), [settlements](datasets/development/settlements.csv), and two alternate date-format inputs named in the manifest |
| Synthetic held-out evaluation data | [Manifest](datasets/evaluation/manifest.json), [ledger](datasets/evaluation/ledger.csv), [settlements](datasets/evaluation/settlements.csv), and two alternate date-format inputs named in the manifest |
| Answer keys | [Development](truth/development/answer_key.json) and [held-out evaluation](truth/evaluation/answer_key.json), stored outside input and matcher runtime paths |
| Threshold comparison | [Development results](development-selection.json) and [frozen configuration](../../config/frozen.json) |
| Daily reports | [Early May 12 snapshot](reports/early-2025-05-12/report.md), [May 12](reports/2025-05-12/report.md), [May 13](reports/2025-05-13/report.md), and [May 14](reports/2025-05-14/report.md). Each includes companion JSON and CSV files. |
| Evaluation | [Metrics](metrics.json) and [mistake analysis](mistake-analysis.json) |
| Rerun and reviewer evidence | [Counts and hashes](rerun.json) and [review history](review.json) |
| Backup/restore | [Source verification](restore-source.json) and [restored verification](restore-check.json) |
| Test and failure recovery evidence | [JUnit results](test-results.xml) |
| Scale | [One million ledger rows matched in memory](scale.json) by the [scale workflow](../../.github/workflows/scale.yml) on a GitHub Actions runner |
| Stress benchmark and model comparison (matcher 2.0.0, through PostgreSQL) | [Both configurations on both held-out seeds](comparison.json), [model and threshold](../../config/model.json), [training record and threshold curve](../../config/model-card.json) |

The published inputs and answer keys are synthetic and intended for reproducibility. For an independent assessment of later matcher changes, generate a new held-out seed and keep its answer key private until configuration is frozen.
