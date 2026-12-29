import { appendFileSync, readFileSync } from 'node:fs';
import { runGate } from './gate';
import { renderErrorSummary, renderSummaryMarkdown } from './summary';
import { DEFAULT_CONFIG, type Mode } from './types';

function input(name: string, fallback: string): string {
  const v = process.env[`INPUT_${name.toUpperCase()}`]?.trim();
  return v ? v : fallback;
}

function fail(msg: string): number {
  console.log(`::error::${msg.replace(/\r?\n/g, ' ')}`);
  return 1;
}

function main(): number {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) return fail('GITHUB_EVENT_PATH is not set; run this action on a pull_request event.');
  const pr = JSON.parse(readFileSync(eventPath, 'utf8')).pull_request;
  if (!pr) {
    console.log('::notice::QuizMe gate only runs on pull_request events; nothing to do.');
    return 0;
  }

  const mode = input('mode', DEFAULT_CONFIG.mode) as Mode;
  if (mode !== 'advisory' && mode !== 'required') return fail(`mode must be advisory or required, got "${mode}"`);
  const minScore = Number(input('min_score', String(DEFAULT_CONFIG.minScore)));
  const minQuestions = Number(input('min_questions', String(DEFAULT_CONFIG.minQuestions)));
  if (!Number.isFinite(minScore) || !Number.isFinite(minQuestions)) return fail('min_score and min_questions must be numbers.');

  const minChangedLines = Number(input('min_changed_lines', '0'));
  if (!Number.isFinite(minChangedLines)) return fail('min_changed_lines must be a number.');

  let result;
  try {
    result = runGate({
      baseRef: pr.base.sha,
      headRef: pr.head.sha,
      branch: pr.head.ref,
      receiptDir: input('receipt_dir', '.quizme/receipts'),
      config: {
        minScore,
        minQuestions,
        mode,
        minChangedLines,
        skipPaths: input('skip_paths', DEFAULT_CONFIG.skipPaths.join(',')).split(',').map((s) => s.trim()).filter(Boolean),
      },
    });
  } catch (e) {
    // Environment problems (for example a shallow checkout with no base commit) are not a verdict on the
    // PR. Advisory mode must never fail the job over them; required mode still does.
    const msg = `QuizMe gate could not compute the diff: ${e instanceof Error ? e.message : String(e)}. Check that checkout uses fetch-depth: 0.`;
    const md = renderErrorSummary(msg, mode);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
    else console.log(md);
    if (mode === 'advisory') {
      console.log(`::warning::${msg.replace(/\r?\n/g, ' ')}`);
      return 0;
    }
    return fail(msg);
  }

  const md = renderSummaryMarkdown(result);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  else console.log(md);

  const blocking = result.status === 'fail' || result.status === 'stale' || result.status === 'missing';
  for (const r of result.reasons) console.log(`${blocking ? (mode === 'required' ? '::error::' : '::warning::') : '::notice::'}${r.message}`);
  return mode === 'required' && blocking ? 1 : 0;
}

try {
  process.exitCode = main();
} catch (e) {
  process.exitCode = fail(e instanceof Error ? e.message : String(e));
}
