import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyReceipt } from './verify';
import { DEFAULT_CONFIG, type DiffInfo, type GateConfig, type Receipt } from './types';

const diff: DiffInfo = { diffHash: 'a'.repeat(64), changedFiles: ['src/app.ts', 'README.md'] };
const config: GateConfig = { ...DEFAULT_CONFIG };

function receipt(over: Partial<Receipt> = {}): Receipt {
  return {
    schema_version: 1,
    created_at: '2026-12-22T10:00:00Z',
    user: 'dev@example.com',
    branch: 'feature/x',
    base_ref: 'origin/main',
    base_sha: 'b'.repeat(40),
    code_sha: 'c'.repeat(40),
    diff_hash: diff.diffHash,
    changed_files: diff.changedFiles,
    questions: [
      { id: 'q1', principles: ['failure-modes'], question: 'q1', hints: [], rubric_hit: [true, true] },
      { id: 'q2', principles: ['idempotency', 'state-ownership'], question: 'q2', hints: ['nudge'], rubric_hit: [true, true] },
      { id: 'q3', principles: ['failure-modes'], question: 'q3', hints: [], rubric_hit: [true, false] },
    ],
    ...over,
  };
}

test('pass: recomputes overall and per-principle scores', () => {
  const r = verifyReceipt(receipt(), diff, config);
  assert.equal(r.status, 'pass');
  assert.equal(r.questionCount, 3);
  assert.ok(Math.abs(r.score - (1 + 0.9 + 0.5) / 3) < 1e-9);
  assert.ok(Math.abs(r.perPrinciple['failure-modes']!.score - 0.75) < 1e-9);
  assert.equal(r.perPrinciple['failure-modes']!.questions, 2);
  assert.ok(Math.abs(r.perPrinciple['idempotency']!.score - 0.9) < 1e-9);
  assert.deepEqual(r.reasons, []);
});

test('score comes from rubric_hit and hints, never from a claimed value', () => {
  const forged = { ...receipt(), score: 1, overall_score: 1 } as unknown as Receipt;
  forged.questions = forged.questions.map((q) => ({ ...q, rubric_hit: [false, false] }));
  const r = verifyReceipt(forged, diff, config);
  assert.equal(r.status, 'fail');
  assert.equal(r.score, 0);
});

test('stale: diff hash differs from the current diff', () => {
  const r = verifyReceipt(receipt({ diff_hash: 'f'.repeat(64) }), diff, config);
  assert.equal(r.status, 'stale');
  assert.equal(r.reasons[0]!.code, 'stale');
});

test('missing: no receipt', () => {
  const r = verifyReceipt(null, diff, config);
  assert.equal(r.status, 'missing');
  assert.equal(r.reasons[0]!.code, 'missing');
});

test('missing: structurally invalid receipt is reported, not trusted', () => {
  const bad = { schema_version: 1, questions: 'nope' } as unknown as Receipt;
  const r = verifyReceipt(bad, diff, config);
  assert.equal(r.status, 'missing');
  assert.ok(r.reasons.every((x) => x.code === 'invalid_receipt'));
});

test('fail: below_score', () => {
  const qs = receipt().questions.map((q) => ({ ...q, rubric_hit: [true, false, false] }));
  const r = verifyReceipt(receipt({ questions: qs }), diff, config);
  assert.equal(r.status, 'fail');
  assert.deepEqual(r.reasons.map((x) => x.code), ['below_score']);
});

test('fail: too_few_questions even with a perfect score', () => {
  const r = verifyReceipt(receipt({ questions: receipt().questions.slice(0, 2).map((q) => ({ ...q, hints: [] })) }), diff, config);
  assert.equal(r.status, 'fail');
  assert.deepEqual(r.reasons.map((x) => x.code), ['too_few_questions']);
});

test('fail can report both reasons', () => {
  const r = verifyReceipt(receipt({ questions: [{ id: 'q', principles: [], question: '', hints: ['reveal'], rubric_hit: [true] }] }), diff, config);
  assert.deepEqual(r.reasons.map((x) => x.code).sort(), ['below_score', 'too_few_questions']);
});

test('score exactly at the minimum passes', () => {
  const qs = [0, 1, 2].map((i) => ({ id: `q${i}`, principles: [], question: '', hints: [], rubric_hit: [true, true, true, true, true, true, true, false, false, false] }));
  const r = verifyReceipt(receipt({ questions: qs }), diff, config);
  assert.equal(r.status, 'pass');
});

test('skipped: every changed file matches skip_paths, even with no receipt', () => {
  const docsOnly: DiffInfo = { diffHash: 'd'.repeat(64), changedFiles: ['README.md', 'docs/guide.md', '.quizme/receipts/x.json'] };
  const r = verifyReceipt(null, docsOnly, config);
  assert.equal(r.status, 'skipped');
});

test('skipped: an empty diff', () => {
  assert.equal(verifyReceipt(null, { diffHash: 'e', changedFiles: [] }, config).status, 'skipped');
});

test('one non-skipped file is enough to require a receipt', () => {
  const mixed: DiffInfo = { diffHash: 'd'.repeat(64), changedFiles: ['README.md', 'src/x.ts'] };
  assert.equal(verifyReceipt(null, mixed, config).status, 'missing');
});

test('small changes are skipped when min_changed_lines is set; big ones are not', () => {
  const sized: DiffInfo = { diffHash: 'd'.repeat(64), changedFiles: ['src/x.ts', 'README.md'], fileLines: { 'src/x.ts': 12, 'README.md': 500 } };
  const cfg = { ...config, minChangedLines: 50 };
  const small = verifyReceipt(null, sized, cfg);
  assert.equal(small.status, 'skipped'); // README lines do not count
  assert.match(small.reasons[0]!.message, /12 changed line/);
  const big = verifyReceipt(null, { ...sized, fileLines: { 'src/x.ts': 80, 'README.md': 1 } }, cfg);
  assert.equal(big.status, 'missing');
});

test('min_changed_lines of 0 never skips on size', () => {
  const sized: DiffInfo = { diffHash: 'd'.repeat(64), changedFiles: ['src/x.ts'], fileLines: { 'src/x.ts': 1 } };
  assert.equal(verifyReceipt(null, sized, config).status, 'missing');
});
