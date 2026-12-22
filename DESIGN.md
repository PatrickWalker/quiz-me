# QuizMe — design notes

A skill (Claude Code + Cursor) that quizzes you on a repo or branch at the level of
*themes, scope and trade-offs*, never trivia. Purpose: learning, and a way to find out
whether you can actually explain code you (or an agent) wrote or joined.

## Decisions

| Topic | Decision |
|---|---|
| Purpose | Learning tool. The optional GitHub merge gate (see "Merge gate" below) is an add-on, not the product. |
| Who | Anyone who invokes it, on any repo (new joiner, author, reviewer). |
| Pass/fail | The skill never fails anyone. It emits scores. A consumer (e.g. GitHub check) applies a threshold. |
| Modes | **Explore**: 1 question at a time, optional user-chosen area, open-ended. **Quiz**: 5–8 questions, scored session. **Orientation**: system-level rounds for newcomers. |
| Scopes | Repo / area (e.g. "payments") / branch diff. Same engine, different source of material. |
| Hints | Ladder: nudge -> pointer -> reveal. Hints cost points. Never explain before the user has tried. |
| Context bank | Stamped, cached concept map. Doubles as human-readable docs. User chooses how much to map. |
| Personal data | Per person, per repo. Append-only attempts; mastery is computed, never stored. |
| Answer provenance | Anyone can have an agent answer for them. That is still a signal; we do not police it. |

## Orientation mode

For someone who does not yet know what the system is, so "why is it built this way?" comes too early.

| Topic | Decision |
|---|---|
| Altitude | Purpose, inputs, outputs, triggers, main parts, dependencies, data. |
| Start | Offer a short overview or go straight in; straight in is the default. |
| Rounds | Three levels (map, paths, what if), with missed points mixed back in from round 2. |
| Resuming | Attempts carry an induction id and round number, so a later session continues from the log. |
| Scoring | Separate from explore/quiz mastery: knowing what a system does is not knowing why. |
| Scopes | Repo or area. No branch scope. |
| Trivia | Facts that shape the mental model are allowed; exact values are not. |
| Gaps | What the repo cannot show is listed for the user to ask their team, never guessed or scored. |

Attempts store the text of missed rubric points, because true/false flags alone cannot tell a later session
what to revisit. Early stage: going through it can be frustrating, and feedback is wanted.

## Storage

Two locations, deliberately separate:

1. **Context bank** (shared, committable): `<repo>/.quizme/context/`
   - `index.md` — areas, what was mapped, stamp SHA/date, what was *not* mapped.
   - `<concept-id>.md` — one concept per file: summary, key decisions and trade-offs,
     failure modes, and the files it covers. Frontmatter holds `id`, `kind`
     (overview | architecture | flow | failure-mode | decision), `files`, `stamped_sha`, `stamped_at`.
   - Useful as documentation on its own, so committing it is encouraged but optional.
2. **Personal record** (private): `~/.quizme/<repo-id>/attempts.jsonl`
   - `repo-id` = root commit hash (survives clone/rename). Identity from `git config user.email`.
   - One JSON object per line: `ts, sha, concept, mode, question, answer, score(0..1), hints[], rubric_hit[]`.
     Orientation adds `induction, scope, round, round_size, missed[], revisits[]`.

## Mastery (computed from attempts)

- Attempt score = rubric points hit / rubric points, minus hint costs:
  nudge -0.10, pointer -0.25, reveal => score 0. Floor 0.
- Concept mastery = weighted mean of last 5 attempts, newest weight 1.0, then x0.8 each step older.
- **Stale** if any file listed in the concept changed since the SHA of your last attempt scoring >= 0.7
  (`git diff --name-only <sha>..HEAD` intersected with the concept's files).
- Next-concept picker (quiz mode, or explore with no area): lowest mastery first, stale and never-attempted
  concepts treated as 0.

## Why no code yet

First version is a `SKILL.md` plus plain files, so it works identically in Claude Code and Cursor.
Risk: the agent computes mastery inconsistently. Mitigation: the formula above is exact and in the skill.
A small CLI becomes worth it when a deterministic consumer (GitHub Action) needs to compute scores.

## Learned from the first real run

Ran a 6-question quiz on a small real repo (about 120 files) and changed the skill as a result:

- **Plain wording beats clever wording.** Loaded terms ("dangerous", "what data does it collect") confused the
  user. Questions now pose a concrete scenario and define ambiguous terms.
- **Verify before grading.** Reading code while writing a rubric exposed that the context bank and a code comment
  were wrong about login behavior. The skill now re-reads code when grading, trusts code over comments,
  and records which files were actually read.
- **Quizzing finds real bugs.** Building the map and grading answers surfaced genuine problems in the target
  repo. They go in a separate "found along the way" list, marked read-not-run, and the skill never edits
  project source.
- **"How far off am I?" is feedback, not a hint**, so it does not cost points.
- **Publishing caution:** a committed context bank is documentation, but it can also describe unfixed
  problems. Review it before pushing a public repo.

## Merge gate

Added as an opt-in layer; the skill itself still never passes or fails anyone. Full detail in
[docs/github-gate.md](docs/github-gate.md).

| Topic | Decision |
|---|---|
| Trust level | **Low stakes, high trust** for now: the quiz runs locally in the author's own AI tool and CI only verifies a committed receipt. A receipt shows a quiz was taken on this diff, not who answered. |
| Evidence | Receipt at `.quizme/receipts/<branch-slug>.json`: hints and rubric hits per question, principle tags, diff hash. No raw answers, no stored score; CI recomputes the score with the formula above. |
| Staleness | `diff_hash` of the diff with `.quizme/` excluded, so committing a receipt never invalidates it. Any other change makes it stale. |
| Principles | Questions carry 1-2 of five tags (failure-modes, idempotency, security-boundaries, scale-tradeoffs, state-ownership) so a receipt shows which kinds of understanding were weak. |
| Enforcement | Advisory by default. `mode: required` plus a required status check blocks merges; the mode can be set per repo or org through an Actions variable. A size threshold limits it to big changes. A pre-push hook gives an early local warning. |
| Next release | **Lower-trust teams:** server-side quiz in PR comments, bring-your-own API key, independent grading, hidden rubric, optional signed receipts. Sketched in the roadmap section of the gate docs. |

## Open questions

- Cursor packaging: shipped as a plugin (`.cursor-plugin/plugin.json` + `skills/`, no rules wrapper) from
  Cursor's docs. The skill works in Cursor when installed from the public repo; the plugin route is untested.
- Should an attempt record whether the answer was typed vs pasted? (Unreliable for the agent to detect.)
- Question archetypes list needs tuning against real repos.
- Trust tiers: how far to take the server-side quiz (comments only, or a GitHub App with buttons), and whether
  receipts should be signed.
