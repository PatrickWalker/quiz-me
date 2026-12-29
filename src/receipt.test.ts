import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildReceipt, writeReceipt } from './receipt';

const base = { user: 'a@b.c', branch: 'feature/x', baseRef: 'main', baseSha: '1', codeSha: '2', diffHash: '3', changedFiles: ['a.ts'] };
const q = { id: 'c1', principles: ['failure-modes'], question: 'Why?', hints: ['nudge'], rubric_hit: [true, false] };

test('builds a v1 receipt and drops unknown fields such as a raw answer', () => {
  const r = buildReceipt({ ...base, questions: [{ ...q, answer: 'my secret answer', score: 1 }], now: new Date('2026-12-22T00:00:00Z') });
  assert.equal(r.schema_version, 1);
  assert.equal(r.created_at, '2026-12-22T00:00:00.000Z');
  assert.deepEqual(Object.keys(r.questions[0]!).sort(), ['hints', 'id', 'principles', 'question', 'rubric_hit']);
  assert.doesNotMatch(JSON.stringify(r), /secret answer/);
});

test('accepts {questions: [...]} as well as a bare array', () => {
  assert.equal(buildReceipt({ ...base, questions: { questions: [q] } }).questions.length, 1);
});

test('rejects typos that would silently change a score', () => {
  assert.throws(() => buildReceipt({ ...base, questions: [{ ...q, hints: ['hint'] }] }), /hints/);
  assert.throws(() => buildReceipt({ ...base, questions: [{ ...q, principles: ['speed'] }] }), /principles/);
  assert.throws(() => buildReceipt({ ...base, questions: [{ ...q, principles: [] }] }), /principles/);
  assert.throws(() => buildReceipt({ ...base, questions: [{ ...q, principles: ['failure-modes', 'idempotency', 'state-ownership'] }] }), /principles/);
  assert.throws(() => buildReceipt({ ...base, questions: [{ ...q, rubric_hit: [] }] }), /rubric_hit/);
  assert.throws(() => buildReceipt({ ...base, questions: [{ ...q, rubric_hit: ['yes'] }] }), /rubric_hit/);
  assert.throws(() => buildReceipt({ ...base, questions: [] }), /non-empty/);
  assert.throws(() => buildReceipt({ ...base, user: '', questions: [q] }), /user/);
});

test('writes <slug>.json and replaces that branch earlier receipt', () => {
  const dir = mkdtempSync(join(tmpdir(), 'quizme-receipt-'));
  try {
    const path = writeReceipt(join(dir, 'r'), buildReceipt({ ...base, questions: [q] }));
    assert.ok(path.endsWith('feature-x.json'));
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).branch, 'feature/x');
    writeReceipt(join(dir, 'r'), buildReceipt({ ...base, codeSha: '9', questions: [q] }));
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).code_sha, '9');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
