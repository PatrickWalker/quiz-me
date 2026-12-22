import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export const HOOK_MARKER = '# quizme-gate pre-push hook';

const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export function hookScript(cliPath: string): string {
  const cli = cliPath.replace(/\\/g, '/');
  return `#!/bin/sh
${HOOK_MARKER} (installed by \`quizme-gate install-hook\`; delete this file to remove it)
# Skip once with: QUIZME_SKIP=1 git push   (or git push --no-verify)
[ -n "$QUIZME_SKIP" ] && exit 0
if [ ! -f ${sq(cli)} ]; then
  echo "quizme-gate: ${'$'}{0##*/} hook skipped, CLI not found at ${cli}" >&2
  exit 0
fi
exec node ${sq(cli)} pre-push
`;
}

/** Writes the pre-push hook (respecting core.hooksPath). Refuses to replace a hook that is not ours. */
export function installHook(cwd: string, cliPath: string, force = false): string {
  const rel = execFileSync('git', ['rev-parse', '--git-path', 'hooks/pre-push'], { cwd }).toString().trim();
  const path = resolve(cwd, rel);
  if (existsSync(path) && !force && !readFileSync(path, 'utf8').includes(HOOK_MARKER)) {
    throw new Error(`${path} already exists and is not a quizme-gate hook; use --force to replace it`);
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, hookScript(cliPath));
  chmodSync(path, 0o755);
  return path;
}
