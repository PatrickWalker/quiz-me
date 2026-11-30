<p align="center"><img src="assets/logo.png" width="120" alt="quiz-me logo"></p>

# QuizMe

A skill for AI coding agents that quizzes you on a codebase or branch. Not on trivia (parameter order,
line numbers), but on themes: architecture, scope, trade-offs and failure modes. If you can't explain the
code, whether you wrote it, an agent co-wrote it, or you just joined the team, QuizMe helps you find out.

It acts as a sherpa, not an examiner: when you struggle it nudges and points you at code to read before it
reveals anything, and it keeps a record of what you know so it can ask about your weakest areas next.

## Modes

- **Explore**: one question at a time, on an area you choose (or the weakest one). Stop whenever.
- **Quiz**: 5-8 scored questions across the repo, area or branch, ending with a summary and a reading list.
- **Orientation**: for newcomers. System-level questions (purpose, inputs, outputs, schedules, dependencies)
  in rounds of about 6: the map, then the paths through it, then what happens when things go wrong. Later
  rounds revisit what you missed, you can pick up another day, and you can ask what to brush up on.

Scopes: whole repo, a named area (e.g. "payments"), or the current branch against its base (not for
orientation).

## How it works

1. **Context bank.** On first use it asks how much to map, reads the code, and writes a stamped set of
   concept notes (architecture, flows, failure modes, decisions) to `<repo>/.quizme/context/`. These double
   as documentation. Commit them or not. Review before publishing a public repo, since they can describe
   unfixed problems.
2. **Questions** come from fixed archetypes ("why this over X?", "what breaks if Y fails?", "what's the blast
   radius?"), each graded against a hidden rubric drawn from the code.
3. **Hint ladder:** nudge, then pointer (a file to read), then reveal. Hints cost points.
4. **Your record** is personal, per person and per repo, in `~/.quizme/<repo-id>/attempts.jsonl`. Mastery is
   computed from it, never stored, and a concept is flagged stale when its files change after your last good
   attempt.

The skill only produces scores. It never passes or fails anyone; a consumer such as a CI check could apply a
threshold later.

## Install

Claude Code: copy `skills/quiz-me/` to `~/.claude/skills/quiz-me/` (or a project's `.claude/skills/`), then ask
to "quiz me on this repo" (or "I'm new here, onboard me") or run `/quiz-me`.

Cursor: not verified yet. The skill is a plain `SKILL.md` and plain files, so it should port, possibly via a
`.cursor/rules` wrapper. Contributions welcome.

## Status

Early and experimental. Tried once on a real repo (6 questions); the design notes in [DESIGN.md](DESIGN.md)
record the decisions, the mastery formula, and what that first run changed.

## License

[MIT](LICENSE)
