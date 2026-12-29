import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { branchSlug } from './gate';
import { PRINCIPLES, type Receipt, type ReceiptQuestion } from './types';

const HINTS = ['nudge', 'pointer', 'reveal'];

export interface BuildInput {
  /** Untrusted: the JSON the agent hands over. Only whitelisted fields are copied. */
  questions: unknown;
  user: string;
  branch: string;
  baseRef: string;
  baseSha: string;
  codeSha: string;
  diffHash: string;
  changedFiles: string[];
  now?: Date;
}

function str(v: unknown, what: string): string {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${what} must be a non-empty string`);
  return v;
}

/**
 * Builds a v1 receipt from the questions an agent supplies. Strict on purpose: a typo in a hint name
 * or principle tag would silently change a score, so it is an error. Any other field on a question
 * (notably a raw `answer`) is dropped, so it cannot end up in a committed file.
 */
export function buildReceipt(i: BuildInput): Receipt {
  const list = Array.isArray(i.questions)
    ? i.questions
    : (i.questions as { questions?: unknown } | null)?.questions;
  if (!Array.isArray(list) || list.length === 0) throw new Error('questions must be a non-empty array');

  const questions: ReceiptQuestion[] = list.map((raw, n) => {
    const at = `questions[${n}]`;
    const q = raw as Record<string, unknown> | null;
    if (!q || typeof q !== 'object') throw new Error(`${at} must be an object`);
    const hints = q.hints ?? [];
    if (!Array.isArray(hints) || !hints.every((h) => typeof h === 'string' && HINTS.includes(h)))
      throw new Error(`${at}.hints must be a list of: ${HINTS.join(', ')}`);
    const hit = q.rubric_hit;
    if (!Array.isArray(hit) || hit.length === 0 || !hit.every((b) => typeof b === 'boolean'))
      throw new Error(`${at}.rubric_hit must be a non-empty list of booleans`);
    const principles = q.principles;
    if (
      !Array.isArray(principles) ||
      principles.length < 1 ||
      principles.length > 2 ||
      !principles.every((p) => (PRINCIPLES as readonly string[]).includes(p as string))
    )
      throw new Error(`${at}.principles must be 1-2 of: ${PRINCIPLES.join(', ')}`);
    return {
      id: str(q.id, `${at}.id`),
      principles: principles as string[],
      question: str(q.question, `${at}.question`),
      hints: hints as string[],
      rubric_hit: hit as boolean[],
    };
  });

  return {
    schema_version: 1,
    created_at: (i.now ?? new Date()).toISOString(),
    user: str(i.user, 'user'),
    branch: str(i.branch, 'branch'),
    base_ref: i.baseRef,
    base_sha: i.baseSha,
    code_sha: i.codeSha,
    diff_hash: i.diffHash,
    changed_files: i.changedFiles,
    questions,
  };
}

/** Writes `<dir>/<branch-slug>.json` (replacing that branch's earlier receipt) and returns the path. */
export function writeReceipt(dir: string, receipt: Receipt): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${branchSlug(receipt.branch)}.json`);
  writeFileSync(path, JSON.stringify(receipt, null, 2) + '\n');
  return path;
}
