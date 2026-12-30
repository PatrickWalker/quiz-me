import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildMap, deriveAreas, directoryAreaId, loadReceipts, mapRepo, parseContextNote, DEFAULT_MAP_CONFIG } from './map';
import { renderMapHtml, renderMapMarkdown } from './map-render';
import { computeQuestionScore } from './score';

const FIXTURES = join(process.cwd(), 'src/fixtures/map');

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
    .toString()
    .trim();

function write(root: string, rel: string, body: string) {
  const p = join(root, rel);
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, body);
}

function commit(root: string, msg: string): string {
  git(root, 'add', '-A');
  git(root, 'commit', '-m', msg);
  return git(root, 'rev-parse', 'HEAD');
}

function stampReceipts(root: string, sha: string) {
  const dir = join(root, '.quizme/receipts');
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
    const path = join(dir, name);
    writeFileSync(path, readFileSync(path, 'utf8').replaceAll('CODE_SHA_PLACEHOLDER', sha));
  }
}

function copyFixtures(root: string) {
  mkdirSync(join(root, '.quizme/context'), { recursive: true });
  mkdirSync(join(root, '.quizme/receipts'), { recursive: true });
  for (const name of ['payments.md', 'auth.md']) {
    writeFileSync(join(root, '.quizme/context', name), readFileSync(join(FIXTURES, 'context', name)));
  }
  for (const name of readdirSync(join(FIXTURES, 'receipts'))) {
    writeFileSync(join(root, '.quizme/receipts', name), readFileSync(join(FIXTURES, 'receipts', name)));
  }
}

let exampleRepo: string;
let dirsRepo: string;
let quizSha: string;

before(() => {
  exampleRepo = mkdtempSync(join(tmpdir(), 'quizme-map-example-'));
  git(exampleRepo, 'init', '-q');
  write(exampleRepo, 'src/payments/charge.ts', 'export const charge = 1;\n');
  write(exampleRepo, 'src/payments/retry.ts', 'export const retry = 1;\n');
  write(exampleRepo, 'src/auth/session.ts', 'export const session = 1;\n');
  write(
    exampleRepo,
    'billing/invoice.ts',
    Array.from({ length: 25 }, (_, i) => `export const line${i} = ${i};`).join('\n') + '\n',
  );
  quizSha = commit(exampleRepo, 'example code');
  copyFixtures(exampleRepo);
  stampReceipts(exampleRepo, quizSha);
  commit(exampleRepo, 'example receipts');

  dirsRepo = mkdtempSync(join(tmpdir(), 'quizme-map-dirs-'));
  git(dirsRepo, 'init', '-q');
  write(dirsRepo, 'src/app.ts', 'export const app = 1;\n');
  write(dirsRepo, 'lib/util.ts', 'export const util = 1;\n');
  write(dirsRepo, 'README.md', '# example\n');
  commit(dirsRepo, 'dirs only');
});

after(() => {
  rmSync(exampleRepo, { recursive: true, force: true });
  rmSync(dirsRepo, { recursive: true, force: true });
});

test('fixture files are labelled as example data', () => {
  assert.match(readFileSync(join(FIXTURES, 'README.md'), 'utf8'), /example data/i);
  assert.match(readFileSync(join(FIXTURES, 'receipts/payments-alice.json'), 'utf8'), /EXAMPLE DATA/);
});

test('parseContextNote reads inline and multiline files lists', () => {
  const inline = parseContextNote(readFileSync(join(FIXTURES, 'context/payments.md'), 'utf8'));
  assert.equal(inline.id, 'payments');
  assert.deepEqual(inline.files, ['src/payments/charge.ts', 'src/payments/retry.ts']);
  const multi = parseContextNote(readFileSync(join(FIXTURES, 'context/auth.md'), 'utf8'));
  assert.deepEqual(multi.files, ['src/auth/session.ts']);
});

test('directoryAreaId uses top-level folders and (root) for files at the repo root', () => {
  assert.equal(directoryAreaId('src/payments/charge.ts', 1), 'src');
  assert.equal(directoryAreaId('src/payments/charge.ts', 2), 'src/payments');
  assert.equal(directoryAreaId('README.md', 1), '(root)');
});

test('principle scores reuse computeQuestionScore, including hint costs', () => {
  const reveal = computeQuestionScore([true, true], ['reveal']);
  const pointer = computeQuestionScore([true, true], ['pointer']);
  assert.equal(reveal, 0);
  assert.ok(Math.abs(pointer - 0.75) < 1e-9);
});

test('invalid example receipts are skipped, not trusted', () => {
  const { loaded, skipped } = loadReceipts(join(exampleRepo, '.quizme/receipts'), DEFAULT_MAP_CONFIG);
  assert.equal(skipped, 1);
  assert.equal(loaded.length, 3);
});

test('context-bank areas: payments has 1 custodian and security-boundaries untested', () => {
  const repo = mapRepo(exampleRepo);
  assert.equal(repo.area_source, 'context-bank');
  const payments = repo.areas.find((a) => a.id === 'payments');
  assert.ok(payments);
  assert.equal(payments!.custodian_count, 1);
  assert.equal(payments!.single_custodian, true);
  assert.equal(payments!.principles['security-boundaries']!.status, 'untested');
  assert.equal(payments!.principles['idempotency']!.status, 'weak');
  assert.equal(payments!.principles['state-ownership']!.status, 'strengthened');
  assert.ok(payments!.risks.includes('1 custodian'));
  assert.ok(payments!.risks.includes('security-boundaries untested'));
});

