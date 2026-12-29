import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeQuestionScore } from './score';

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} !~ ${b}`);

test('score is hits / total with no hints', () => {
  close(computeQuestionScore([true, true, false, true], []), 0.75);
  close(computeQuestionScore([true, true], []), 1);
  close(computeQuestionScore([false, false], []), 0);
});

test('nudge costs 0.10 and pointer costs 0.25, cumulatively', () => {
  close(computeQuestionScore([true, true], ['nudge']), 0.9);
  close(computeQuestionScore([true, true], ['pointer']), 0.75);
  close(computeQuestionScore([true, true], ['nudge', 'pointer']), 0.65);
});

test('reveal forces zero, even alongside other hints', () => {
  assert.equal(computeQuestionScore([true, true, true], ['reveal']), 0);
  assert.equal(computeQuestionScore([true, true, true], ['nudge', 'pointer', 'reveal']), 0);
});

test('score floors at 0', () => {
  assert.equal(computeQuestionScore([true, false, false, false], ['nudge', 'pointer']), 0);
  assert.equal(computeQuestionScore([false], ['pointer', 'pointer']), 0);
});

test('empty rubric scores 0 instead of NaN', () => {
  assert.equal(computeQuestionScore([], []), 0);
  assert.equal(computeQuestionScore([], ['nudge']), 0);
});

test('unknown hint names are ignored', () => {
  close(computeQuestionScore([true, true], ['wink']), 1);
});
