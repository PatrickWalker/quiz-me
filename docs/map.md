# Understanding map

`quizme-gate map` reads committed receipts and draws a picture of **risk by area**: where there is
evidence someone was quizzed, how deep that evidence goes (by system-design principle), how wide
(how many distinct custodians), and where code is changing with no receipt at all.

It is a map for a tech lead or director. It is not a leaderboard, and it does not rank or judge
people.

## What it shows

For each area of each repo you pass:

- **Principle coverage.** The five canonical tags (`failure-modes`, `idempotency`,
  `security-boundaries`, `scale-tradeoffs`, `state-ownership`). Per area and per principle:
  `strengthened` (questions on that principle scored at or above the threshold), `weak` (asked,
  scored below), or `untested` (no questions). Scores are recomputed with the same formula as the
  merge gate (`computeQuestionScore`: rubric hits and hint costs). A claimed score on a receipt is
  ignored.
- **Custodians.** Distinct receipt `user` values with a passing score (same defaults as the gate:
  mean at least 0.70, at least 3 questions) on a receipt whose `changed_files` touch the area.
  The report prints the **count**, and a `single-custodian` flag when that count is 1. It does not
  print names or emails.
- **Stale.** The area's files changed in git after the newest relevant receipt's `code_sha`. If that
  commit is missing (for example after a squash that dropped the branch), the map falls back to
  commits after the receipt's `created_at`.
- **Unquizzed change.** Areas with meaningful recent git change and no receipts at all.

Example line: `payments: 1 custodian, security-boundaries untested`.

## What it does not show

