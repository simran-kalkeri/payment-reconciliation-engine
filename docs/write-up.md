# Reconciliation demo results

Development seed 4242 compared three fuzzy configurations. Each used exact and diagnostic matching first, with candidates limited by merchant, account, currency, and forward date window. Fuzzy candidates also had to agree in reconstructed gross. The engine compared normalized references and required a reciprocal top candidate with a minimum lead on both sides. Score/margin pairs of 80/6, 88/8, and 94/10 missed 12, 22, and 167 development links respectively, with zero false links in all three runs. The demo froze 80/6 before scoring seed 90125.

| Exception category | TP | FP | FN | Support | Precision | Recall |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Missing settlement | 140 | 0 | 12 | 152 | 100% | 92.11% |
| Duplicate settlement | 140 | 0 | 0 | 140 | 100% | 100% |
| Amount mismatch | 153 | 0 | 0 | 153 | 100% | 100% |
| Late settlement | 164 | 0 | 0 | 164 | 100% | 100% |
| Reference mismatch | 151 | 0 | 12 | 163 | 100% | 92.64% |

Across three business dates, the held-out run produced 12,248 correct links out of 12,260 available true links. Exact, diagnostic and fuzzy passes each produced zero false links. The matcher held all 24 deliberately ambiguous ledger entries for review. In each of the 12 two-ledger groups, one entry had a true settlement with a mistyped reference and the other had none. The same settlement scored equally for both. Abstention therefore missed one true link and withheld both the reference mismatch and missing classifications for that group. Eight invalid input rows were excluded from business scoring. [Metrics and case evidence](../artifacts/evidence/README.md)

Raw-file content hashes and source-scoped row identities distinguish redelivery from actual duplicate settlements. PostgreSQL holds each worker claim through canonical insertion and staging completion, so a crash rolls both back. An acknowledgement lost after commit leaves a completed row that another worker skips. The demo redelivered all four evaluation files and reprocessed 24,844 staged rows. Both business hashes and all durable counts matched. A reviewer resolution recorded in an early snapshot survived when a later settlement cleared the anomaly. A separate dump and restore verified the raw hashes, business snapshots and review counts. [Recovery and rerun evidence](../artifacts/evidence/README.md)

## Stress benchmark and the match-probability model

The standard benchmark leaves out several things real bank files do, so a second generator (`stress.py`, seeds 31337 for development and 271828 for evaluation) adds them:
- batch payouts, sometimes missing one of the day's payments;
- split payments;
- fees the bank deducted without declaring;
- references the bank rewrote: rail prefixes, truncation to 12 characters, swapped characters, or a bank reference with only the UTR in common;
- merchants with sequential invoice numbers, so every rewritten reference has close, wrong neighbours;
- combined errors and reversals.

It also repeats the 12 deliberate ties, and adds 12 more where the true payment carries a UTR.

The logistic model was fitted on 497 candidate pairs (452 true) from the two development seeds and calibrated to the lowest threshold that kept 100% link precision on development data (0.5). Raising the threshold to 0.9 would hold 108 development entries for review instead of 93; at 0.995 it would hold 319. The full curve is in `config/model-card.json`. Most of its weight sits on the pair's lead over the next candidate for the same settlement, then on truncation and similarity. In other words, it learned the reciprocal-preference rule and stopped requiring equal amounts.

| Held-out seed 271828 | Score/margin rules | Match probability |
| --- | ---: | ---: |
| Correct links of 9,062 | 8,859 | 9,019 |
| False links | 0 | 0 |
| Held for review | 162 | 62 |
| Reference mismatch recall | 61.26% | 97.30% |
| Amount mismatch recall | 75.00% | 100% |
| Missing settlement precision | 70.44% | 100% |

The rules miss the truncated references (scored 75 against a floor of 80) and the references with both a typo and an amount change, which they then report as missing. The model's 43 misses are all review holds:
- 12 ties with no UTR;
- 31 batch entries where two equal amounts let two subsets fit the payout.

The UTR resolved all 12 ties that carried one, which answers the question this write-up previously left open. On the standard benchmark, both configurations give the same 12,248 of 12,260 links.

Both generators are synthetic and were written alongside the engine, so these results show how it handles known failure modes, not how accurate it is on real files. The next step is anonymised real settlement files.
