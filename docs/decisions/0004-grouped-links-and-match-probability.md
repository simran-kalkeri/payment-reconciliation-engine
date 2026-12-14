# 0004: Link groups, UTR evidence and a calibrated match probability

**Status** Implemented and evaluated on the standard and stress held-out seeds.

A link may now cover several rows on one side. A split payment links one ledger entry to several settlements, and a batch payout links several ledger entries to one settlement. Migration 0003 makes the `matches` key `(result, ledger, settlement)`. Reports check that each settlement belongs to exactly one link group, and only a batch group may hold several ledger entries. A group is accepted only when exactly one set of rows adds up to the expected amount. When several sets fit, all of them go to review, because any one choice would be a guess.

The bank's UTR is the strongest evidence and runs first. A pair with two different UTRs is never linked by any later pass.

The fuzzy pass can use a logistic model in place of the score floor and margin. The model keeps the reciprocal requirement: the settlement must give this entry its highest probability, with no tie. It is fitted and calibrated only on development seeds, and its threshold is the lowest one that kept 100% development precision. Floating-point training can differ across platforms in the last digits, so the trained model is committed and reviewed rather than retrained in CI. The score/margin rules stay in `config/frozen.json` as the CI-checked baseline.

Considered and rejected: global assignment (for example, Hungarian matching on probabilities). It would remove ties by choosing an answer, which is the opposite of what a review queue is for.
