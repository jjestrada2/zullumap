import { describe, expect, test } from 'vitest';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../src/build';

const TEMPLATES = fileURLToPath(new URL('../../../templates', import.meta.url));
const MAPS = fileURLToPath(new URL('../../../gallery/maps', import.meta.url));
const assets = { bootstrap: '/*boot*/', runtime: '/*runtime*/', client: '/*client*/', demo: '/*demo*/', home: '/*home*/' };
const HOST = 'https://jjestrada2.github.io/zullumap';
const build = (o = {}) => {
  const outDir = mkdtempSync(join(tmpdir(), 'zm-home-'));
  buildSite({ templatesDir: TEMPLATES, mapsDir: MAPS, outDir, base: '/zullumap', host: HOST, assets, ...o });
  return { outDir, read: (f: string) => readFileSync(join(outDir, f), 'utf8') };
};

describe('example maps (gallery/maps)', () => {
  test('each becomes a real map page with recipe.json, a demo for embedding and its poster', () => {
    const { outDir, read } = build();
    for (const slug of ['bogota-estratos', 'bogota-density', 'world-population', 'world-gdp']) {
      for (const f of ['index.html', 'recipe.json', 'demo.html']) expect(existsSync(join(outDir, 'maps', slug, f)), `${slug}/${f}`).toBe(true);
    }
    const recipe = JSON.parse(read('maps/bogota-estratos/recipe.json'));
    expect(recipe.link).toBe(`${HOST}/t/risograph-choropleth@1.0.0#r=0;mn;c3;h0.03`);
    expect(recipe.dataCredit).toBe('Data: Secretaría Distrital de Planeación via IDECA, CC BY 4.0');
  });

  test('a committed poster becomes the page poster and the tile image', () => {
    const maps = mkdtempSync(join(tmpdir(), 'zm-maps-'));
    cpSync(join(MAPS, 'world-population'), join(maps, 'world-population'), { recursive: true });
    const m = JSON.parse(readFileSync(join(maps, 'world-population', 'map.json'), 'utf8'));
    m.data = join(MAPS, 'world-population', m.data);
    writeFileSync(join(maps, 'world-population', 'map.json'), JSON.stringify(m));
    writeFileSync(join(maps, 'world-population', 'poster.jpg'), Buffer.from('/9j/AAAA', 'base64'));
    const { read } = build({ mapsDir: maps });
    expect(read('maps/world-population/index.html')).toContain('<!--zm-poster--><img src="data:image/jpeg;base64,/9j/AAAA"');
    expect(read('index.html')).toMatch(/<img[^>]+src="maps\/world-population\/poster\.jpg"/);
  });

  test('a map.json with a mistake stops the build and names the map', () => {
    const maps = mkdtempSync(join(tmpdir(), 'zm-maps-'));
    mkdirSync(join(maps, 'broken'));
    writeFileSync(join(maps, 'broken', 'map.json'), JSON.stringify({ title: 'x', template: 'nope', data: 'd.geojson', mapping: {} }));
    expect(() => build({ mapsDir: maps })).toThrow(/gallery map "broken"/);
  });
});

describe('home page (the approved template-page mockup, variant B)', () => {
  test('top bar: wordmark and only links that lead somewhere', () => {
    const html = build().read('index.html');
    const bar = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
    expect(bar).toContain('>zullumap<');
    expect([...bar.matchAll(/<a [^>]*>([^<]+)<\/a>/g)].map(m => m[1])).toEqual(['zullumap', 'Templates', 'How it works', 'GitHub']);
    expect(bar).toContain('href="https://github.com/jjestrada2/zullumap"');
  });

  test('hero: the featured map, live, with its remix choices, and one "Remix this map" button', () => {
    const html = build().read('index.html');
    expect(html).toMatch(/<iframe[^>]+data-demo="maps\/bogota-estratos\/demo\.html#r=0;mn;c3;h0\.03"/);
    expect(html.match(/Remix this map/g)).toHaveLength(1);
  });

  test('then how to remix, what the data needs, community maps and templates, in that order', () => {
    const html = build().read('index.html');
    const main = html.slice(html.indexOf('<main'));
    const order = ['<iframe', '<h2 id="how-title" tabindex="-1">How to remix<', '<h2 id="needs-title">What your data needs<', '<h2 id="maps-title">Community maps<', '<h2 id="templates-title">Templates<'];
    const at = order.map(s => main.indexOf(s));
    expect(at.every(i => i >= 0), JSON.stringify(at)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  test('the remix command uses the featured map link', () => {
    expect(build().read('index.html')).toContain(`npx zullumap remix ${HOST}/t/risograph-choropleth@1.0.0#r=0;mn;c3;h0.03`);
  });

  test('community maps: one tile per example map, linking to its live page', () => {
    const html = build().read('index.html');
    for (const [slug, title] of [['bogota-estratos', 'Bogotá blocks by estrato'], ['bogota-density', 'Bogotá density by localidad, 2020'], ['world-population', 'World population'], ['world-gdp', 'GDP per person']]) {
      expect(html).toMatch(new RegExp(`<a[^>]+href="maps/${slug}/"[\\s\\S]*?${title}`));
    }
  });

  test('credits every data source (CC BY needs it)', () => {
    const html = build().read('index.html');
    const foot = html.slice(html.indexOf('<footer'));
    expect(foot).toContain('Data: Secretaría Distrital de Planeación via IDECA, CC BY 4.0');
    expect(foot).toContain('Data: Natural Earth (public domain)');
    expect(foot).toContain('OpenStreetMap');
  });
});
