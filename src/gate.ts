import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeDiffHash, resolveMergeBase, resolveSha } from './diff';
import type { GateConfig, Receipt, VerifyResult } from './types';
import { verifyReceipt } from './verify';

export function branchSlug(branch: string): string {
  return branch.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'branch';
}

export interface LoadedReceipt {
  receipt: Receipt;
  file: string;
}

/**
 * Reads receipts from the working tree. With a branch, only `<slug>.json` or files whose `branch`
 * field matches are candidates. Among candidates the newest wins. An unparseable file named after the
 * branch is returned as a stub that fails validation, so it is reported rather than silently ignored.
 */
export function findReceipt(dir: string, branch?: string): Receipt | null {
  if (!existsSync(dir)) return null;
  const slug = branch ? branchSlug(branch) : undefined;
  const found: Receipt[] = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    } catch {
      parsed = { schema_version: 0, branch: slug && f === `${slug}.json` ? branch : undefined };
    }
    const r = parsed as Receipt;
    const matches = !branch || f === `${slug}.json` || r?.branch === branch;
    if (matches) found.push(r);
  }
  found.sort((a, b) => String(b?.created_at ?? '').localeCompare(String(a?.created_at ?? '')));
  return found[0] ?? null;
}

export interface RunOptions {
  baseRef: string;
  headRef: string;
  branch?: string;
  receiptDir: string;
  config: GateConfig;
  cwd?: string;
}

/** Shared by the CLI and the Action. The diff is computed from commits, not the checked-out tree. */
export function runGate(o: RunOptions): VerifyResult {
  const head = resolveSha(o.headRef, o.cwd);
  const base = resolveMergeBase(o.baseRef, head, o.cwd);
  const diff = computeDiffHash(base, head, o.cwd);
  const receipt = findReceipt(join(o.cwd ?? '.', o.receiptDir), o.branch);
  const result = verifyReceipt(receipt, diff, o.config);
  const slug = o.branch ? branchSlug(o.branch) : '<branch-slug>';
  return { ...result, receiptPath: `${o.receiptDir.replace(/\/+$/, '')}/${slug}.json` };
}
