import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { matchesAny } from './glob';
import { computeQuestionScore } from './score';
import { PRINCIPLES, type Receipt } from './types';
import { validateReceipt } from './verify';

export const MAP_SCHEMA_VERSION = 1;

export type PrincipleStatus = 'strengthened' | 'weak' | 'untested';
export type AreaSource = 'context-bank' | 'directories';
export type AreaKind = 'concept' | 'directory';

export interface MapConfig {
  minScore: number;
  minQuestions: number;
  sinceDays: number;
  minChangedLines: number;
  areaDepth: number;
  receiptDir: string;
  head: string;
  /** Glob patterns. Matching files are left out of areas, receipts, stale checks, and recent change. */
  skipPaths: string[];
}

/** Generated, vendored, and QuizMe metadata. Override with `--skip-paths`. */
export const DEFAULT_MAP_SKIP_PATHS = ['.quizme/**', 'dist/**', 'node_modules/**', 'vendor/**', 'build/**', 'coverage/**'];

export const DEFAULT_MAP_CONFIG: MapConfig = {
  minScore: 0.7,
  minQuestions: 3,
  sinceDays: 90,
  minChangedLines: 20,
  areaDepth: 1,
  receiptDir: '.quizme/receipts',
  head: 'HEAD',
  skipPaths: DEFAULT_MAP_SKIP_PATHS,
};

export interface PrincipleCoverage {
  status: PrincipleStatus;
  questions: number;
  /** Mean of recomputed question scores, or null when untested. */
  score: number | null;
}

export interface AreaMap {
  id: string;
  title: string;
  kind: AreaKind;
  files: string[];
  receipt_count: number;
  passing_receipt_count: number;
  /** Distinct receipt `user` values with a passing score on a receipt that touched this area. Count only. */
  custodian_count: number;
  single_custodian: boolean;
  stale: boolean;
  stale_reason: 'files_changed' | 'code_sha_missing' | null;
  unquizzed_change: boolean;
  recent_changed_lines: number;
  newest_receipt_at: string | null;
  newest_code_sha: string | null;
  principles: Record<string, PrincipleCoverage>;
  /** Short risk phrases, never names. Example: "1 custodian", "security-boundaries untested". */
  risks: string[];
}

export interface RepoMap {
  path: string;
  name: string;
  head_sha: string;
  area_source: AreaSource;
  receipt_count: number;
  skipped_invalid_receipts: number;
  areas: AreaMap[];
}

export interface MapReport {
  schema_version: typeof MAP_SCHEMA_VERSION;
  generated_at: string;
  thresholds: {
    min_score: number;
    min_questions: number;
    since_days: number;
    min_changed_lines: number;
    area_depth: number;
    skip_paths: string[];
  };
  repos: RepoMap[];
}

export interface LoadedMapReceipt {
  receipt: Receipt;
  file: string;
  score: number;
  passing: boolean;
}

interface AreaDef {
  id: string;
  title: string;
  kind: AreaKind;
  files: string[];
}

const EPS = 1e-9;

function skipped(file: string, skipPaths: string[]): boolean {
  return matchesAny(norm(file), skipPaths);
}

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, { cwd, maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'pipe'] })
    .toString('utf8')
    .trim();
}

function tryGit(args: string[], cwd: string): string | null {
  try {
    return git(args, cwd);
  } catch {
    return null;
  }
}

function norm(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '');
}

function mean(ns: number[]): number {
  return ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : 0;
}

function receiptScore(r: Receipt): number {
  const scores = r.questions.map((q) => computeQuestionScore(q.rubric_hit ?? [], q.hints ?? []));
  return mean(scores);
}

function isPassing(r: Receipt, score: number, config: MapConfig): boolean {
  return r.questions.length >= config.minQuestions && score + EPS >= config.minScore;
}

