---
id: verify-order
title: Receipt verification order and scoring
kind: flow
files: [src/verify.ts, src/score.ts, src/gate.ts]
stamped_sha: 6a1315a77ab9648b2f3a1f77663dbffbcd4d8130
stamped_at: 2026-12-29
---
verifyReceipt checks in a fixed order: skipped (no changed files, all match skip_paths, or under min_changed_lines) -> missing/invalid -> stale (diff_hash mismatch) -> fail (too few questions / below score) -> pass.
Score is never read from the receipt: it is recomputed from rubric_hit and hints (hits/total, -0.10 nudge, -0.25 pointer, reveal = 0, floor 0, empty rubric = 0). Overall = mean of question scores; per-principle = mean over questions carrying that tag.
Why recompute: the receipt is author-controlled JSON, so only facts are stored and the checker applies the threshold. Staleness is checked before score so a stale receipt never "passes" on old code, but the score is still reported.
Trade-off: an invalid receipt is reported as "missing" so it blocks in required mode. Unknown principle tags never affect pass/fail.
