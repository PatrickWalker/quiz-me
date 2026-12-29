import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeDiffHash, resolveMergeBase, resolveSha, staleBaseWarning } from './diff';
import { runGate } from './gate';
import { installHook } from './hook';
import { buildReceipt, writeReceipt } from './receipt';
import { renderSummaryMarkdown } from './summary';
import { DEFAULT_CONFIG, type GateConfig, type Mode } from './types';
import { verifyReceipt } from './verify';

const USAGE = `quizme-gate hash --base <ref>
quizme-gate receipt --base <ref> --questions <file|-> [--user <email>] [--branch <name>] [--receipt-dir .quizme/receipts]
quizme-gate verify --base <sha> --head <sha> [--min-score 0.7] [--min-questions 3] [--min-lines 0]
                   [--mode advisory|required] [--receipt-dir .quizme/receipts]
                   [--skip-paths ".quizme/**,*.md"] [--branch <name>] [--json]
quizme-gate install-hook [--force]     install a pre-push hook that checks for a fresh receipt
quizme-gate pre-push [--base <ref>]    what the hook runs (set QUIZME_SKIP=1 to bypass)`;

function parseFlags(argv: string[]): Record<string, string> {
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith('--')) throw new Error(`Unexpected argument: ${a}`);
    const key = a.slice(2);
    if (key === 'json' || key === 'force') flags[key] = 'true';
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
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number`);
  return n;
}

const git = (...args: string[]) => execFileSync('git', args, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
const tryGit = (...args: string[]) => {
  try {
    return git(...args);
  } catch {
    return '';
  }
};

function warnIfDirty() {
  if (tryGit('status', '--porcelain', '--untracked-files=no')) {
    console.error('warning: uncommitted changes are not part of the hash; commit them first.');
  }
}

function configFrom(flags: Record<string, string>, env: NodeJS.ProcessEnv = {}): GateConfig {
  const mode = (flags.mode ?? DEFAULT_CONFIG.mode) as Mode;
  if (mode !== 'advisory' && mode !== 'required') throw new Error('--mode must be advisory or required');
  return {
    minScore: num(flags['min-score'] ?? env.QUIZME_MIN_SCORE, DEFAULT_CONFIG.minScore, 'min-score'),
    minQuestions: num(flags['min-questions'] ?? env.QUIZME_MIN_QUESTIONS, DEFAULT_CONFIG.minQuestions, 'min-questions'),
    minChangedLines: num(flags['min-lines'] ?? env.QUIZME_MIN_LINES, DEFAULT_CONFIG.minChangedLines, 'min-lines'),
    mode,
    skipPaths: flags['skip-paths'] ? flags['skip-paths'].split(',') : DEFAULT_CONFIG.skipPaths,
  };
}

const isBlocking = (s: string) => s === 'fail' || s === 'stale' || s === 'missing';

function defaultBaseRef(): string {
  const remote = tryGit('symbolic-ref', '--short', 'refs/remotes/origin/HEAD');
  if (remote) return remote;
  return tryGit('rev-parse', '--verify', '--quiet', 'origin/main') ? 'origin/main' : 'main';
}

function main(argv: string[]): number {
  const [cmd, ...rest] = argv;
  const flags = ['hash', 'receipt', 'verify', 'install-hook', 'pre-push'].includes(cmd ?? '') ? parseFlags(rest) : {};

  switch (cmd) {
    case 'hash': {
      const head = resolveSha('HEAD');
      const baseSha = resolveMergeBase(need(flags, 'base'), head);
      const { diffHash, changedFiles } = computeDiffHash(baseSha, head);
      warnIfDirty();
      console.log(JSON.stringify({ base_sha: baseSha, code_sha: head, diff_hash: diffHash, changed_files: changedFiles }, null, 2));
      return 0;
    }

    case 'receipt': {
      const baseRef = need(flags, 'base');
      const src = need(flags, 'questions');
      const drift = staleBaseWarning(baseRef);
      if (drift) console.error(drift);
      const questions = JSON.parse(readFileSync(src === '-' ? 0 : src, 'utf8')) as unknown;
      const head = resolveSha('HEAD');
      const baseSha = resolveMergeBase(baseRef, head);
      const diff = computeDiffHash(baseSha, head);
      warnIfDirty();
      const receipt = buildReceipt({
        questions,
        user: flags.user ?? tryGit('config', 'user.email'),
        branch: flags.branch ?? tryGit('rev-parse', '--abbrev-ref', 'HEAD'),
        baseRef,
        baseSha,
        codeSha: head,
        diffHash: diff.diffHash,
        changedFiles: diff.changedFiles,
      });
      const path = writeReceipt(flags['receipt-dir'] ?? '.quizme/receipts', receipt);
      const r = verifyReceipt(receipt, diff, configFrom(flags));
      console.log(`Wrote ${path}`);
      console.log(`${r.questionCount} question(s), score ${Math.round(r.score * 100)}%, gate would say: ${r.status}`);
      console.log('Next: commit this file and push. It does not change the diff hash.');
      console.log('Only run this after the author has answered the questions themselves.');
      return 0;
    }

    case 'verify': {
      const config = configFrom(flags);
      const result = runGate({
        baseRef: need(flags, 'base'),
        headRef: need(flags, 'head'),
        branch: flags.branch,
        receiptDir: flags['receipt-dir'] ?? '.quizme/receipts',
        config,
      });
      console.log(flags.json ? JSON.stringify(result, null, 2) : renderSummaryMarkdown(result));
      return config.mode === 'required' && isBlocking(result.status) ? 1 : 0;
    }

    case 'install-hook': {
      const cli = join(__dirname, 'cli.js');
      console.log(`Installed ${installHook(process.cwd(), cli, flags.force === 'true')}`);
      console.log('It points at this copy of the CLI. Skip once with QUIZME_SKIP=1 git push.');
      return 0;
    }

    case 'pre-push': {
      const branch = tryGit('rev-parse', '--abbrev-ref', 'HEAD');
      const baseRef = flags.base ?? defaultBaseRef();
      if (!branch || branch === 'HEAD' || baseRef === branch || baseRef === `origin/${branch}`) return 0;
      const result = runGate({
        baseRef,
        headRef: 'HEAD',
        branch,
        receiptDir: flags['receipt-dir'] ?? '.quizme/receipts',
        config: configFrom({ ...flags, mode: 'required' }, process.env),
      });
      if (!isBlocking(result.status)) {
        console.error(`quizme-gate: ${result.status}`);
        return 0;
      }
      console.error(renderSummaryMarkdown(result));
      console.error('Push blocked by quizme-gate. To push anyway: QUIZME_SKIP=1 git push (or --no-verify).');
      return 1;
    }

    default:
      console.error(USAGE);
      return cmd === '--help' || cmd === 'help' ? 0 : 2;
  }
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error(`quizme-gate: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 2;
}
