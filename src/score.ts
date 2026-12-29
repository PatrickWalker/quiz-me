const HINT_COST: Record<string, number> = { nudge: 0.1, pointer: 0.25 };

/**
 * Score for one question, using the DESIGN.md formula:
 * hits / total, minus 0.10 per nudge and 0.25 per pointer; a reveal makes it 0; floored at 0.
 * An empty rubric scores 0 (a question with nothing to hit cannot earn credit).
 * Unknown hint strings are ignored, so a typo cannot silently raise or lower a score.
 */
export function computeQuestionScore(rubric_hit: boolean[], hints: string[]): number {
  if (rubric_hit.length === 0) return 0;
  if (hints.includes('reveal')) return 0;
  const hits = rubric_hit.filter(Boolean).length;
  let score = hits / rubric_hit.length;
  for (const h of hints) score -= HINT_COST[h] ?? 0;
  return Math.max(0, score);
}
