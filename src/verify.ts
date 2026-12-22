import { matchesAny } from './glob';
import { computeQuestionScore } from './score';
import type { DiffInfo, GateConfig, PrincipleScore, Reason, Receipt, VerifyResult } from './types';

const EPS = 1e-9;

/** Returns a list of problems; empty means the receipt is structurally usable. */
export function validateReceipt(r: unknown): string[] {
  const errors: string[] = [];
  if (!r || typeof r !== 'object') return ['receipt is not an object'];
  const o = r as Record<string, unknown>;
  if (o.schema_version !== 1) errors.push(`unsupported schema_version: ${String(o.schema_version)}`);
  for (const k of ['created_at', 'user', 'branch', 'base_sha', 'code_sha', 'diff_hash']) {
    if (typeof o[k] !== 'string' || !o[k]) errors.push(`missing or empty "${k}"`);
  }
  if (!Array.isArray(o.questions)) {
    errors.push('"questions" must be an array');
  } else {
    o.questions.forEach((q, i) => {
      const x = q as Record<string, unknown> | null;
      if (!x || typeof x !== 'object') return errors.push(`questions[${i}] is not an object`);
      if (!Array.isArray(x.rubric_hit) || !x.rubric_hit.every((b) => typeof b === 'boolean'))
        errors.push(`questions[${i}].rubric_hit must be an array of booleans`);
      if (!Array.isArray(x.hints) || !x.hints.every((h) => typeof h === 'string'))
        errors.push(`questions[${i}].hints must be an array of strings`);
      if (x.principles !== undefined && (!Array.isArray(x.principles) || !x.principles.every((p) => typeof p === 'string')))
        errors.push(`questions[${i}].principles must be an array of strings`);
    });
  }
  return errors;
}

function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

/**
 * Verifies a receipt against the diff as it is now. The receipt's own claims are never trusted for
 * scoring: the overall score and per-principle scores are recomputed from rubric_hit and hints.
 * Order of checks: skipped, missing/invalid, stale, then score and question count.
 */
export function verifyReceipt(
  receipt: Receipt | null | undefined,
  currentDiff: DiffInfo,
  config: GateConfig,
): VerifyResult {
  const base = {
    config,
    currentDiffHash: currentDiff.diffHash,
    score: 0,
    questionCount: 0,
    perPrinciple: {} as Record<string, PrincipleScore>,
  };

  const files = currentDiff.changedFiles;
  const reviewable = files.filter((f) => !matchesAny(f, config.skipPaths));
  if (reviewable.length === 0) {
    const why =
      files.length === 0
        ? 'No reviewable changes.'
        : `All ${files.length} changed file(s) match skip_paths (${config.skipPaths.join(', ')}).`;
    return { ...base, status: 'skipped', reasons: [{ code: 'skipped', message: why }] };
  }
  if (config.minChangedLines > 0 && currentDiff.fileLines) {
    const lines = reviewable.reduce((n, f) => n + (currentDiff.fileLines![f] ?? 0), 0);
    if (lines < config.minChangedLines) {
      const why = `Small change: ${lines} changed line(s) in reviewable files; a quiz is needed from ${config.minChangedLines}.`;
      return { ...base, status: 'skipped', reasons: [{ code: 'skipped', message: why }] };
    }
  }

  if (!receipt) {
    return {
      ...base,
      status: 'missing',
      reasons: [{ code: 'missing', message: 'No quiz receipt found for this branch.' }],
    };
  }
  const problems = validateReceipt(receipt);
  if (problems.length > 0) {
    return {
      ...base,
      status: 'missing',
      reasons: problems.map((p): Reason => ({ code: 'invalid_receipt', message: `Invalid receipt: ${p}.` })),
    };
  }

  const summary = {
    user: receipt.user,
    branch: receipt.branch,
    createdAt: receipt.created_at,
    codeSha: receipt.code_sha,
    diffHash: receipt.diff_hash,
  };

  const scores = receipt.questions.map((q) => computeQuestionScore(q.rubric_hit, q.hints));
  const score = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
  const acc: Record<string, { sum: number; n: number }> = {};
  receipt.questions.forEach((q, i) => {
    for (const p of new Set(q.principles ?? [])) {
      const e = (acc[p] ??= { sum: 0, n: 0 });
      e.sum += scores[i]!;
      e.n += 1;
    }
  });
  const perPrinciple: Record<string, PrincipleScore> = {};
  for (const p of Object.keys(acc).sort()) perPrinciple[p] = { questions: acc[p]!.n, score: acc[p]!.sum / acc[p]!.n };

  const result = { ...base, score, questionCount: scores.length, perPrinciple, receipt: summary };

  if (receipt.diff_hash !== currentDiff.diffHash) {
    return {
      ...result,
      status: 'stale',
      reasons: [
        {
          code: 'stale',
          message:
            `The code changed after the quiz (receipt diff ${receipt.diff_hash.slice(0, 12)}, ` +
            `current ${currentDiff.diffHash.slice(0, 12)}). Re-run the quiz and commit a new receipt.`,
        },
      ],
    };
  }

  const reasons: Reason[] = [];
  if (scores.length < config.minQuestions)
    reasons.push({
      code: 'too_few_questions',
      message: `${scores.length} question(s) answered; at least ${config.minQuestions} required.`,
    });
  if (score + EPS < config.minScore)
    reasons.push({
      code: 'below_score',
      message: `Score ${pct(score)} is below the minimum ${pct(config.minScore)}.`,
    });
  return { ...result, status: reasons.length ? 'fail' : 'pass', reasons };
}
