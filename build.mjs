// Bundles the CLI and the GitHub Action into dist/, or the tests into .test-build/ (--tests).
import { build } from 'esbuild';
import { readdirSync } from 'node:fs';

const common = { bundle: true, platform: 'node', target: 'node20', format: 'cjs', logLevel: 'info' };

if (process.argv.includes('--tests')) {
  const entryPoints = readdirSync('src').filter((f) => f.endsWith('.test.ts')).map((f) => `src/${f}`);
  await build({ ...common, entryPoints, outdir: '.test-build', outExtension: { '.js': '.test.js' } });
} else {
  await build({
    ...common,
    entryPoints: { cli: 'src/cli.ts' },
    outdir: 'dist',
    banner: { js: '#!/usr/bin/env node' },
  });
  await build({ ...common, entryPoints: { action: 'src/action.ts' }, outdir: 'dist' });
}