- Who actually answered. See [Trust model](#trust-model).
- Personal mastery from `~/.quizme/`. The map never reads that private history.
- Whether the questions were good, or whether a passing quiz means the change is safe.
- Per-area principle scores from a quiz that spanned several areas. See [Areas](#areas).
- A ranking of contributors. Counts and flags stay on the area.

## Areas

When `.quizme/context/*.md` notes have a `files` list in frontmatter, those concepts are the areas.
Tracked files that no concept lists fall back to directories, so unmapped code still appears.

When there is no usable context bank, areas are directories. Default depth is 1 (top-level folders).
Files at the repo root form `(root)`. `--area-depth 2` uses two path segments, and so on.

Generated and vendored paths are left out of areas by default: `.quizme/**`, `dist/**`,
`node_modules/**`, `vendor/**`, `build/**`, `coverage/**`. Override with `--skip-paths`
(comma-separated globs, same matcher as the gate). An empty `--skip-paths` includes everything
tracked.

A receipt is attributed to an area when any of its non-skipped `changed_files` belongs to that
area. The receipt's questions then count toward that area's principle coverage.

That last step is coarse. A receipt's questions count toward **every** area its `changed_files`
touch, so one quiz on a branch that spans several areas gives all of them the same principle
scores. That can overstate understanding of areas the quiz barely covered. Weighting by each
area's share of the changed lines, or tagging questions with areas, would be a possible later
refinement. Neither is built.

Failing receipts still contribute principle scores (they are evidence of weak answers). They do
not count toward custodians.

## Data source

Committed receipts only, from `.quizme/receipts/` (override with `--receipt-dir`). Pass one or more
repo paths; each path is mapped on its own. With no path, the current directory is used.

Receipts kept on the default branch after merge are the history this command needs. See the
[receipt lifecycle](github-gate.md#receipt-lifecycle) in the gate docs.

## CLI

```sh
node dist/cli.js map
node dist/cli.js map . --json
node dist/cli.js map ../payments ../billing --html map.html
node dist/cli.js map . --min-score 0.7 --min-questions 3 --since-days 90 --min-changed-lines 20 --area-depth 1
node dist/cli.js map . --skip-paths "dist/**,node_modules/**"
```

| Flag | Default | Meaning |
|---|---|---|
| `--json` | off | Print the JSON report instead of Markdown |
| `--html <file>` | off | Also write a single self-contained HTML file (no server, no external assets) |
| `--min-score` | `0.70` | Principle `strengthened` threshold, and passing score for a custodian |
| `--min-questions` | `3` | Minimum questions for a receipt to count toward custodians |
| `--since-days` | `90` | Window for "recent" git change |
| `--min-changed-lines` | `20` | Lines (added + deleted) that count as meaningful change |
| `--area-depth` | `1` | Directory depth when areas come from folders |
| `--skip-paths` | `.quizme/**,dist/**,node_modules/**,vendor/**,build/**,coverage/**` | Globs left out of areas, receipts, stale checks, and recent change |
| `--receipt-dir` | `.quizme/receipts` | Where receipts live, relative to each repo |
| `--head` | `HEAD` | Commit the map is drawn against |

Markdown is the default. `--json` is for coding agents. The JSON shape is versioned
(`schema_version: 1`) and documented below.

## JSON shape

```json
{
  "schema_version": 1,
  "generated_at": "2026-12-29T00:00:00.000Z",
  "thresholds": {
    "min_score": 0.7,
    "min_questions": 3,
    "since_days": 90,
    "min_changed_lines": 20,
    "area_depth": 1,
    "skip_paths": [".quizme/**", "dist/**", "node_modules/**", "vendor/**", "build/**", "coverage/**"]
  },
  "repos": [
    {
      "path": ".",
      "name": "quiz-me",
      "head_sha": "<sha>",
      "area_source": "context-bank",
      "receipt_count": 2,
      "skipped_invalid_receipts": 0,
      "areas": [
        {
          "id": "payments",
          "title": "Payment capture and retries",
          "kind": "concept",
          "files": ["src/payments/charge.ts"],
          "receipt_count": 2,
          "passing_receipt_count": 1,
          "custodian_count": 1,
          "single_custodian": true,
          "stale": false,
          "stale_reason": null,
          "unquizzed_change": false,
          "recent_changed_lines": 12,
          "newest_receipt_at": "2026-12-10T10:00:00Z",
          "newest_code_sha": "<sha>",
          "principles": {
            "failure-modes": { "status": "weak", "questions": 3, "score": 0.67 },
            "idempotency": { "status": "weak", "questions": 2, "score": 0.5 },
            "security-boundaries": { "status": "untested", "questions": 0, "score": null },
            "scale-tradeoffs": { "status": "weak", "questions": 1, "score": 0.25 },
            "state-ownership": { "status": "strengthened", "questions": 1, "score": 1 }
          },
          "risks": ["1 custodian", "security-boundaries untested", "failure-modes weak"]
        }
      ]
    }
  ]
}
```

`area_source` is `context-bank` or `directories`. `kind` is `concept` or `directory`.
`stale_reason` is `files_changed`, `code_sha_missing`, or `null`. Principle `status` is
`strengthened`, `weak`, or `untested`. Areas are sorted by risk (unquizzed change, then
single-custodian, then stale, then other gaps), then by id. User emails are not included.

The numbers in the example above are illustrative, not a measurement of this repository.

## Trust model

Be clear about what this does and does not show.

- **It shows** that committed receipts exist, which files they listed, and what score the gate
  formula recomputes from rubric hits and hints.
- **It does not show** who answered. Receipts are plain JSON: anyone can write one by hand, and an
  agent can answer its own quiz. A receipt shows a quiz was taken on a diff, not who answered.
- **Custodian** here means "a receipt `user` with a passing score touched this area", not "this
  person understands the code" and not "this person is on call".
- Consequently the map is a conversation starter about coverage and bus-factor risk, not a
  performance review and not a security control.

Receipts contain git email and the changed-file list. The map output omits emails on purpose.
Reading the receipt files themselves is a separate choice, especially on a public repo.

## Stance

Risk by area, not people. Prefer "payments: 1 custodian, security-boundaries untested" over any
table of who scored what.
