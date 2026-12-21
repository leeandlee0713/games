// astra_cli.ts 를 esbuild 로 Node 번들 후 실행: node tools/astra/run.mjs <command> [...args]
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const out = resolve('tools/astra/out/astra_cli.mjs');
await build({
  entryPoints: [resolve('tools/astra/astra_cli.ts')],
  outfile: out,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  logLevel: 'warning',
});
const r = spawnSync(process.execPath, [out, ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(r.status ?? 1);
