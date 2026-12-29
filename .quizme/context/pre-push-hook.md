---
id: pre-push-hook
title: Pre-push hook vs CI check
kind: architecture
files: [src/hook.ts, src/cli.ts, .github/workflows/quizme-gate.yml, src/action.ts]
stamped_sha: 6a1315a77ab9648b2f3a1f77663dbffbcd4d8130
stamped_at: 2026-12-29
---
Two enforcement points share runGate. CI (action.ts) runs on pull_request events only, using pr.base.sha / pr.head.sha / pr.head.ref, writes a Step Summary and exits 1 only in required mode on fail/stale/missing. The pre-push hook (cli pre-push) runs locally, always in required mode, against defaultBaseRef (origin/HEAD, else origin/main, else main), skips the default branch and detached HEAD, and is bypassed with QUIZME_SKIP=1 or --no-verify. Hooks are per clone and opt-in (install-hook). A pushed branch with no PR triggers no CI run at all, so only the hook can say anything before a PR exists.
Making CI block needs two things: mode required (QUIZME_MODE var) AND the job as a required status check in a ruleset.
