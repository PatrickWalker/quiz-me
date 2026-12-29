import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computeDiffHash } from './diff';

let dir: string;
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {
    cwd: dir,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
    .toString()
    .trim();
const commit = (msg: string) => {
  git('add', '-A');
  git('commit', '-m', msg);
  return git('rev-parse', 'HEAD');
};
const write = (rel: string, body: string | Buffer) => {
  const p = join(dir, rel);
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, body);
};

let base: string;
let head: string;

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'quizme-diff-'));
  git('init', '-q');
  write('src/a.ts', 'export const a = 1;\n');
  base = commit('base');
  write('src/a.ts', 'export const a = 2;\n');
  write('logo.bin', Buffer.from([0, 1, 2, 255, 254]));
  head = commit('change');
});
after(() => rmSync(dir, { recursive: true, force: true }));

test('hash is stable and lists changed files, binary included', () => {
  const one = computeDiffHash(base, head, dir);
  const two = computeDiffHash(base, head, dir);
  assert.equal(one.diffHash, two.diffHash);
  assert.match(one.diffHash, /^[0-9a-f]{64}$/);
  assert.deepEqual(one.changedFiles, ['logo.bin', 'src/a.ts']);
});

test('adding a receipt under .quizme/receipts does NOT change diff_hash', () => {
  const before = computeDiffHash(base, head, dir);
  write('.quizme/receipts/feature.json', '{"schema_version":1}\n');
  write('.quizme/context/index.md', '# notes\n');
  const withReceipt = commit('receipt');
  const after = computeDiffHash(base, withReceipt, dir);
  assert.equal(after.diffHash, before.diffHash);
  assert.deepEqual(after.changedFiles, before.changedFiles);
  head = withReceipt;
});

test('editing a source file DOES change diff_hash', () => {
  const before = computeDiffHash(base, head, dir);
  write('src/a.ts', 'export const a = 3;\n');
  const edited = commit('edit source');
  const after = computeDiffHash(base, edited, dir);
  assert.notEqual(after.diffHash, before.diffHash);
});

test('adding a new source file changes diff_hash', () => {
  const before = computeDiffHash(base, git('rev-parse', 'HEAD'), dir);
  write('src/b.ts', 'export {};\n');
  const next = commit('new file');
  const after = computeDiffHash(base, next, dir);
  assert.notEqual(after.diffHash, before.diffHash);
  assert.ok(after.changedFiles.includes('src/b.ts'));
});

test('staleBaseWarning flags a behind remote-tracking base and stays quiet otherwise', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const { staleBaseWarning } = await import('./diff');
  const root = mkdtempSync(join(tmpdir(), 'quizme-stale-'));
  const g = (cwd: string, ...a: string[]) =>
    execFileSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a], { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    g(root, 'init', '-q', '--bare', '-b', 'main', 'remote.git');
    g(root, 'clone', '-q', 'remote.git', 'a');
    g(root, 'clone', '-q', 'remote.git', 'b');
    const a = join(root, 'a');
    const b = join(root, 'b');
    g(a, 'checkout', '-q', '-b', 'main');
    g(a, 'commit', '-q', '--allow-empty', '-m', 'one');
    g(a, 'push', '-q', '-u', 'origin', 'main');
    g(b, 'fetch', '-q');
    assert.equal(staleBaseWarning('origin/main', b), null); // in sync
    assert.equal(staleBaseWarning('main', b), null); // not remote-tracking
    g(a, 'commit', '-q', '--allow-empty', '-m', 'two');
    g(a, 'push', '-q', 'origin', 'main');
    assert.match(staleBaseWarning('origin/main', b) ?? '', /git fetch origin/); // remote moved on
    g(b, 'remote', 'set-url', 'origin', join(root, 'gone.git'));
    assert.equal(staleBaseWarning('origin/main', b), null); // unreachable remote: stay quiet
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
