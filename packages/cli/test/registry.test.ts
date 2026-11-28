import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite } from '@zullumap/gallery/src/build';
import { resolveTemplate } from '../src/registry';

const TEMPLATES = fileURLToPath(new URL('../../../templates', import.meta.url));
const site = mkdtempSync(join(tmpdir(), 'zm-reg-site-'));
buildSite({ templatesDir: TEMPLATES, outDir: site, base: '', host: 'https://example.test', assets: { bootstrap: '', runtime: '', client: '', demo: '' } });

let server: Server, registry = '', tamper = false, down = false;
beforeAll(async () => {
  server = createServer((req, res) => {
    if (down) { req.socket.destroy(); return; }
    const file = join(site, decodeURIComponent(req.url!.split('?')[0]!));
    if (!existsSync(file)) { res.writeHead(404); res.end(); return; }
    let body = readFileSync(file);
    if (tamper && file.endsWith('overlay.html')) body = Buffer.concat([body, Buffer.from('<!-- changed -->')]);
    res.writeHead(200); res.end(body);
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  registry = `http://127.0.0.1:${(server.address() as { port: number }).port}/registry`;
});
afterAll(() => server.close());
beforeEach(() => { tamper = false; down = false; });

const cache = () => mkdtempSync(join(tmpdir(), 'zm-cache-'));

describe('resolveTemplate: templates come from the registry (eng review D10)', () => {
  test('downloads a pinned version, checks every checksum and caches it', async () => {
    const c = cache();
    const r = await resolveTemplate({ id: 'risograph-choropleth', version: '1.0.0' }, { registry, cacheDir: c });
    expect(r.ref).toEqual({ id: 'risograph-choropleth', version: '1.0.0' });
    expect(r.dir).toBe(join(c, 'risograph-choropleth', '1.0.0'));
    expect(JSON.parse(readFileSync(join(r.dir, 'manifest.json'), 'utf8')).id).toBe('risograph-choropleth');
  });

  test('a bare id resolves to the newest version', async () => {
    expect((await resolveTemplate({ id: 'risograph-choropleth', version: undefined }, { registry, cacheDir: cache() })).ref.version).toBe('1.0.0');
  });

  test('works offline from the cache once a version was downloaded', async () => {
    const c = cache();
    await resolveTemplate({ id: 'risograph-choropleth', version: '1.0.0' }, { registry, cacheDir: c });
    down = true;
    const r = await resolveTemplate({ id: 'risograph-choropleth', version: '1.0.0' }, { registry, cacheDir: c });
    expect(r.notes.join(' ')).toMatch(/offline|couldn't reach/i);
  });

  test('a missing version names the newest and offers --template', async () => {
    await expect(resolveTemplate({ id: 'risograph-choropleth', version: '9.9.9' }, { registry, cacheDir: cache() }))
      .rejects.toThrow('risograph-choropleth@9.9.9 is not in the template registry; the newest is 1.0.0. Use it with --template risograph-choropleth@1.0.0');
  });

  test('an unknown template lists the ones that exist', async () => {
    await expect(resolveTemplate({ id: 'neon-hexbins', version: undefined }, { registry, cacheDir: cache() }))
      .rejects.toThrow('There is no template "neon-hexbins" in the registry (templates: risograph-choropleth)');
  });

  test('a file that does not match its checksum is refused, and nothing is cached', async () => {
    const c = cache();
    tamper = true;
    await expect(resolveTemplate({ id: 'risograph-choropleth', version: '1.0.0' }, { registry, cacheDir: c })).rejects.toThrow(/overlay\.html .*checksum/);
    expect(existsSync(join(c, 'risograph-choropleth', '1.0.0', 'manifest.json'))).toBe(false);
  });

  test('a cached file that changed on disk is downloaded again', async () => {
    const c = cache();
    const r = await resolveTemplate({ id: 'risograph-choropleth', version: '1.0.0' }, { registry, cacheDir: c });
    writeFileSync(join(r.dir, 'overlay.html'), '<p>edited</p>');
    await resolveTemplate({ id: 'risograph-choropleth', version: '1.0.0' }, { registry, cacheDir: c });
    expect(readFileSync(join(r.dir, 'overlay.html'), 'utf8')).toContain('data-zm-region="legend"');
  });

  test('registry unreachable and nothing cached: says so and points to --template-dir', async () => {
    down = true;
    await expect(resolveTemplate({ id: 'risograph-choropleth', version: '1.0.0' }, { registry, cacheDir: cache() }))
      .rejects.toThrow(/Couldn't reach the template registry at .*--template-dir/);
  });
});

describe('render and remix without --template-dir', () => {
  const data = () => {
    const f = join(mkdtempSync(join(tmpdir(), 'zm-reg-data-')), 'd.geojson');
    writeFileSync(f, JSON.stringify({ type: 'FeatureCollection', features: [1, 2, 3, 4].map(v => ({ type: 'Feature', properties: { v }, geometry: { type: 'Polygon', coordinates: [[[v, 0], [v + 1, 0], [v + 1, 1], [v, 0]]] } })) }));
    return f;
  };
  async function run(argv: string[]) {
    const { main } = await import('../src/main');
    const out: string[] = [], err: string[] = [];
    process.env.ZULLUMAP_REGISTRY = registry;
    process.env.ZULLUMAP_CACHE = cache();
    const code = await main(argv, { out: s => out.push(s), err: s => err.push(s), open: () => {}, loadAssets: () => ({ bootstrap: '', runtime: { inline: '' } }), isTTY: false, progress: () => {} });
    return { code, out, err };
  }

  test('render fetches the template from the registry', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zm-reg-out-'));
    const r = await run(['render', 'risograph-choropleth', '--data', data(), '--map', 'value=v', '--title', 'T', '--out', join(dir, 'm')]);
    expect(r.err).toEqual([]);
    expect(r.code).toBe(0);
    expect(r.out.at(-1)).toBe('Remix link: https://jjestrada2.github.io/zullumap/t/risograph-choropleth@1.0.0#r=0');
  });

  test('remix from a remix link needs only the data, title and columns', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'zm-reg-out-'));
    const r = await run(['remix', 'https://jjestrada2.github.io/zullumap/t/risograph-choropleth@1.0.0#r=0;c3', '--data', data(), '--map', 'value=v', '--title', 'Mine', '--out', join(dir, 'm')]);
    expect(r.err).toEqual([]);
    expect(r.code).toBe(0);
  });

  test('remix of a version the registry no longer has offers --template', async () => {
    const r = await run(['remix', 'https://jjestrada2.github.io/zullumap/t/risograph-choropleth@2.0.0#r=0', '--data', data(), '--map', 'value=v', '--title', 'Mine', '--out', join(tmpdir(), 'x')]);
    expect(r.code).toBe(1);
    expect(r.err[0]).toContain('--template risograph-choropleth@1.0.0');
  });
});
