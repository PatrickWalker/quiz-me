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
| Retention | Keep merged receipts on the default branch. They are the team's record of who has been quizzed on what; `quizme-gate map` reads them. They carry git email and the changed-file list, which matters on a public repo. |
| Staleness | `diff_hash` of the diff with `.quizme/` excluded, so committing a receipt never invalidates it. Any other change makes it stale. |
| Principles | Questions carry 1-2 of five tags (failure-modes, idempotency, security-boundaries, scale-tradeoffs, state-ownership) so a receipt shows which kinds of understanding were weak. |
| Enforcement | Advisory by default. `mode: required` plus a required status check blocks merges; the mode can be set per repo or org through an Actions variable. A size threshold limits it to big changes. A pre-push hook gives an early local warning. |
| Next release | **Lower-trust teams:** server-side quiz in PR comments, bring-your-own API key, independent grading, hidden rubric, optional signed receipts. Sketched in the roadmap section of the gate docs. |

## Merge gate: known shortcomings

The gate is a thought exercise, not a claim that quizzing authors is the right way to control what merges. It is
shipped opt-in, advisory by default, and these are its weaknesses as it stands. Being plain about them is the point.

**It does not measure what it appears to measure**
- It proves a receipt exists for this diff, not that a person understands the change. Anyone can write the JSON by hand,
  or let their agent take the quiz. We chose not to police provenance, which means the gate cannot tell understanding
  from compliance.
- The grader, the rubric and the question set all come from the author's own assistant, often the same one that wrote
  the code. It can ask easy questions and mark itself right. Graders differ by model and skill version, so the bar is
  not the same across authors.
- A quiz can reward fluent explanation over sound judgment. Someone who talks well about code can still ship a bad
  change, and someone who understands it deeply can answer a question badly.
- Scores are only as good as the rubric points. A weak question that everyone passes looks identical to a strong one.
- `quizme-gate map` counts a receipt's questions toward every area its `changed_files` touch, so one quiz on a
  branch that spans several areas gives all of them the same principle scores. That can overstate understanding
  of areas the quiz barely covered. Weighting by changed lines, or tagging questions with areas, is not built.

**It can do harm even when it works**
- Incentives: once passing is required, people optimise for passing. Expect pasted answers, agents answering for the
  author, and a rubber-stamp culture that is worse than having no gate because it looks like assurance.
- Friction falls unevenly. Receipts go stale on every rebase, amend or one-line review fix, so the people who iterate
  most are re-quizzed most. Contributors without a supported AI tool, bots, web-UI edits and fork PRs cannot produce
  receipts at all and need an escape hatch.
- It adds a step to every large PR and a commit that is noise to reviewers.
- It can feel like surveillance or a test of the author, which cuts against the "sherpa, not examiner" stance of the skill.
  A required gate turns a learning tool into an exam.

**Mechanics and exposure**
- Hooks are per clone and skippable. A GitHub Actions gate can be edited or bypassed by anyone with write access unless
  org-level rules protect it.
- Receipts are committed: they carry the author's email, the questions (which can hint at weak spots in the code) and the
  changed-file list. That matters on public repos. They omit answers, so a reviewer cannot see what was actually said.
- The hash covers committed, non-`.quizme` content only. A quiz taken before the final commit is stale, and a squash or
  rebase onto a moved base can invalidate it for reasons the author did not cause.
- Agent-written receipts depend on the agent following the skill. The `receipt` command validates shape but cannot tell
  whether the answers were real.

**Gaps found while dogfooding the gate on itself**
- The workflow runs the Action from the PR's own checkout (`uses: ./`), so a contributor with write access can edit the
  grader along with the change. A check that `dist/` matches `src/` does not help: they can change both. Pin the Action to
  a trusted ref, or use an org-level required workflow, if that matters.
- Receipt files are named by a lossy branch slug, so `feature/login` and `feature-login` share a file. It fails safe
  (the diff hash differs, so the result is stale), but receipts can overwrite each other.
- A technical error (such as a shallow checkout with no base commit) is not a quiz result. It is reported as "could
  not run" with a Step Summary, a warning in advisory mode and a failure in required mode.
- Exempting bots or dependency bumps is configuration only (`skip_paths` plus `min_changed_lines`); there is no per-actor rule.

**What would change our mind**
- If advisory-mode summaries are ignored, the gate is not worth enforcing.
- If authors learn something, the learning tool is working, whether or not the gate is on. That is the part worth keeping.
- If a team needs a real control, it needs the server-side design (independent grader, hidden rubric, visible
  conversation), and even that cannot prove a human typed the answers. For genuine assurance, code review and tests do
  that job better.

## Open questions

- Cursor packaging: shipped as a plugin (`.cursor-plugin/plugin.json` + `skills/`, no rules wrapper) from
  Cursor's docs. The skill works in Cursor when installed from the public repo; the plugin route is untested.
- Should an attempt record whether the answer was typed vs pasted? (Unreliable for the agent to detect.)
- Question archetypes list needs tuning against real repos.
- Trust tiers: how far to take the server-side quiz (comments only, or a GitHub App with buttons), and whether
  receipts should be signed.
