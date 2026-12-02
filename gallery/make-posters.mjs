// Renders every example map in gallery/maps with `zullumap render --poster` and saves its poster.jpg next to its
// map.json (committed; the site build uses them for the home page tiles and as each map page's poster).
// Usage: npm run posters   (needs the recording browser; the first run sets it up)
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const maps = join(root, 'gallery/maps');
const only = process.argv.slice(2);
for (const slug of readdirSync(maps).filter(s => existsSync(join(maps, s, 'map.json')) && (!only.length || only.includes(s)))) {
  const m = JSON.parse(readFileSync(join(maps, slug, 'map.json'), 'utf8'));
  const work = mkdtempSync(join(tmpdir(), `zm-poster-${slug}-`));
  const options = join(work, 'options.json');
  writeFileSync(options, JSON.stringify(m.options ?? {}));
  const args = [join(root, 'packages/cli/bin/zullumap.js'), 'render', m.template, '--template-dir', join(root, 'templates', m.template),
    '--data', resolve(maps, slug, m.data), '--title', m.title, '--options', options, '--out', join(work, 'map'), '--no-open', '--poster'];
  for (const [slot, column] of Object.entries(m.mapping)) args.push('--map', `${slot}=${column}`);
  if (m.credit) args.push('--credit', m.credit);
  execFileSync(process.execPath, args, { stdio: ['ignore', 'ignore', 'inherit'] });
  copyFileSync(join(work, 'map', 'poster.jpg'), join(maps, slug, 'poster.jpg'));
  console.log(`poster: gallery/maps/${slug}/poster.jpg`);
}
