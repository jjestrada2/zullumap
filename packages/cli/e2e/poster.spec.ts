import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
test.setTimeout(120_000);

test('render --poster adds a picture of the opening view to the page and saves poster.jpg (eng re-review D17)', () => {
  const out = join(mkdtempSync(join(tmpdir(), 'zm-poster-')), 'm');
  const stdout = execFileSync(process.execPath, [join(root, 'packages/cli/bin/zullumap.js'), 'render', 'risograph-choropleth',
    '--template-dir', join(root, 'templates/risograph-choropleth'), '--data', join(root, 'examples/bogota-grid.geojson'),
    '--map', 'value=density', '--title', 'Poster', '--out', out, '--no-open', '--poster'], { encoding: 'utf8' });
  expect(stdout).toContain(`Saved the poster: ${join(out, 'poster.jpg')}`);
  expect(readFileSync(join(out, 'index.html'), 'utf8')).toMatch(/<!--zm-poster--><img src="data:image\/jpeg;base64,/);
  expect(existsSync(join(out, 'poster.jpg'))).toBe(true);
  const size = statSync(join(out, 'poster.jpg')).size;
  expect(size).toBeGreaterThan(10_000);
  expect(size).toBeLessThanOrEqual(200 * 1024);
});
