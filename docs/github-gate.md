# GitHub merge gate

An opt-in check that a pull request comes with a fresh QuizMe receipt: a record that someone took a
branch-scoped quiz on **this exact diff** and scored above a threshold. It is a prompt to understand the
change, not a security control (see [Trust model](#trust-model)).

The skill still never passes or fails anyone. It writes facts (which rubric points were hit, which hints were
used). The gate recomputes the score from those facts and applies the thresholds.

## Flow

1. Author finishes the branch and commits the code.
2. Author runs a branch-scoped `quiz`. At the end the skill offers to write `.quizme/receipts/<branch-slug>.json`.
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
| `skip_paths` | `.quizme/**,*.md` | Comma-separated globs; skip when all changed files match |

The Action uses `pull_request.base.sha`, `pull_request.head.sha` and `pull_request.head.ref` from the event
payload. Receipts are read from the checked-out tree. `dist/` is committed so the Action runs without a build
step; rebuild with `npm run build` after changing `src/`.

## CLI

```sh
node dist/cli.js hash --base origin/main
node dist/cli.js verify --base origin/main --head HEAD --branch my-branch --mode required
```

`hash` prints `base_sha`, `code_sha`, `diff_hash`, `changed_files` as JSON so the skill can stamp a receipt.
`verify` prints the Markdown report (`--json` for raw output) and exits 1 only in `required` mode on a blocking
status.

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
- Consider a CODEOWNERS entry for `.quizme/receipts/` if you want a human to look at receipts.
- Receipts contain the user's git email, the questions, and the changed file list. Check that is acceptable
  before enabling the gate on a public repository.
