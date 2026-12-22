import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HOOK_MARKER, hookScript, installHook } from './hook';

test('hook script bypasses on QUIZME_SKIP, tolerates a missing CLI, and runs pre-push', () => {
  const s = hookScript("C:\\tools\\it's here\\cli.js");
  assert.ok(s.startsWith('#!/bin/sh'));
  assert.ok(s.includes(HOOK_MARKER));
  assert.match(s, /QUIZME_SKIP/);
  assert.match(s, /exec node 'C:\/tools\/it'\\''s here\/cli\.js' pre-push/);
});

test('install writes the hook, is re-runnable, and will not clobber a foreign hook', () => {
  const dir = mkdtempSync(join(tmpdir(), 'quizme-hook-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    const path = installHook(dir, '/x/cli.js');
    assert.ok(existsSync(path));
    assert.ok(readFileSync(path, 'utf8').includes(HOOK_MARKER));
    installHook(dir, '/y/cli.js'); // ours: updated in place
    assert.match(readFileSync(path, 'utf8'), /\/y\/cli\.js/);
    writeFileSync(path, '#!/bin/sh\necho mine\n');
    assert.throws(() => installHook(dir, '/x/cli.js'), /not a quizme-gate hook/);
    installHook(dir, '/x/cli.js', true);
    assert.ok(readFileSync(path, 'utf8').includes(HOOK_MARKER));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
