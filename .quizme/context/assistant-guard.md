---
id: assistant-guard
title: Guarding against assistants taking the quiz
kind: failure-mode
files: [skills/quiz-me/SKILL.md, src/summary.ts, docs/github-gate.md]
stamped_sha: 6a1315a77ab9648b2f3a1f77663dbffbcd4d8130
stamped_at: 2026-12-29
---
Failure mode: a CI failure message is read by an agent, which then 'fixes' the check by taking the quiz and writing a receipt itself. Mitigations are instructions only, repeated in three places an agent might read: SKILL.md (never answer for the user, never start a quiz unprompted, each graded answer from a separate user message, declined = skipped with reveal), the failing-check summary, and the receipt command output. Not enforcement; the documented fix for lower-trust teams is the server-side quiz on the roadmap.
