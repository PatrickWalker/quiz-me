import type { Status, VerifyResult } from './types';

const BADGE: Record<Status, string> = {
  pass: '✅ PASS',
  fail: '❌ FAIL',
  stale: '⚠️ STALE',
  missing: '❌ MISSING',
  skipped: '⏭️ SKIPPED',
};

const pct = (n: number) => `${Math.round(n * 100)}%`;
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

/** Markdown for the GitHub Actions Step Summary (also printed by the CLI). */
export function renderSummaryMarkdown(r: VerifyResult): string {
  const out: string[] = [];
  out.push(`## QuizMe gate: ${BADGE[r.status]}`, '');
  out.push('| Check | Result |', '|---|---|');
  out.push(`| Status | **${BADGE[r.status]}** |`);
  out.push(`| Mode | ${r.config.mode} |`);
  if (r.receipt) {
    out.push(`| Score | **${pct(r.score)}** (minimum ${pct(r.config.minScore)}) |`);
    out.push(`| Questions | **${r.questionCount}** (minimum ${r.config.minQuestions}) |`);
    out.push(`| Receipt | ${cell(r.receipt.user)}, ${cell(r.receipt.createdAt)}, branch \`${cell(r.receipt.branch)}\` |`);
  }
  out.push(`| Diff hash | \`${r.currentDiffHash.slice(0, 12)}\` |`);

  const principles = Object.entries(r.perPrinciple);
  if (principles.length > 0) {
    out.push('', '### By principle', '', '| Principle | Questions | Score |', '|---|---:|---:|');
    for (const [name, p] of principles) out.push(`| ${cell(name)} | ${p.questions} | ${pct(p.score)} |`);
  }

  if (r.reasons.length > 0) {
    out.push('', '### Details', '');
    for (const reason of r.reasons) out.push(`- **${reason.code}**: ${cell(reason.message)}`);
  }

  if (r.config.mode === 'advisory' && (r.status === 'fail' || r.status === 'stale' || r.status === 'missing')) {
    out.push('', '> Advisory mode: this result does not block merging.');
  }
  return out.join('\n') + '\n';
}