/** Minimal frontmatter reader for context-bank notes. No YAML dependency. */
export function parseContextNote(text: string): { id?: string; title?: string; files: string[] } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return { files: [] };
  const body = m[1]!;
  const id = /^id:\s*(.+)$/m.exec(body)?.[1]?.trim();
  const title = /^title:\s*(.+)$/m.exec(body)?.[1]?.trim();
  const files: string[] = [];
  const inline = /^files:\s*\[(.*)\]\s*$/m.exec(body);
  if (inline) {
    for (const part of inline[1]!.split(',')) {
      const f = part.trim().replace(/^['"]|['"]$/g, '');
      if (f) files.push(norm(f));
    }
  } else {
    const block = /^files:\s*$/m.exec(body);
    if (block) {
      const after = body.slice(block.index + block[0].length);
      for (const line of after.split(/\r?\n/)) {
        const item = /^\s*-\s+(.+)$/.exec(line);
        if (item) files.push(norm(item[1]!.trim().replace(/^['"]|['"]$/g, '')));
        else if (line.trim() && !/^\s/.test(line)) break;
      }
    }
  }
  return { id, title, files };
}

export function directoryAreaId(file: string, depth: number): string {
  const parts = norm(file).split('/').filter(Boolean);
  if (parts.length <= 1) return '(root)';
  return parts.slice(0, Math.min(depth, parts.length - 1)).join('/');
}

function fileInArea(file: string, area: AreaDef): boolean {
  const f = norm(file);
  if (area.kind === 'concept') return area.files.includes(f);
  if (area.id === '(root)') return !f.includes('/');
  return f === area.id || f.startsWith(`${area.id}/`);
}

function receiptTouches(receipt: Receipt, area: AreaDef, skipPaths: string[]): boolean {
  return (receipt.changed_files ?? []).some((f) => !skipped(f, skipPaths) && fileInArea(f, area));
}

export function loadContextAreas(repo: string, skipPaths: string[] = DEFAULT_MAP_SKIP_PATHS): AreaDef[] {
  const dir = join(repo, '.quizme/context');
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  const areas: AreaDef[] = [];
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.md') && n !== 'index.md').sort()) {
    const parsed = parseContextNote(readFileSync(join(dir, name), 'utf8'));
    const files = parsed.files.filter((f) => !skipped(f, skipPaths));
    if (!files.length) continue;
    const id = parsed.id || name.replace(/\.md$/, '');
    areas.push({ id, title: parsed.title || id, kind: 'concept', files });
  }
  return areas;
}

function trackedFiles(repo: string, skipPaths: string[]): string[] {
  const out = tryGit(['ls-files', '-z'], repo);
  if (out === null) throw new Error(`${repo} is not a git repository (or git ls-files failed)`);
  return out
    .split('\0')
    .filter(Boolean)
    .map(norm)
    .filter((f) => !skipped(f, skipPaths));
}

function directoryAreas(files: string[], depth: number, covered: Set<string>): AreaDef[] {
  const groups = new Map<string, string[]>();
  for (const f of files) {
    if (covered.has(f)) continue;
    const id = directoryAreaId(f, depth);
    const list = groups.get(id) ?? [];
    list.push(f);
    groups.set(id, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, areaFiles]) => ({ id, title: id, kind: 'directory' as const, files: areaFiles.sort() }));
}

export function deriveAreas(
  repo: string,
  depth: number,
  skipPaths: string[] = DEFAULT_MAP_SKIP_PATHS,
): { source: AreaSource; areas: AreaDef[] } {
  const tracked = trackedFiles(repo, skipPaths);
  const concepts = loadContextAreas(repo, skipPaths);
  if (concepts.length === 0) {
    return { source: 'directories', areas: directoryAreas(tracked, depth, new Set()) };
  }
  const covered = new Set(concepts.flatMap((c) => c.files));
  const leftover = directoryAreas(tracked, depth, covered);
  return { source: 'context-bank', areas: [...concepts, ...leftover] };
}

export function loadReceipts(dir: string, config: MapConfig): { loaded: LoadedMapReceipt[]; skipped: number } {
  if (!existsSync(dir)) return { loaded: [], skipped: 0 };
  const loaded: LoadedMapReceipt[] = [];
  let skipped = 0;
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    } catch {
      skipped += 1;
      continue;
    }
    const problems = validateReceipt(parsed);
    const rec = parsed as Receipt;
    if (problems.length > 0 || !Array.isArray(rec.changed_files) || !rec.changed_files.every((x) => typeof x === 'string')) {
      skipped += 1;
      continue;
    }
    rec.changed_files = rec.changed_files.map(norm);
    const score = receiptScore(rec);
    loaded.push({ receipt: rec, file: f, score, passing: isPassing(rec, score, config) });
  }
  return { loaded, skipped };
}

function commitExists(repo: string, sha: string): boolean {
  return tryGit(['cat-file', '-e', `${sha}^{commit}`], repo) !== null;
}

function filesChangedSinceSha(repo: string, sha: string, head: string, skipPaths: string[]): string[] | null {
  const out = tryGit(['diff', '--name-only', '-z', '--no-renames', sha, head, '--', '.', ':!.quizme'], repo);
  if (out === null) return null;
  return out
    .split('\0')
    .filter(Boolean)
    .map(norm)
    .filter((f) => !skipped(f, skipPaths));
}

function filesChangedSinceDate(repo: string, iso: string, head: string, skipPaths: string[]): string[] {
  const out = tryGit(
    ['log', `--since=${iso}`, '--name-only', '--pretty=format:', '--no-renames', head, '--', '.', ':!.quizme'],
    repo,
  );
  if (!out) return [];
  return [...new Set(out.split(/\r?\n/).filter(Boolean).map(norm).filter((f) => !skipped(f, skipPaths)))];
}

function recentLineCounts(repo: string, head: string, sinceDays: number, skipPaths: string[]): Record<string, number> {
  const out = tryGit(
    [
      'log',
      `--since=${sinceDays}.days`,
      '--numstat',
      '--pretty=format:',
      '--no-renames',
      head,
      '--',
      '.',
      ':!.quizme',
    ],
    repo,
  );
  const counts: Record<string, number> = {};
  if (!out) return counts;
  for (const line of out.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [add, del, ...path] = line.split('\t');
    const file = norm(path.join('\t'));
    if (!file || skipped(file, skipPaths)) continue;
    const n = (Number(add) || 0) + (Number(del) || 0);
    counts[file] = (counts[file] ?? 0) + n;
  }
  return counts;
}

function emptyPrinciples(): Record<string, PrincipleCoverage> {
  const principles: Record<string, PrincipleCoverage> = {};
  for (const p of PRINCIPLES) principles[p] = { status: 'untested', questions: 0, score: null };
  return principles;
}

function classifyPrinciples(receipts: Receipt[], minScore: number): Record<string, PrincipleCoverage> {
  const acc: Record<string, number[]> = {};
  for (const p of PRINCIPLES) acc[p] = [];
  for (const r of receipts) {
    for (const q of r.questions) {
      const score = computeQuestionScore(q.rubric_hit ?? [], q.hints ?? []);
      for (const tag of new Set(q.principles ?? [])) {
        if ((PRINCIPLES as readonly string[]).includes(tag)) acc[tag]!.push(score);
      }
    }
  }
  const principles = emptyPrinciples();
  for (const p of PRINCIPLES) {
    const scores = acc[p]!;
    if (scores.length === 0) continue;
    const score = mean(scores);
    principles[p] = {
      status: score + EPS >= minScore ? 'strengthened' : 'weak',
      questions: scores.length,
      score,
    };
  }
  return principles;
}

function areaRisks(a: Omit<AreaMap, 'risks'>): string[] {
  const risks: string[] = [];
  if (a.unquizzed_change) risks.push('no receipts, recent change');
  else if (a.receipt_count === 0) risks.push('no receipts');
  if (a.receipt_count > 0 && a.custodian_count === 0) risks.push('receipts present, 0 custodians');
  if (a.single_custodian) risks.push('1 custodian');
  if (a.stale) risks.push('stale');
  for (const p of PRINCIPLES) {
    const st = a.principles[p]!.status;
    if (st === 'untested' && a.receipt_count > 0) risks.push(`${p} untested`);
    if (st === 'weak') risks.push(`${p} weak`);
  }
  return risks;
}

function riskRank(a: AreaMap): number {
  if (a.unquizzed_change) return 0;
  if (a.single_custodian) return 1;
  if (a.stale) return 2;
  if (a.custodian_count === 0 && a.receipt_count > 0) return 3;
  if (Object.values(a.principles).some((p) => p.status === 'weak')) return 4;
  if (a.receipt_count > 0 && Object.values(a.principles).some((p) => p.status === 'untested')) return 5;
  return 6;
}

function newestReceipt(items: LoadedMapReceipt[]): LoadedMapReceipt | undefined {
  return [...items].sort((a, b) => String(b.receipt.created_at).localeCompare(String(a.receipt.created_at)))[0];
}

export function mapRepo(repoPath: string, config: MapConfig = DEFAULT_MAP_CONFIG): RepoMap {
  const repo = resolve(repoPath);
  if (!existsSync(repo) || !statSync(repo).isDirectory()) throw new Error(`Not a directory: ${repoPath}`);
  const headSha = tryGit(['rev-parse', '--verify', `${config.head}^{commit}`], repo);
  if (!headSha) throw new Error(`${repoPath} is not a git repository (or ${config.head} is missing)`);

  const { source, areas: defs } = deriveAreas(repo, config.areaDepth, config.skipPaths);
  const { loaded, skipped } = loadReceipts(join(repo, config.receiptDir), config);
  const recent = recentLineCounts(repo, config.head, config.sinceDays, config.skipPaths);

  const areas: AreaMap[] = defs.map((def) => {
    const touching = loaded.filter((x) => receiptTouches(x.receipt, def, config.skipPaths));
    const passing = touching.filter((x) => x.passing);
    const custodians = new Set(passing.map((x) => x.receipt.user));
    const newest = newestReceipt(touching);
    const principles = classifyPrinciples(
      touching.map((x) => x.receipt),
      config.minScore,
    );

    let recentLines = 0;
    for (const [file, n] of Object.entries(recent)) {
      if (fileInArea(file, def)) recentLines += n;
    }

    let stale = false;
    let staleReason: AreaMap['stale_reason'] = null;
    if (newest) {
      const sha = newest.receipt.code_sha;
      let changed: string[] | null = null;
      if (commitExists(repo, sha)) changed = filesChangedSinceSha(repo, sha, config.head, config.skipPaths);
      if (changed === null) {
        changed = filesChangedSinceDate(repo, newest.receipt.created_at, config.head, config.skipPaths);
        if (changed.some((f) => fileInArea(f, def))) {
          stale = true;
          staleReason = 'code_sha_missing';
        }
      } else if (changed.some((f) => fileInArea(f, def))) {
        stale = true;
        staleReason = 'files_changed';
      }
    }

    const unquizzed = touching.length === 0 && recentLines >= config.minChangedLines;
    const row: Omit<AreaMap, 'risks'> = {
      id: def.id,
      title: def.title,
      kind: def.kind,
      files: def.files,
      receipt_count: touching.length,
      passing_receipt_count: passing.length,
      custodian_count: custodians.size,
      single_custodian: custodians.size === 1,
      stale,
      stale_reason: staleReason,
      unquizzed_change: unquizzed,
      recent_changed_lines: recentLines,
      newest_receipt_at: newest?.receipt.created_at ?? null,
      newest_code_sha: newest?.receipt.code_sha ?? null,
      principles,
    };
    return { ...row, risks: areaRisks(row) };
  });

  areas.sort((a, b) => riskRank(a) - riskRank(b) || a.id.localeCompare(b.id));

  return {
    path: repoPath,
    name: basename(repo) || repo,
    head_sha: headSha,
    area_source: source,
    receipt_count: loaded.length,
    skipped_invalid_receipts: skipped,
    areas,
  };
}

export function buildMap(repoPaths: string[], config: MapConfig = DEFAULT_MAP_CONFIG, now = new Date()): MapReport {
  const paths = repoPaths.length ? repoPaths : ['.'];
  return {
    schema_version: MAP_SCHEMA_VERSION,
    generated_at: now.toISOString(),
    thresholds: {
      min_score: config.minScore,
      min_questions: config.minQuestions,
      since_days: config.sinceDays,
      min_changed_lines: config.minChangedLines,
      area_depth: config.areaDepth,
      skip_paths: config.skipPaths,
    },
    repos: paths.map((p) => mapRepo(p, config)),
  };
}
