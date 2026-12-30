# GitHub merge gate

An opt-in check that a pull request comes with a fresh QuizMe receipt: a record that someone took a
branch-scoped quiz on **this exact diff** and scored above a threshold. It is a prompt to understand the
change, not a security control (see [Trust model](#trust-model)).

The skill still never passes or fails anyone. It writes facts (which rubric points were hit, which hints were
used). The gate recomputes the score from those facts and applies the thresholds.

## Flow

This is the **high-trust, local** design: the quiz runs in the author's own AI coding tool, and CI only verifies
the evidence. For lower-trust teams see [Roadmap](#roadmap-lower-trust-teams-server-side-quiz).

1. Author finishes the branch and commits the code.
2. Author runs a branch-scoped `quiz`. At the end the skill offers to write `.quizme/receipts/<branch-slug>.json`
   (it runs `quizme-gate receipt`, which stamps the hashes and validates the questions).
3. Author commits the receipt and pushes. Committing it does not change the diff hash.
4. On `pull_request`, the Action recomputes the diff hash from the PR's base and head commits, finds the receipt,
   recomputes the score, and writes a table to the job's Step Summary.
5. In `required` mode the job fails on `fail`, `stale` or `missing`. Make that job a required status check in
   branch protection to block merging.

If the author pushes more code afterwards, the receipt is `stale` until the quiz is re-run.

## Receipt schema (v1)

```json
{
  "schema_version": 1,
  "created_at": "2026-12-22T10:00:00Z",
  "user": "dev@example.com",
  "branch": "feature/retries",
  "base_ref": "origin/main",
  "base_sha": "<merge-base sha>",
  "code_sha": "<HEAD sha when the quiz ended>",
  "diff_hash": "<sha256 hex>",
  "changed_files": ["src/billing/retry.ts"],
  "questions": [
    {
      "id": "payment-retries",
      "principles": ["failure-modes", "idempotency"],
      "question": "A retry fires after the first call succeeded but timed out. What happens?",
      "hints": ["nudge"],
      "rubric_hit": [true, true, false]
    }
  ]
}
```

- No `score` field, and no raw `answer` text. The score is derived, and answers stay in the author's private
  `~/.quizme/<repo-id>/attempts.jsonl`.
- `principles` are 1-2 of `failure-modes`, `idempotency`, `security-boundaries`, `scale-tradeoffs`,
  `state-ownership`. Unknown tags are tolerated and shown in the breakdown; they never affect pass/fail.
- File name is the branch slug (characters outside `A-Za-z0-9._-` become `-`). If several receipts match the
  branch, the newest `created_at` is used.

### Scoring

Per question, from `DESIGN.md`: `hits / total`, minus `0.10` per `nudge` and `0.25` per `pointer`; a `reveal`
gives `0`; floor `0`. A question with an empty rubric scores `0`. The overall score is the mean of question
scores; each principle's score is the mean over the questions tagged with it.

### Verification order

| Status | When |
|---|---|
| `skipped` | No changed files, or every changed file matches `skip_paths` (default `.quizme/**,*.md`). No receipt needed. |
| `missing` | No receipt for the branch, or it fails schema checks (reported as `invalid_receipt`). |
| `stale` | `diff_hash` differs from the diff as it is now. |
| `fail` | Fresh, but `below_score` and/or `too_few_questions`. |
| `pass` | Fresh, at least `min_questions` questions, mean score at least `min_score`. |

## Staleness hash

```
diff_hash = sha256( git diff --binary --no-ext-diff --no-color --no-renames --full-index \
                    --src-prefix=a/ --dst-prefix=b/ <base_sha> <head_sha> -- . ':!.quizme' )
```

- `:!.quizme` excludes the whole `.quizme/` tree, so adding or amending a receipt (or the context bank) never
  invalidates the hash. Any other change, including to docs, does.
- The extra flags only pin the output, so a laptop and a CI runner produce the same bytes (`--full-index` matters:
  default abbreviated object ids depend on repository size).
- `base_sha` is the merge base of the base branch and the head. This keeps the hash stable when the base branch
  moves on. Rebasing onto new base changes in the diff will make a receipt stale, which is intended.
- The CI job needs full history (`fetch-depth: 0`) to find the merge base.
- Only committed content is hashed. Commit before you quiz.
- Run `git fetch` before the quiz. The `receipt` command asks the remote where the base branch is and warns if your
  local `origin/main` is behind. A stale base can give a different merge base, and so a different hash from CI's.

## Receipt lifecycle

Committed receipts in `.quizme/receipts/` land on the default branch when a PR merges. Keep them. They are
the team's record of who has been quizzed on what. The gate only reads the active PR branch's receipt (the
matching slug, or a file whose `branch` field matches); the merged files stay as history.
[`quizme-gate map`](map.md) reads them to show, per area of the codebase and per system-design principle,
how many custodians an area has, which areas have a single custodian, and which have gone stale.

Receipts contain the user's git email and the changed file list (see [Trust model](#trust-model)). Keeping
them on a public repository is a choice to be aware of.

A one-line review fix, an amend, or a rebase that changes the diff marks the receipt `stale`. That is by
design: the receipt is for this exact diff. In `advisory` mode a stale receipt is a visible signal to the
reviewer, and the job still exits 0. In `required` mode the practical flow is to quiz once the change has
settled, or to re-quiz before the final merge. Re-quizzing after every comment works, and it is the friction
the design notes already name.

## Using the Action

```yaml
on: pull_request
permissions:
  contents: read
jobs:
  gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: PatrickWalker/quiz-me@main
        with:
          mode: advisory        # report only; use "required" to fail the job
          min_score: '0.70'
          min_questions: '3'
```

| Input | Default | Meaning |
|---|---|---|
| `min_score` | `0.70` | Minimum mean score, 0 to 1 |
| `min_questions` | `3` | Minimum questions in the receipt |
| `mode` | `advisory` | `advisory` always exits 0; `required` exits 1 on fail, stale or missing |
| `receipt_dir` | `.quizme/receipts` | Where receipts live |
| `min_changed_lines` | `0` | Only require a quiz when files outside `skip_paths` changed by at least this many lines (added + deleted). `0` means always |
| `skip_paths` | `.quizme/**,*.md` | Comma-separated globs; skip when all changed files match |

The Action uses `pull_request.base.sha`, `pull_request.head.sha` and `pull_request.head.ref` from the event
payload. Receipts are read from the checked-out tree. `dist/` is committed so the Action runs without a build
step; rebuild with `npm run build` after changing `src/`.

### Making it block (repo or org level)

A missing receipt is only a warning in `advisory` mode. To make it fail the check:

1. Set `mode: required`. To flip it without editing workflows, read it from a variable:
   `mode: ${{ vars.QUIZME_MODE || 'advisory' }}` (as this repo's workflow does). Define `QUIZME_MODE=required` as an
   **organization** variable to cover every repo, or as a **repository** variable to override the org value for one repo.
   `QUIZME_MIN_CHANGED_LINES` works the same way for the size threshold.
2. Make the job a **required status check**: repo Settings > Rules > Rulesets (or branch protection) > "Require status
   checks to pass" > add the `gate` job. At org level, an organization ruleset can require it across many repos
   (and, on plans that have them, a required workflow).

Without step 2 a failing check is red but still mergeable.

### Dependency-bump and bot PRs

A bot PR that touches `package.json` and a lockfile has no author to quiz, so in `required` mode the gate reports
`missing`. `skip_paths` alone is not enough: the gate is skipped only when **every** changed file matches, so a
2-line `package.json` change still demands a receipt. Combine the two settings:

```yaml
with:
  mode: required
  skip_paths: '.quizme/**,*.md,package-lock.json'   # lockfile no longer counts toward size
  min_changed_lines: '20'                           # a small package.json change is skipped
```

Both settings only affect the skip decision and the size count. The diff hash still covers every file except
`.quizme/`, so a skipped path can still make a receipt stale. Exempting a particular actor (such as a bot) is not built.

## CLI

```sh
node dist/cli.js hash --base origin/main
node dist/cli.js verify --base origin/main --head HEAD --branch my-branch --mode required
```

`receipt --base <ref> --questions <file|->` takes the session's questions as JSON, stamps the code fields, rejects
unknown hint or principle names, drops any other field (such as a raw `answer`) and writes
`.quizme/receipts/<branch-slug>.json`. This is what the skill runs, so agents never hand-write the JSON.

`hash` prints `base_sha`, `code_sha`, `diff_hash`, `changed_files` as JSON.
`verify` prints the Markdown report (`--json` for raw output) and exits 1 only in `required` mode on a blocking
status.
`map [<repo-path> ...]` reads committed receipts and prints risk by area (Markdown by default, `--json` or
`--html <file>` optionally). Details in [docs/map.md](map.md).

### Pre-push hook

`node dist/cli.js install-hook` writes a `pre-push` hook (it respects `core.hooksPath`) that runs `pre-push`: the same
check as CI, in required mode, with no LLM. A push of a branch with a missing, stale or failing receipt is refused with
the steps to fix it. It skips the default branch and detached HEADs. Bypass once with `QUIZME_SKIP=1 git push` or
`--no-verify`. Thresholds can be set with `QUIZME_MIN_SCORE`, `QUIZME_MIN_QUESTIONS` and `QUIZME_MIN_LINES`.

Limits: the hook is per clone, skippable, and absent from GUI clients, web-UI edits and bots. It is a reminder at the
moment it is cheapest to act. CI is the gate.

## Optional assistant nudge

The skill waits to be asked. If you want a reminder at the moment a branch is about to be pushed or opened as a
PR, add two lines to the repo's assistant instructions (`CLAUDE.md`, or a Cursor rule under `.cursor/rules`):

```
Before pushing or opening a PR on a meaningful change, offer a branch-scoped /quiz-me.
Wait for the user to say yes; never start the quiz yourself.
```

This belongs in repo instructions so each repo can opt in, and so the reminder stays out of unrelated work
mid-flow. `SKILL.md` keeps the rule never to start a quiz on its own; the snippet only asks the assistant to
offer, and to wait.

## Trust model

Be clear about what this does and does not show.

- **It shows** that a receipt exists for this exact diff, internally consistent, with a score at or above the
  threshold when recomputed from its rubric hits and hints.
- **It does not show** who answered. Receipts are plain JSON in the author's branch: anyone can write one by hand,
  and an agent can answer its own quiz. Design decision from `DESIGN.md`: we do not police provenance.
- **It does not show** the questions were good. A lenient or buggy grader yields easy receipts.
- Consequently the gate is a speed bump and a conversation starter. Start in `advisory`, read the summaries,
  and only then consider `required`. Do not use it as a security or compliance control.
- Reviewers can read the committed receipt: the questions, which hints were needed, and which principles were
  weak. That is more useful than the number.
- **Local problems in short:** the author controls the grader, rubric and file; hooks can be skipped; receipts go stale on
  every rebase or amend; contributors without a supported AI tool (and bots) cannot produce one; different models grade
  differently.
- **Overhelpful assistants.** The skill tells the agent never to answer for the user, never to start a quiz on its own
  (for example to satisfy a failing check), and to record a declined question as skipped. The failing-check summary and
  the `receipt` command repeat this, since an agent often reads CI output. These are instructions, not enforcement: a
  determined or careless agent can still ignore them. That is the main reason lower-trust teams need the server-side quiz.
- Consider a CODEOWNERS entry for `.quizme/receipts/` if you want a human to look at receipts.
- Receipts contain the user's git email, the questions, and the changed file list. Check that is acceptable
  before enabling the gate on a public repository.

## Roadmap: lower-trust teams (server-side quiz)

Not built yet. The current design is deliberately **low stakes, high trust**: it assumes authors act in good faith and
want the prompt. Teams that cannot assume that need the questions, rubric and grading to move out of the author's reach.

**Shape**
- The quiz runs in CI or a small hosted service, not in the author's tool. A `pull_request` job decides whether the change
  is big enough, sets a required `quizme` commit status to pending, and posts the first question as a PR comment.
- The author answers by replying to the comment. An `issue_comment` workflow checks the commenter is the PR author, grades
  the answer, replies with feedback or a hint (nudge, pointer, reveal), asks the next question, and finally sets the status
  to success or failure using the same scoring code as today (`computeQuestionScore`, `verifyReceipt`).
- A new push gives a new head commit, so the status is pending again. A passed quiz can carry forward when the diff hash
  is unchanged.

**Bring your own key.** Writing and grading questions needs an LLM, so the team supplies the key, for example an
`ANTHROPIC_API_KEY` repo or org secret (or their own provider behind the same interface). We never hold keys or run
anything on the team's behalf. Cost is roughly a few cents per quizzed PR, and a size threshold keeps it to big changes.

**What it buys**
- Independent grader and hidden rubric: the author's own agent cannot write easy questions or mark itself right.
- The conversation is visible on the PR, including the answers (receipts omit them).
- Works for authors with no supported AI tool, and for fork PRs, since `issue_comment` runs in the base repo.

**Design constraints**
- The rubric must not be readable by the author: encrypt state with a secret, or regrade each answer against the diff.
- `issue_comment` has secrets. It must read the diff through the API and never check out or run PR code.
- GitHub has no text-input button on a PR; replies are comments. Check-run buttons ("Start quiz", "Hint") need a GitHub
  App and are optional.
- Without an app, a repo writer can still edit the workflow or set the status by hand. Org rulesets and required
  workflows close most of that; a hosted GitHub App closes the rest.
- It still proves the reply came from the author's account, not that a human typed it.

**Also deferred: signed receipts.** Sign the receipt with the author's git signing key and have CI check it against keys
registered for the PR author. This stops one person forging a receipt in another's name, not the key holder's own agent,
and needs somewhere to keep allowed keys, so it belongs with this release.

Both paths would write the same `quizme` status, so a team can run local receipts for most repos and the server-side quiz
where trust is lower.
