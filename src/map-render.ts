import { PRINCIPLES } from './types';
import type { AreaMap, MapReport, PrincipleCoverage, RepoMap } from './map';

const pct = (n: number) => `${Math.round(n * 100)}%`;
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

function principleCell(p: PrincipleCoverage): string {
  if (p.status === 'untested') return 'untested';
  return `${p.status} (${p.questions}q, ${pct(p.score ?? 0)})`;
}

function custodianPhrase(a: AreaMap): string {
  if (a.custodian_count === 0) return a.receipt_count ? '0 custodians' : 'no custodians';
  if (a.custodian_count === 1) return '1 custodian';
  return `${a.custodian_count} custodians`;
}

function riskLine(a: AreaMap): string {
  if (a.risks.length === 0) return custodianPhrase(a);
  return a.risks.join(', ');
}

function renderRepoMarkdown(repo: RepoMap): string[] {
  const out: string[] = [];
  out.push(`## ${cell(repo.name)}`, '');
  out.push(
    `Path \`${cell(repo.path)}\`, HEAD \`${repo.head_sha.slice(0, 12)}\`, ` +
      `${repo.receipt_count} receipt(s), areas from ${repo.area_source === 'context-bank' ? 'the context bank' : 'directories'}.`,
  );
  if (repo.skipped_invalid_receipts > 0) {
    out.push('', `${repo.skipped_invalid_receipts} receipt file(s) skipped as unreadable or invalid.`);
  }
  if (repo.areas.length === 0) {
    out.push('', 'No areas found.');
    return out;
  }

  out.push('', '| Area | Risk | Custodians | Stale | Recent lines |', '|---|---|---:|---|---:|');
  for (const a of repo.areas) {
    out.push(
      `| ${cell(a.id)} | ${cell(riskLine(a))} | ${a.custodian_count} | ${a.stale ? 'yes' : 'no'} | ${a.recent_changed_lines} |`,
    );
  }

  out.push('', '### By area', '');
  for (const a of repo.areas) {
    out.push(`#### ${cell(a.id)}: ${cell(riskLine(a))}`, '');
    if (a.title && a.title !== a.id) out.push(`${cell(a.title)}`, '');
    out.push(`- Receipts: ${a.receipt_count} (${a.passing_receipt_count} passing)`);
    out.push(`- Custodians: ${custodianPhrase(a)}${a.single_custodian ? ' (single-custodian)' : ''}`);
    out.push(`- Stale: ${a.stale ? `yes (${a.stale_reason})` : 'no'}`);
    out.push(`- Recent change: ${a.recent_changed_lines} line(s)${a.unquizzed_change ? ' (no receipts)' : ''}`);
    out.push('- Principles:');
    for (const p of PRINCIPLES) out.push(`  - ${p}: ${principleCell(a.principles[p]!)}`);
    out.push('');
  }
  return out;
}

/** Default CLI output. Risk by area, never a ranking of people. */
export function renderMapMarkdown(report: MapReport): string {
  const t = report.thresholds;
  const out: string[] = [
    '# QuizMe map',
    '',
    'Committed receipts only. A receipt shows a quiz was taken on a diff, not who answered.',
    'This is risk by area, not a ranking of people.',
    '',
    `Thresholds: min score ${pct(t.min_score)}, min questions ${t.min_questions}, ` +
      `recent window ${t.since_days} days, meaningful change ${t.min_changed_lines} lines, area depth ${t.area_depth}.`,
    t.skip_paths.length ? `Skipped paths: ${t.skip_paths.join(', ')}.` : 'Skipped paths: none.',
    '',
  ];
  for (const repo of report.repos) {
    out.push(...renderRepoMarkdown(repo));
  }
  return out.join('\n').replace(/\n+$/, '\n');
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderRepoHtml(repo: RepoMap): string {
  const rows = repo.areas
    .map((a) => {
      const principles = PRINCIPLES.map((p) => `<td>${esc(principleCell(a.principles[p]!))}</td>`).join('');
      return (
        `<tr><td>${esc(a.id)}</td><td>${esc(riskLine(a))}</td><td>${a.custodian_count}</td>` +
        `<td>${a.stale ? 'yes' : 'no'}</td><td>${a.recent_changed_lines}</td>${principles}</tr>`
      );
    })
    .join('\n');
  const principleHeads = PRINCIPLES.map((p) => `<th>${esc(p)}</th>`).join('');
  return (
    `<section><h2>${esc(repo.name)}</h2>` +
    `<p>Path <code>${esc(repo.path)}</code>, HEAD <code>${esc(repo.head_sha.slice(0, 12))}</code>, ` +
    `${repo.receipt_count} receipt(s), areas from ${repo.area_source === 'context-bank' ? 'the context bank' : 'directories'}.</p>` +
    `<table><thead><tr><th>Area</th><th>Risk</th><th>Custodians</th><th>Stale</th><th>Recent lines</th>${principleHeads}</tr></thead>` +
    `<tbody>\n${rows}\n</tbody></table></section>`
  );
}

/** Single self-contained HTML file: no server, no external assets. */
export function renderMapHtml(report: MapReport): string {
  const t = report.thresholds;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>QuizMe map</title>
<style>
  body { font: 15px/1.45 system-ui, sans-serif; margin: 2rem; color: #1a1a1a; }
  h1, h2 { font-weight: 600; }
  table { border-collapse: collapse; width: 100%; margin: 1rem 0 2rem; }
  th, td { border: 1px solid #ccc; padding: 0.35rem 0.5rem; text-align: left; vertical-align: top; }
  th { background: #f4f4f4; }
  .note { color: #444; max-width: 52rem; }
</style>
</head>
<body>
<h1>QuizMe map</h1>
<p class="note">Committed receipts only. A receipt shows a quiz was taken on a diff, not who answered.
This is risk by area, not a ranking of people.</p>
<p class="note">Thresholds: min score ${pct(t.min_score)}, min questions ${t.min_questions},
recent window ${t.since_days} days, meaningful change ${t.min_changed_lines} lines, area depth ${t.area_depth}.</p>
${report.repos.map(renderRepoHtml).join('\n')}
</body>
</html>
`;
}
