---
id: hardening
title: Gate hardening (dist check, advisory errors, stale base warning)
kind: decision
files: [.github/workflows/check.yml, src/action.ts, src/diff.ts, src/cli.ts, docs/github-gate.md]
stamped_sha: 5567b4a9dc335fb498aca26d582eafff37edb885
stamped_at: 2026-12-29
---
check.yml rebuilds dist/ in CI and fails on a diff, because the Action runs committed dist/ and nothing verified it matched src/. action.ts wraps runGate: an error computing the diff (e.g. shallow checkout, base commit absent) is a ::warning:: and exit 0 in advisory mode, but still a failed job in required mode (fail closed). staleBaseWarning (diff.ts) runs git ls-remote for a remote-tracking base such as origin/main and warns from the receipt command when the local ref differs; it returns null when offline or the ref is not remote-tracking, so it never blocks. pre-push deliberately does no network call. Docs: skip_paths and min_changed_lines only affect the skip decision and size count, not the hash.
Not read closely: dist/ (generated).
