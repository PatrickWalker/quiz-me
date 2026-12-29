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
  rounds revisit what you missed, you can pick up another day, and you can ask what to brush up on. Early stage:
  see [Status](#status).

Scopes: whole repo, a named area (e.g. "payments"), or the current branch against its base (not for
orientation).

## How it works

1. **Context bank.** On first use it asks how much to map, reads the code, and writes a stamped set of
   concept notes (architecture, flows, failure modes, decisions) to `<repo>/.quizme/context/`. These double
   as documentation. We recommend committing them (see [In your repo](#in-your-repo)).
2. **Questions** come from fixed archetypes ("why this over X?", "what breaks if Y fails?", "what's the blast
   radius?"), each graded against a hidden rubric drawn from the code.
3. **Hint ladder:** nudge, then pointer (a file to read), then reveal. Hints cost points.
4. **Your record** is personal, per person and per repo, in `~/.quizme/<repo-id>/attempts.jsonl`. Mastery is
   computed from it, never stored, and a concept is flagged stale when its files change after your last good
   attempt.

Questions are tagged with system-design principles (failure modes, idempotency, security boundaries, scale
trade-offs, state ownership). The skill only produces scores. It never passes or fails anyone; a consumer such
as the optional [GitHub merge gate](#github-merge-gate) applies a threshold.

## Install

Once installed, ask to "quiz me on this repo" (or "I'm new here, onboard me"). Pick one install method per
tool, so you don't end up with two copies.

### Claude Code (plugin)

```
/plugin marketplace add PatrickWalker/quiz-me
/plugin install quiz-me@quiz-me
```

In the VS Code extension, type `/plugins` and add the marketplace there. Run the skill with `/quiz-me:quiz-me`.
To update, run `/plugin marketplace update quiz-me`, then `claude plugin update quiz-me@quiz-me`.

### Claude Code (manual copy)

Copy `skills/quiz-me/` to `~/.claude/skills/quiz-me/` (or a project's `.claude/skills/`) and run `/quiz-me`.
Copy again to update.

### Cursor (ask it to install the skill)

Ask Cursor to install the skill from `https://github.com/PatrickWalker/quiz-me`, then open a new chat and ask
it to quiz you. This has been tried and works.

### Cursor (local plugin)

This repo is also a Cursor plugin: `.cursor-plugin/plugin.json` plus the skill in `skills/`. It follows
Cursor's [plugin documentation](https://cursor.com/docs/reference/plugins), but **the plugin route has not yet
been tested**.

Copy the plugin into Cursor's local plugin folder. From the root of this repo, on macOS or Linux:

```sh
mkdir -p ~/.cursor/plugins/local/quiz-me
cp -r .cursor-plugin skills assets ~/.cursor/plugins/local/quiz-me/
```

On Windows (PowerShell):

```powershell
$dest = "$HOME\.cursor\plugins\local\quiz-me"
New-Item -ItemType Directory -Force $dest
Copy-Item -Recurse -Force .cursor-plugin, skills, assets $dest
```

Then run **Developer: Reload Window**, check that quiz-me is listed under **Customize**, and type `/quiz-me`
in Agent chat.

- Copy rather than symlink: Cursor skips links that point outside its local plugin folder.
- Copy again after pulling changes.
- Cursor also loads skills from `~/.claude/skills/`. If quiz-me is already there, you may see it twice; remove
  one so you know which version is running.
- On Cursor Enterprise, an admin has to allow local plugin imports first.

## In your repo

QuizMe keeps two kinds of data in two places.

| What | Where | Commit it? |
|---|---|---|
| Context bank: notes about the code | `<repo>/.quizme/context/` | Yes, recommended |
| Your record: questions, answer summaries, scores, your git email | `~/.quizme/<repo-id>/` | No. It is outside the repo |

### Context bank: commit it

Committing the bank means teammates don't pay to map the repo again, everyone is quizzed from the same notes,
newcomers get readable documentation, and corrections are reviewed like any other change.

Before you do:

- **Read it as you would a pull request.** It is written by an agent and can be wrong.
- **Check what it reveals.** It can describe unfixed problems, which matters most in a public repo.
- **Expect it to age.** Each note is stamped with the commit it was written from, and QuizMe offers to refresh
  notes whose files have changed.
- **It contains the material for the answers.** Anyone can read it before being quizzed. That is fine for
  learning, but don't treat scores as proof of anything.

Leave it uncommitted if the repo is public and you don't want that analysis published, or you are only trying
QuizMe out.

### Recommended `.gitignore`

Your results are stored in your home directory, so they are not checked in. As a safeguard, in case anything
else ends up under `.quizme/` in the repo, we suggest ignoring everything there except the context bank:

```gitignore
# QuizMe: share the context bank, nothing else
.quizme/*
!.quizme/context/
```

To keep the context bank local too, use `.quizme/` on its own instead.

If you opt in to the [GitHub merge gate](#github-merge-gate), also allow receipts:

```gitignore
# QuizMe: share the context bank and PR receipts, nothing else
.quizme/*
!.quizme/context/
!.quizme/receipts/
```

## GitHub merge gate

Optional. At the end of a branch-scoped quiz, the skill can write a **receipt** to
`.quizme/receipts/<branch-slug>.json`: the questions, hints used, which rubric points were hit, and a hash of
the branch's diff (never your raw answers). A reusable GitHub Action recomputes the score from the receipt and
reports it on the pull request. If the code changes after the quiz, the receipt goes stale.

```yaml
# .github/workflows/quizme-gate.yml
on: pull_request
jobs:
  gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: PatrickWalker/quiz-me@main
        with: { mode: advisory }   # "required" fails the job; make it a required check to block merges
```

Start in `advisory`. To make a missing receipt fail the check, set the `QUIZME_MODE` variable to `required`
(org or repo level) and require the check in a ruleset. To limit it to big changes, set `min_changed_lines`.
`node dist/cli.js install-hook` adds a pre-push hook as an early reminder. A receipt shows a quiz was taken on this diff, not who answered it, so treat the gate as a
prompt to understand the change, not as proof. This is the high-trust version; a server-side quiz with your own API
key for lower-trust teams is planned (see the roadmap in the gate docs). Keep receipts on the default branch
after merge: they are the team's record of who has been quizzed on what. They include git email and the
changed file list, so keeping them on a public repo is a choice to be aware of. Details, the receipt schema,
receipt lifecycle, an optional assistant nudge, and the trust model are in
[docs/github-gate.md](docs/github-gate.md).
The gate is an experiment, and [DESIGN.md](DESIGN.md) lists its shortcomings honestly.

`node dist/cli.js map` reads those receipts and reports risk by area: principle coverage, how many
custodians an area has, single-custodian areas, stale areas, and areas that changed with no receipt.
It does not rank people. See [docs/map.md](docs/map.md).

Developing the gate: `npm install`, then `npm run check` (typecheck, tests, build). `dist/` is committed because
the Action runs it directly.

## Status

Early and experimental. Run on four repos so far. The design notes in [DESIGN.md](DESIGN.md) record the
decisions, the mastery formula, and what the first run changed.

**Orientation (the induction quiz) is at an especially early stage.** It can be a bit frustrating to go through.
If you try it, [feedback is very welcome](https://github.com/PatrickWalker/quiz-me/issues): what annoyed you,
what confused you, and what helped.

## License

[MIT](LICENSE)
