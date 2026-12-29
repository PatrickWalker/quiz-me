import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { DiffInfo } from './types';

/** Everything under .quizme is excluded, so committing a receipt never changes the hash. */
const EXCLUDE = ':!.quizme';

function git(args: string[], cwd?: string): Buffer {
  return execFileSync('git', args, { cwd, maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'pipe'] });
}

export function resolveSha(ref: string, cwd?: string): string {
  return git(['rev-parse', '--verify', `${ref}^{commit}`], cwd).toString('utf8').trim();
}

/** Merge base of two refs, falling back to `base` when history is too shallow to find one. */
export function resolveMergeBase(base: string, head: string, cwd?: string): string {
  try {
    return git(['merge-base', base, head], cwd).toString('utf8').trim();
  } catch {
    return resolveSha(base, cwd);
  }
}

/**
 * Hash of `git diff --binary <baseSha> <headSha> -- . ':!.quizme'`.
 * Extra flags pin the output so it is identical on any machine: full object ids (not config-dependent
 * abbreviations), no rename detection, no colour, no external diff, fixed a/ b/ prefixes.
 */
export function computeDiffHash(baseSha: string, headSha: string, cwd?: string): DiffInfo {
  const pin = ['--no-ext-diff', '--no-color', '--no-renames', '--full-index', '--src-prefix=a/', '--dst-prefix=b/'];
  const diff = git(['diff', '--binary', ...pin, baseSha, headSha, '--', '.', EXCLUDE], cwd);
  const names = git(['diff', '--name-only', '-z', '--no-renames', baseSha, headSha, '--', '.', EXCLUDE], cwd)
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .sort();
  const fileLines: Record<string, number> = {};
  const numstat = git(['diff', '--numstat', '-z', '--no-renames', baseSha, headSha, '--', '.', EXCLUDE], cwd).toString('utf8');
  for (const rec of numstat.split('\0').filter(Boolean)) {
    const [add, del, ...path] = rec.split('\t');
    fileLines[path.join('\t')] = (Number(add) || 0) + (Number(del) || 0); // binary files show "-"
  }
  return { diffHash: createHash('sha256').update(diff).digest('hex'), changedFiles: names, fileLines };
}
