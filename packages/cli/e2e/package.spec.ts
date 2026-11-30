import { expect, test } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
test.setTimeout(300_000);

// The package as npm users get it: packed, installed into an empty folder outside this repo (so nothing resolves
// from the repo's node_modules), with empty template and video-tool caches, so every first-run path runs.
test('the packed zullumap package renders and records a trailer when installed on its own', async () => {
  const work = mkdtempSync(join(tmpdir(), 'zm-npm-'));
  execFileSync('npm', ['pack', '--pack-destination', work], { cwd: join(root, 'packages/cli'), stdio: 'ignore' });
  const tgz = readdirSync(work).find(f => f.endsWith('.tgz'))!;
  writeFileSync(join(work, 'package.json'), '{"name":"user","private":true}');
  execFileSync('npm', ['install', '--no-audit', '--no-fund', `./${tgz}`], { cwd: work, stdio: 'ignore' });
  expect(readdirSync(join(work, 'node_modules')).sort()).toEqual(['.bin', '.package-lock.json', 'zullumap']); // no install-time dependencies
  copyFileSync(join(root, 'examples/bogota-grid.geojson'), join(work, 'grid.geojson'));

  const env = { ...process.env, ZULLUMAP_CACHE: join(work, 'cache'), ZULLUMAP_TOOLS: join(work, 'tools') };
  const zm = (...args: string[]) => spawnSync(join(work, 'node_modules/.bin/zullumap'), args, { cwd: work, env, encoding: 'utf8' });

  const render = zm('render', 'risograph-choropleth', '--template-dir', join(root, 'templates/risograph-choropleth'),
    '--data', 'grid.geojson', '--map', 'value=density', '--title', 'Packed', '--out', 'm', '--no-open');
  expect(render.status, render.stderr).toBe(0);

  const trailer = zm('trailer', 'm', '--duration', '1', '--fps', '10');
  expect(trailer.status, trailer.stderr).toBe(0);
  expect(trailer.stderr).toContain('Setting up video tools (one time');
  expect(existsSync(join(work, 'm/trailer.mp4'))).toBe(true);
});
