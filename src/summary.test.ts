import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderSummaryMarkdown } from './summary';
import { verifyReceipt } from './verify';
import { matchesAny } from './glob';
import { DEFAULT_CONFIG, type Receipt } from './types';

const diff = { diffHash: 'a'.repeat(64), changedFiles: ['src/app.ts'] };
const receipt: Receipt = {
  schema_version: 1,
  created_at: '2026-12-22T10:00:00Z',
  user: 'dev@example.com',
  branch: 'feature/x',
  base_ref: 'origin/main',
  base_sha: 'b'.repeat(40),
  code_sha: 'c'.repeat(40),
  diff_hash: diff.diffHash,
  changed_files: diff.changedFiles,
  questions: ['q1', 'q2', 'q3'].map((id) => ({ id, principles: ['failure-modes'], question: id, hints: [], rubric_hit: [true, true] })),
};

test('summary shows status, score table and principle breakdown', () => {
  const md = renderSummaryMarkdown(verifyReceipt(receipt, diff, DEFAULT_CONFIG));
  assert.match(md, /^## QuizMe gate: ✅ PASS/);
  assert.match(md, /\| Score \| \*\*100%\*\* \(minimum 70%\) \|/);
  assert.match(md, /\| Questions \| \*\*3\*\* \(minimum 3\) \|/);
  assert.match(md, /### By principle/);
  assert.match(md, /\| failure-modes \| 3 \| 100% \|/);
});

test('failing advisory summary lists reasons and says it does not block', () => {
  const md = renderSummaryMarkdown(verifyReceipt(null, diff, DEFAULT_CONFIG));
  assert.match(md, /❌ MISSING/);
  assert.match(md, /\*\*missing\*\*/);
  assert.match(md, /Advisory mode/);
});

test('required mode does not carry the advisory note; stale is flagged', () => {
  const md = renderSummaryMarkdown(
    verifyReceipt({ ...receipt, diff_hash: 'z'.repeat(64) }, diff, { ...DEFAULT_CONFIG, mode: 'required' }),
  );
  assert.match(md, /⚠️ STALE/);
  assert.doesNotMatch(md, /Advisory mode/);
});

test('pipes in user text cannot break the table', () => {
  const md = renderSummaryMarkdown(verifyReceipt({ ...receipt, user: 'a|b' }, diff, DEFAULT_CONFIG));
  assert.match(md, /a\\\|b/);
});

test('skip glob semantics', () => {
  const p = ['.quizme/**', '*.md'];
  assert.ok(matchesAny('README.md', p));
  assert.ok(matchesAny('docs/deep/guide.md', p));
  assert.ok(matchesAny('.quizme/receipts/x.json', p));
  assert.ok(!matchesAny('src/app.ts', p));
  assert.ok(!matchesAny('src/notes.md.ts', p));
});

test('missing/stale/fail tell the author what to do, with the receipt path', () => {
  const r = { ...verifyReceipt(null, diff, DEFAULT_CONFIG), receiptPath: '.quizme/receipts/feat-x.json' };
  const md = renderSummaryMarkdown(r);
  assert.match(md, /### What to do/);
  assert.match(md, /\.quizme\/receipts\/feat-x\.json/);
  assert.match(md, /AI assistants.*do not take this quiz/);
  assert.doesNotMatch(renderSummaryMarkdown(verifyReceipt(receipt, diff, DEFAULT_CONFIG)), /What to do/);
});

test('error summary says it is a technical error and notes advisory mode', async () => {
  const { renderErrorSummary } = await import('./summary');
  const a = renderErrorSummary('bad object\nabc', 'advisory');
  assert.match(a, /COULD NOT RUN/);
  assert.match(a, /not a quiz result/);
  assert.match(a, /Advisory mode/);
  assert.doesNotMatch(renderErrorSummary('x', 'required'), /Advisory mode/);
});
