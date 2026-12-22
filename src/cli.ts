import { execFileSync } from 'node:child_process';
import { computeDiffHash, resolveMergeBase, resolveSha } from './diff';
import { runGate } from './gate';
import { renderSummaryMarkdown } from './summary';
import { DEFAULT_CONFIG, type Mode } from './types';

const USAGE = `quizme-gate hash --base <ref>
quizme-gate verify --base <sha> --head <sha> [--min-score 0.7] [--min-questions 3]
                   [--mode advisory|required] [--receipt-dir .quizme/receipts]
                   [--skip-paths ".quizme/**,*.md"] [--branch <name>] [--json]`;

function parseFlags(argv: string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith('--')) throw new Error(`Unexpected argument: ${a}`);
    const key = a.slice(2);
    if (key === 'json') flags[key] = 'true';
    else {
      const v = argv[++i];
      if (v === undefined) throw new Error(`Missing value for ${a}`);
      flags[key] = v;
    }
  }
  return flags;
}

function need(flags: Record<string, string>, k: string): string {
  const v = flags[k];
  if (!v) throw new Error(`--${k} is required`);
  return v;
}

function num(v: string | undefined, fallback: number, name: string): number {
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${name} must be a number`);
  return n;
}

function main(argv: string[]): number {
  const [cmd, ...rest] = argv;
  if (cmd !== 'hash' && cmd !== 'verify') {
    console.error(USAGE);
    return cmd === '--help' || cmd === 'help' ? 0 : 2;
  }
  const flags = parseFlags(rest);

  if (cmd === 'hash') {
    const head = resolveSha('HEAD');
    const baseSha = resolveMergeBase(need(flags, 'base'), head);
    const { diffHash, changedFiles } = computeDiffHash(baseSha, head);
    if (execFileSync('git', ['status', '--porcelain', '--untracked-files=no']).toString().trim()) {
      console.error('warning: uncommitted changes are not part of the hash; commit them first.');
    }
    console.log(JSON.stringify({ base_sha: baseSha, code_sha: head, diff_hash: diffHash, changed_files: changedFiles }, null, 2));
    return 0;
  }

  const mode = (flags.mode ?? DEFAULT_CONFIG.mode) as Mode;
  if (mode !== 'advisory' && mode !== 'required') throw new Error('--mode must be advisory or required');
  const result = runGate({
    baseRef: need(flags, 'base'),
    headRef: need(flags, 'head'),
    branch: flags.branch,
    receiptDir: flags['receipt-dir'] ?? '.quizme/receipts',
    config: {
      minScore: num(flags['min-score'], DEFAULT_CONFIG.minScore, 'min-score'),
      minQuestions: num(flags['min-questions'], DEFAULT_CONFIG.minQuestions, 'min-questions'),
      mode,
      skipPaths: flags['skip-paths'] ? flags['skip-paths'].split(',') : DEFAULT_CONFIG.skipPaths,
    },
  });
  console.log(flags.json ? JSON.stringify(result, null, 2) : renderSummaryMarkdown(result));
  const blocking = result.status === 'fail' || result.status === 'stale' || result.status === 'missing';
  return mode === 'required' && blocking ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error(`quizme-gate: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 2;
}