test('auth is single-custodian; billing has recent change and no receipts', () => {
  const repo = mapRepo(exampleRepo);
  const auth = repo.areas.find((a) => a.id === 'auth');
  assert.ok(auth);
  assert.equal(auth!.single_custodian, true);
  assert.equal(auth!.principles['security-boundaries']!.status, 'untested');
  const billing = repo.areas.find((a) => a.id === 'billing');
  assert.ok(billing);
  assert.equal(billing!.kind, 'directory');
  assert.equal(billing!.receipt_count, 0);
  assert.equal(billing!.unquizzed_change, true);
  assert.ok(billing!.recent_changed_lines >= 20);
  assert.ok(billing!.risks.includes('no receipts, recent change'));
});

test('markdown reports risk by area and does not list people', () => {
  const md = renderMapMarkdown(buildMap([exampleRepo], DEFAULT_MAP_CONFIG, new Date('2026-12-29T00:00:00Z')));
  assert.match(md, /risk by area, not a ranking of people/);
  assert.match(md, /payments: 1 custodian/);
  assert.match(md, /security-boundaries untested/);
  assert.doesNotMatch(md, /alice@example.com/);
  assert.doesNotMatch(md, /dana@example.com/);
  assert.doesNotMatch(md, /erin@example.com/);
});

test('json shape is stable and omits receipt user values', () => {
  const report = buildMap([exampleRepo], DEFAULT_MAP_CONFIG, new Date('2026-12-29T00:00:00Z'));
  assert.equal(report.schema_version, 1);
  assert.equal(report.generated_at, '2026-12-29T00:00:00.000Z');
  assert.equal(report.thresholds.min_score, 0.7);
  const json = JSON.stringify(report);
  assert.doesNotMatch(json, /alice@example.com/);
  assert.doesNotMatch(json, /"user"/);
  const payments = report.repos[0]!.areas.find((a) => a.id === 'payments')!;
  assert.equal(typeof payments.custodian_count, 'number');
  assert.equal(payments.principles['failure-modes']!.status === 'weak' || payments.principles['failure-modes']!.status === 'strengthened', true);
});

test('html is a single self-contained file with no external assets', () => {
  const html = renderMapHtml(buildMap([exampleRepo]));
  assert.match(html, /<!DOCTYPE html>/);
  assert.match(html, /<style>/);
  assert.doesNotMatch(html, /https?:\/\//);
  assert.doesNotMatch(html, /alice@example.com/);
  assert.match(html, /1 custodian/);
});

test('falls back to directories when there is no context bank', () => {
  const { source, areas } = deriveAreas(dirsRepo, 1);
  assert.equal(source, 'directories');
  assert.deepEqual(
    areas.map((a) => a.id).sort(),
    ['(root)', 'lib', 'src'],
  );
});

test('multi-repo map reads each path separately', () => {
  const report = buildMap([exampleRepo, dirsRepo]);
  assert.equal(report.repos.length, 2);
  assert.equal(report.repos[0]!.area_source, 'context-bank');
  assert.equal(report.repos[1]!.area_source, 'directories');
});

test('generated and vendored paths are excluded from areas by default', () => {
  const dir = mkdtempSync(join(tmpdir(), 'quizme-map-skip-'));
  try {
    git(dir, 'init', '-q');
    write(dir, 'src/app.ts', 'export const app = 1;\n');
    write(dir, 'dist/cli.js', 'console.log("generated");\n');
    write(dir, 'node_modules/pkg/index.js', 'module.exports = 1;\n');
    write(dir, 'vendor/lib.js', 'export const vendored = 1;\n');
    commit(dir, 'with generated files');
    const ids = mapRepo(dir).areas.map((a) => a.id).sort();
    assert.deepEqual(ids, ['src']);
    const included = mapRepo(dir, { ...DEFAULT_MAP_CONFIG, skipPaths: [] }).areas.map((a) => a.id).sort();
    assert.ok(included.includes('dist'));
    assert.ok(included.includes('node_modules'));
    assert.ok(included.includes('vendor'));
    assert.ok(included.includes('src'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('area is stale after its files change past the newest receipt code_sha', () => {
  const dir = mkdtempSync(join(tmpdir(), 'quizme-map-stale-'));
  try {
    git(dir, 'init', '-q');
    write(dir, 'src/payments/charge.ts', 'export const charge = 1;\n');
    write(dir, 'src/payments/retry.ts', 'export const retry = 1;\n');
    write(dir, 'src/auth/session.ts', 'export const session = 1;\n');
    const sha = commit(dir, 'code');
    copyFixtures(dir);
    stampReceipts(dir, sha);
    commit(dir, 'receipts');
    write(dir, 'src/payments/charge.ts', 'export const charge = 2;\n');
    commit(dir, 'later payments change');
    const payments = mapRepo(dir).areas.find((a) => a.id === 'payments')!;
    assert.equal(payments.stale, true);
    assert.equal(payments.stale_reason, 'files_changed');
    const auth = mapRepo(dir).areas.find((a) => a.id === 'auth')!;
    assert.equal(auth.stale, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
