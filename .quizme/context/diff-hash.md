---
id: diff-hash
title: Diff hash and staleness
kind: decision
files: [src/diff.ts, src/gate.ts, action.yml, .github/workflows/quizme-gate.yml]
stamped_sha: 6a1315a77ab9648b2f3a1f77663dbffbcd4d8130
stamped_at: 2026-12-29
---
diff_hash = sha256 of a pinned 'git diff --binary' between the MERGE BASE and head, excluding the .quizme tree. Flags pin output so laptop and CI agree (--full-index because abbreviated ids depend on repo size; no renames, no colour, fixed prefixes).
Excluding .quizme means committing the receipt does not invalidate itself (otherwise the receipt would need to contain the hash of a commit that contains the receipt). Merge-base (not base tip) keeps the hash stable when main moves on; rebasing onto changed code makes it stale by design. If history is too shallow, resolveMergeBase falls back to the base sha, hence fetch-depth: 0 in the workflow.
Only committed content is hashed; uncommitted work is silently outside it (CLI only warns).
Docs-only changes still change the hash (only .quizme is excluded) though skip_paths (*.md) can skip the gate entirely.
