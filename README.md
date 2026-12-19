# Payment Reconciliation Engine

A PostgreSQL-backed engine that reconciles expected collections (a ledger) against bank and UPI settlement files, even when settlements arrive late, are duplicated, carry deducted fees, have mistyped or bank-rewritten references, arrive split into parts or bundled into one payout, or are later reversed.

Manual reconciliation breaks down when settlement files are messy: references drift, the same file is redelivered, amounts differ by fees, and arrivals miss the cutoff. This engine stages every file durably (CSV, SWIFT MT940 or ISO 20022 camt.053), matches records on bank UTRs, exact references, split and batch sums, and a calibrated match probability, sends uncertain matches to a human review queue instead of guessing, and lets you replay the same inputs without creating duplicate records. A local dashboard walks through the whole pipeline, from synthetic CSV generation to matching, daily reports, exception review and evaluation against a separate answer key.

[![Verify PostgreSQL and isolated demo](https://github.com/simran-kalkeri/payment-reconciliation-engine/actions/workflows/verification.yml/badge.svg?branch=main)](https://github.com/simran-kalkeri/payment-reconciliation-engine/actions/workflows/verification.yml)
![Version](https://img.shields.io/badge/version-0.1.0-blue)
[![Python 3.12–3.14](https://img.shields.io/badge/Python-3.12%E2%80%933.14-3776AB?logo=python&logoColor=white)](#tech-stack)
[![PostgreSQL 17](https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white)](#tech-stack)
[![SQLAlchemy](https://img.shields.io/badge/SQLAlchemy-2.0-D71F00?logo=sqlalchemy&logoColor=white)](#tech-stack)
[![Docker Compose](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)](compose.yaml)

## Table of Contents

- [Features](#features)
- [Demo / Screenshots](#demo--screenshots)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Installation & Setup](#installation--setup)
- [Usage](#usage)
- [API Documentation](#api-documentation)
- [Testing](#testing)
- [Deployment](#deployment)
- [Contributing](#contributing)
- [Roadmap / Future Improvements](#roadmap--future-improvements)
- [License](#license)
- [Contact / Author](#contact--author)

## Features

- **Synthetic data generator**: creates a ledger CSV and a settlement CSV with at least 10,000 valid rows and at most 15,000 data rows combined, covering two to seven recent business dates. Each dataset seeds missing, duplicate, late, amount-mismatch and reference-mismatch cases, plus deducted fees, mixed date formats and reference whitespace. The answer key is written separately so matching never sees it.
- **Durable ingestion and validation**: verifies file hashes, keeps the original bytes, and stages rows in PostgreSQL. Workers parse money with `Decimal`, store integer paise, normalize dates and references, and quarantine invalid rows with reasons. A worker crash rolls back both the claim and the staged rows.
- **Matching passes, strongest evidence first**: the bank's 12-digit UTR; exact reference and gross; split payments (several same-reference credits whose amounts add up to one expected payment); a diagnostic pass for unique same-reference amount differences; reference similarity (RapidFuzz, Damerau–Levenshtein); and batch payouts (one credit that equals a unique set of a merchant's open entries for one day). Every pass must be unique and reciprocal, so ties go to review.
- **Calibrated match probability**: a small logistic model over reference similarity, truncation, amount and date gaps, and each pair's lead over its rivals replaces the hand-set score floor. It is trained on development seeds only, and its threshold is chosen for a target precision, with the review-queue size reported at every threshold ([model card](config/model-card.json)). The score/margin rules remain available as `config/frozen.json`.
- **Bank statements**: `reconcile ingest --format mt940|camt053` reads SWIFT MT940 and ISO 20022 camt.053 statements into the same staged rows as a CSV. Credits become settlements, debits become reversals, UTRs come from the clearing reference or narrative, and declared charges are added back to gross. Raw bytes are captured before parsing.
- **Reversals**: a reversal (`entry_type=reversal`, or a statement debit) is paired with the settled payment it returns, by UTR or reference and amount, and reported as a reversed payment. Unpaired reversals appear as unexpected settlements.
- **Daily reports**: matched and unmatched totals and financial exposure by category, downloadable as CSV, JSON or Markdown, with versioned snapshots per business date and an IST settlement cutoff.
- **Exception workbench**: inspect source evidence, resolve or reopen a case with an operator name and reason, and keep a full audit history. Optimistic versioning rejects stale updates.
- **Idempotent replay**: file fingerprints and stable transaction IDs separate redelivery from real duplicate settlements. An identical replay checks the result hash before reusing the report and keeps review history.
- **Offline evaluation**: precision and recall by error type, link precision and recall, false matches by pass, and explanations of misses drawn from recorded candidate evidence.
- **Two independent benchmarks**: the standard benchmark, plus a harder stress benchmark that adds batch payouts, split payments, fees the bank deducted without declaring, references the bank rewrote (rail prefixes, truncation to 12 characters, swapped characters, or replaced outright), sequential invoice numbers with near-identical neighbours, combined errors and reversals.
- **Scale check**: `reconcile scale` matches synthetic rows in memory and reports throughput and peak memory. On a GitHub Actions runner, [one million ledger rows](artifacts/evidence/scale.json) and 983,054 settlements matched in 17.5 seconds (about 114,000 rows per second) with 2.2 GB peak traced memory ([scale workflow](.github/workflows/scale.yml)).
- **Isolated matcher container**: an optional Docker image that contains no generator or evaluator code, runs read-only as an unprivileged user, and connects with a restricted database role.
- **Local dashboard**: a live workflow canvas for Generate → Ingest → Match → Publish → Evaluate → Replay, where each node explains its rules and checks.

### Results

On the fixed-seed benchmark in this repository, the matcher linked **12,248 of 12,260 true pairs** with **zero false links** across three business dates. Each missed link had tied candidates and went to review. The fuzzy setting (score 80, margin 6) was frozen on development seed 4242 before scoring held-out seed 90125.

| Exception category | TP | FP | FN | Support | Precision | Recall |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Missing settlement | 140 | 0 | 12 | 152 | 100% | 92.11% |
| Duplicate settlement | 140 | 0 | 0 | 140 | 100% | 100% |
| Amount mismatch | 153 | 0 | 0 | 153 | 100% | 100% |
| Late settlement | 164 | 0 | 0 | 164 | 100% | 100% |
| Reference mismatch | 151 | 0 | 12 | 163 | 100% | 92.64% |

The match-probability model gives the same result on this benchmark: the 12 misses are ties that no reference-based rule can break.

**Stress benchmark** (held-out seed 271828, 9,062 true links over three business dates; model and rules both frozen on development seeds 4242 and 31337 before scoring):

| | Score/margin rules | Match probability |
| --- | ---: | ---: |
| Link precision | 100% | 100% |
| Link recall | 97.76% (8,859 of 9,062) | **99.53%** (9,019 of 9,062) |
| Held for review | 162 | 62 |
| Reference mismatch recall | 61.26% | 97.30% |
| Amount mismatch recall | 75.00% | 100% |
| Missing settlement precision | 70.44% | 100% |
| Split settlement / reversed payment recall | 100% / 100% | 100% / 100% |

Both configurations use the new UTR, split and batch passes (4,168 UTR, 100 split and 151 batch links). The model adds 160 links the score floor rejects: references truncated to 12 characters, and references with both a typo and an amount change, which the rules mislabel as missing. The 43 links it still misses are all held for review rather than guessed: 12 deliberate ties without a UTR, and 31 batch entries where two equal amounts make two subsets fit the payout. In 12 further ties the true payment carries a UTR, and all 12 are resolved. The stress generator, like the standard one, is synthetic and written alongside the engine, so these figures show behaviour on known failure modes, not field accuracy.

On the development seed, score/margin pairs of 80/6, 88/8 and 94/10 missed 12, 22 and 167 links respectively, all with zero false links. The replay check redelivered all four evaluation files and reprocessed 24,844 staged rows with matching business hashes and durable counts. A separate dump and restore verified raw hashes, business snapshots and review counts. The benchmark uses extra CSVs to exercise separate date-format declarations; a dashboard run uses one ledger CSV and one settlement CSV. Details: [benchmark write-up](docs/write-up.md), [case evidence](artifacts/evidence/mistake-analysis.json), [rerun evidence](artifacts/evidence/rerun.json), [review history](artifacts/evidence/review.json), [evidence index](artifacts/evidence/README.md).

## Demo / Screenshots

The [project site](https://simran-kalkeri.github.io/payment-reconciliation-engine/) lets you zip up an example day matched by the engine. There is no hosted demo of the dashboard; it runs locally at [localhost:8765](http://localhost:8765/). A walkthrough of a two-file dashboard run is in the [project write-up (PDF)](docs/project-write-up.pdf), and a sample output is the [May 12 daily report](artifacts/evidence/reports/2025-05-12/report.md).

<!-- Add dashboard screenshots here, e.g. ![Pipeline view](docs/images/pipeline.png) -->

## Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | HTML, CSS and vanilla JavaScript (no build step), served by Python's built-in HTTP server |
| Backend | Python 3.12–3.14, Typer CLI, `Decimal` money parsing, RapidFuzz for reference similarity, a pure-Python logistic model |
| Database | PostgreSQL 17, SQLAlchemy 2.0, Psycopg 3, Alembic migrations |
| Tools & DevOps | Docker and Docker Compose, pytest, GitHub Actions, python-dotenv |

## Project Structure

```text
payment-reconciliation-engine/
├── src/reconciliation/        # Python package (installed as the `reconcile` CLI)
│   ├── cli.py                 # Typer commands: migrate, generate, ingest, worker, reconcile, demo, dashboard, issues ...
│   ├── generator.py           # Standard benchmark: synthetic CSVs and a separate answer key
│   ├── stress.py              # Stress benchmark: batches, splits, rewritten references, reversals
│   ├── ingestion.py           # Raw file capture, hashing and staging
│   ├── statements.py          # MT940 and camt.053 statement parsers
│   ├── normalization.py       # Money, date and reference normalization
│   ├── matching.py            # UTR, exact, split, diagnostic, fuzzy/model and batch passes
│   ├── model.py               # Trains and calibrates the match-probability model
│   ├── offline.py             # In-memory runs over generated files (training and benchmarks)
│   ├── benchmark.py           # `train` and `benchmark` commands
│   ├── scale.py               # Throughput and memory measurement
│   ├── reconcile.py           # Builds and publishes a reconciliation result
│   ├── reporting.py           # Daily reports (CSV / JSON / Markdown)
│   ├── workbench.py           # Exception listing, review and audit history
│   ├── evaluation.py          # Scores results against the answer key
│   ├── demo.py                # Fixed-seed end-to-end benchmark
│   ├── dashboard.py           # Local HTTP server and JSON API
│   ├── dashboard_pipeline.py  # Background pipeline run for the dashboard
│   ├── matcher_entry.py       # Entry point for the isolated matcher container
│   └── web/                   # Dashboard HTML, CSS and JS
├── migrations/                # Alembic environment and schema versions
├── tests/                     # Unit, scenario and PostgreSQL integration tests
├── config/frozen.json         # Score/margin rules frozen from the development seed
├── config/model.json          # Match-probability model and threshold (model-card.json: training record)
├── examples/statements/       # Sample MT940 and camt.053 statements
├── scripts/                   # Restricted matcher grants and restore verification
├── docs/                      # Architecture, business rules, ADRs, runbook, write-ups
├── artifacts/evidence/        # Committed datasets, answer keys, reports, metrics, test results
├── Dockerfile                 # Isolated matcher image
├── compose.yaml               # PostgreSQL service and optional matcher profile
├── dashboard.cmd              # Windows shortcut for a portable local install in .local
├── pyproject.toml             # Package metadata and pytest settings
└── requirements.lock          # Pinned dependencies
```

Design background: [architecture](docs/architecture.md), [design decisions](docs/decisions/README.md), [input contracts and business rules](docs/business-rules.md), [implementation plan](docs/implementation-plan.md), [runbook, backup and recovery](docs/runbook.md).

## Installation & Setup

### Prerequisites

- Python **3.12 or newer** with `pip` and `venv` (CI tests 3.12, 3.13 and 3.14.4; the matcher image uses 3.14.4)
- **Docker Desktop** with Docker Compose for the bundled PostgreSQL **17.12**, or an existing local PostgreSQL server
- A web browser. The dashboard uses port **8765** and the bundled database uses **55432**. No Node.js is needed.

### Steps (Windows PowerShell)

1. Create the environment and install the locked dependencies:

   ```powershell
   python -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r requirements.lock
   .\.venv\Scripts\python.exe -m pip install --no-deps -e .
   ```

2. Create `.env` from the example and edit it:

   ```powershell
   if (-not (Test-Path .env)) { Copy-Item .env.example .env }
   notepad .env
   ```

   Choose a local password and use it in both `POSTGRES_PASSWORD` and `RECON_DATABASE_URL` (URL-encode it in the URL if it has special characters):

   ```dotenv
   POSTGRES_PASSWORD=YOUR_LOCAL_PASSWORD
   RECON_DATABASE_URL=postgresql+psycopg://reconciliation:YOUR_LOCAL_PASSWORD@127.0.0.1:55432/reconciliation
   ```

3. Start PostgreSQL, apply migrations and open the dashboard (use the same three commands for later starts):

   ```powershell
   docker compose up -d --wait db
   .\.venv\Scripts\reconcile.exe migrate
   .\.venv\Scripts\reconcile.exe dashboard --local-demo --open-browser
   ```

   Open [localhost:8765](http://localhost:8765/) if the browser does not open. Press **Ctrl+C** to stop. Add `--port 8766` if 8765 is busy. Local demo mode is for synthetic data and binds to this computer only. If you already run PostgreSQL, point `RECON_DATABASE_URL` at a demo database and start from the `migrate` command.

On macOS or Linux, use `python3 -m venv .venv`, `.venv/bin/python`, `.venv/bin/reconcile`, and `cp .env.example .env`.

**Windows shortcut:** if the portable demo is already installed in `.local`, run `.\dashboard.cmd`. It starts the local PostgreSQL if needed, applies migrations and opens the dashboard.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_PORT` | Compose database user, name and host port (defaults: `reconciliation`, `reconciliation`, `55432`) |
| `POSTGRES_PASSWORD` | Password for the Compose database (required) |
| `RECON_DATABASE_URL` | SQLAlchemy URL the engine connects to (required) |
| `RECON_MIGRATION_URL` | Optional separate connection for migrations |
| `RECON_TEST_DATABASE_URL` | Optional database for the PostgreSQL test suite |
| `RECON_REQUIRE_POSTGRES` | Set to `1` to make tests fail instead of skip without PostgreSQL |
| `RECON_MATCHER_URL` | Restricted `recon_matcher` connection used by the isolated matcher |
| `RECON_RAW_DIR` | Where raw input bytes are retained (default `artifacts/work/raw`) |

## Usage

### Dashboard walkthrough

1. **Pipeline** → **Generate dataset**. Download the ledger CSV, settlements CSV, manifest and answer key.
2. **Run reconciliation** and follow the stages through **Evaluation**. Click a workflow node to see its rules and checks.
3. **Daily reports**: pick a business date and download CSV, JSON or Markdown. **Report version** distinguishes saved results for the same day.
4. **Exceptions**: choose an item, click **Review**, inspect the evidence and resolve it with your name and a reason.
5. Back on **Pipeline**, click **Run again** to replay the same inputs and compare result IDs and evaluation.

### Fixed-seed benchmark

```powershell
.\.venv\Scripts\reconcile.exe demo
```

Writes reports, evaluation and replay evidence under `artifacts/work/`. Add `--retune` to compare settings on the development seed before scoring the held-out seed. The demo also runs the stress benchmark through PostgreSQL and writes `artifacts/work/comparison.json`, scoring the score/margin rules and the match-probability model on both benchmarks.

### Model, benchmarks and scale

```powershell
.\.venv\Scripts\reconcile.exe train        # retrain config/model.json on development seeds only
.\.venv\Scripts\reconcile.exe benchmark    # compare configurations on both held-out seeds, in memory
.\.venv\Scripts\reconcile.exe scale --rows 100000
```

`benchmark` takes `--rules PATH` once per configuration. `scale` builds rows in memory and needs about 2.2 KB of memory per ledger row, mostly for recorded evidence; one million rows runs in the [scale workflow](.github/workflows/scale.yml). The scale data packs ten times more payments into each merchant-day than the 100,000-row run, so equal amounts collide more often: 4,921 entries (0.5%) were held for review, against 9 at 100,000 rows. To reproduce a saved dataset: `reconcile generate artifacts/work/inputs artifacts/work/truth --from-manifest PATH_TO_MANIFEST`.

### Operator commands

| Task | Example |
| --- | --- |
| Generate CSVs and a separate answer key | `reconcile generate artifacts/work/inputs artifacts/work/truth --seed 4242` |
| Generate the stress benchmark | `reconcile generate artifacts/work/stress artifacts/work/stress-truth --profile stress --seed 271828` |
| Capture and stage a file | `reconcile ingest artifacts/work/inputs/ledger.csv ledger ledger-office` |
| Stage a bank statement | `reconcile ingest examples/statements/upi-settlement.mt940 settlement hdfc --format mt940 --merchant merchant-07 --account account-1 --published-at 18:30` |
| Check file IDs and validation | `reconcile files` |
| Process staged rows | `reconcile worker --name local --file 1 --file 2` |
| Persistent worker / readiness | `reconcile worker --watch`, `reconcile health` |
| Reconcile explicit file membership | `reconcile reconcile daily 2025-05-12 2025-05-18T00:00:00+05:30 --file 1 --file 2 --sources-complete` |
| Re-export a published snapshot | `reconcile report 1` |
| Score exported results offline | `reconcile evaluate artifacts/work/truth/answer_key.json --result artifacts/work/exports/run-1/result.json` |
| Verify staged rows and a replay | `reconcile verify-rerun daily 2025-05-12 2025-05-18T00:00:00+05:30 --file 1 --file 2` |
| List and inspect reviews | `reconcile issues list --scope daily --status open`, `reconcile issues show 1` |
| Resolve or reopen | `reconcile issues resolve 1 --version 1 --actor operator --reason "Confirmed with bank"` |
| Read audit history | `reconcile issues history 1` |

On Windows, use `.\.venv\Scripts\reconcile.exe` if the environment is not active. Replace IDs with those from your database, and pass `--date-format` when a file's declared format differs from ISO. An incomplete run exports a diagnostic and exits with status 2.

## API Documentation

The dashboard exposes a small JSON API on `http://localhost:8765`. Outside `--local-demo` mode, requests need the session cookie set by `POST /api/session` with the access key printed by the `dashboard` command. POST requests must be same-origin with `Content-Type: application/json` (bodies up to 8 KB).

| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/api/session` | Exchange the access key for a session cookie |
| `POST` | `/api/datasets` | Generate a new synthetic dataset (`201`) |
| `GET` | `/api/datasets/current` | Current dataset metadata |
| `GET` | `/api/datasets/{id}/{file}` | Download `ledger.csv`, `settlements.csv`, `manifest.json` or `answer_key.json` |
| `POST` | `/api/datasets/{id}/reconcile` | Start the reconciliation pipeline (`202`) |
| `GET` | `/api/pipeline` | Pipeline status and saved result |
| `GET` | `/api/reports?scope=daily&day=YYYY-MM-DD` | Report index |
| `GET` | `/api/reports/{id}[.json\|.csv\|.md]` | One report as JSON, or as a file download |
| `GET` | `/api/issues?scope=daily&day=YYYY-MM-DD` | Exceptions for a scope and day (optional `status`, `category`, `merchant`, `include_inactive=1`, `after` cursor; 30 per page with `next`) |
| `GET` | `/api/issues/{id}` | One exception and its audit history |
| `POST` | `/api/issues/{id}/review` | Resolve or reopen an exception |

Example review request:

```http
POST /api/issues/1/review
Content-Type: application/json

{ "action": "resolve", "version": 1, "actor": "operator", "reason": "Confirmed with bank" }
```

Returns `200` with the updated exception (its `version` incremented), `409` if the version or review state changed, or `404` for an unknown ID. Errors use the shape `{ "error": "message" }`.

## Testing

The suite (`tests/`) has 51 unit, scenario and PostgreSQL integration tests. PostgreSQL tests are skipped unless `RECON_TEST_DATABASE_URL` is set; its role must be able to create schemas and temporary roles.

```powershell
$env:RECON_REQUIRE_POSTGRES = "1"
.\.venv\Scripts\python.exe -m pytest -q
```

The last recorded run (51 tests, 0 failures) is in [`artifacts/evidence/test-results.xml`](artifacts/evidence/test-results.xml). CI runs the suite on Python 3.12, 3.13 and 3.14.4, plus the isolated held-out demo on every push and pull request ([`verification.yml`](.github/workflows/verification.yml)), and fails if `config/frozen.json` changes.

## Deployment

The project is built to run locally on synthetic data; there is no hosted deployment. The pieces for a containerised setup are in the repo:

- `compose.yaml` runs PostgreSQL 17.12 bound to `127.0.0.1`, plus an `isolated` profile for the matcher.
- `Dockerfile` builds the matcher image (`python:3.14.4-slim`, no generator or evaluator code, runs as UID 65534, read-only filesystem in Compose).

To run the isolated matcher: create the `recon_matcher` login, apply [`scripts/matcher-grants.sql`](scripts/matcher-grants.sql), set `RECON_MATCHER_URL` with host `db` and port `5432`, then run `reconcile demo --isolated --retune`. See the [runbook](docs/runbook.md) for backup and recovery. Before any real deployment, put the dashboard behind proper authentication and TLS; it is designed for a single local operator.

## Contributing

Contributions and suggestions are welcome.

1. Fork the repository and create a branch (`git checkout -b feature/my-change`).
2. Install with the locked dependencies and keep changes focused.
3. Run `python -m pytest -q` against a local PostgreSQL with `RECON_REQUIRE_POSTGRES=1`.
4. If matching behaviour changes, rerun `reconcile demo --retune` and explain any metric changes.
5. Open a pull request describing the change and its motivation. CI must pass.

## Roadmap / Future Improvements

- Validate on real, anonymised settlement files; every figure here comes from synthetic data generated alongside the engine.
- Break batch-payout ties with a payout's declared item count, which many providers send in a separate report.
- Support banking calendars and grace periods beyond the current contract (INR, Asia/Kolkata dates, zero grace, no banking calendar).
- Add dashboard screenshots and a short demo recording to this README.

## License

No license has been chosen for this project yet, so all rights are reserved by the author. Open an issue if you'd like to use it.

## Contact / Author

**Simran Kalkeri** — GitHub [@simran-kalkeri](https://github.com/simran-kalkeri) · [LinkedIn](https://www.linkedin.com/in/simran-kalkeri/)
