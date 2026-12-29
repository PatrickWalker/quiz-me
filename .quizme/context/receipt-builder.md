---
id: receipt-builder
title: Receipt command and what goes in a receipt
kind: decision
files: [src/receipt.ts, src/cli.ts, src/types.ts]
stamped_sha: 6a1315a77ab9648b2f3a1f77663dbffbcd4d8130
stamped_at: 2026-12-29
---
The 'receipt' command takes the session's questions as JSON and stamps user, branch, base/code sha, diff hash and changed files itself, so the agent never hand-writes hashes. buildReceipt is strict: unknown hint names or principle tags throw (a typo would silently change a score) and only whitelisted fields are copied, so a raw 'answer' cannot reach a committed file. Receipt file is named by branch slug; writing replaces the earlier receipt for that branch.
What it cannot do: tell whether the user really answered. Provenance is deliberately not policed (DESIGN.md).
After writing, the CLI runs verifyReceipt against the current diff and reports what the gate would say.
