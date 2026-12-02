import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { escapeHtml, manifestSchema, serializeJsonBlock, validateTemplate, type TemplateManifest } from '@zullumap/core';
import { pageHtml, withPoster } from '@zullumap/viewer/src/page';
import { render } from 'zullumap/src/render';
import { remixTexts } from '@zullumap/viewer/src/remix';

export interface SiteAssets {
  /** Viewer bootstrap and runtime (inlined into each demo page). */
  bootstrap: string;
  runtime: string;
  /** Template page script (state, copy, share, demo frame). */
  client: string;
  /** Demo page script: compiles the preview data with the link's choices in the browser. */
  demo: string;
  /** Home page script (demo frame, copy, share). */
  home?: string;
}

export interface SiteOptions {
  templatesDir: string;
  outDir: string;
  /** Path the site is served under, e.g. "/zullumap" for a GitHub Pages project site. */
  base: string;
  /** Gallery host in remix links, e.g. "https://jjestrada2.github.io/zullumap". */
  host: string;
  assets: SiteAssets;
  /** Example maps: one folder per map with map.json (and poster.jpg), e.g. gallery/maps. */
  mapsDir?: string;
}

/** gallery/maps/<slug>/map.json: an example map made with a template, shown on the home page. */
interface GalleryMap {
  slug: string; title: string; template: string; data: string; mapping: Record<string, string>;
  options: Record<string, unknown>; credit?: string; featured?: boolean; poster: string | null;
  /** Filled in by the build. */
  link?: string;
}

interface Template {
  dir: string;
  manifest: TemplateManifest;
  raw: { manifest: unknown; deck: unknown; overlay: string; basemap: Record<string, unknown> | null };
  preview: { name: string; title: string; mapping: Record<string, string>; data: unknown };
}

/**
 * Build the static site (design: Gallery): a pinned page per template version (`/t/<id>@<version>/`), a newest page
 * (`/t/<id>/`), a 404 page that sends missing versions to the newest, and the home page.
 */
export function buildSite(o: SiteOptions): void {
  const templates = readdirSync(o.templatesDir, { withFileTypes: true })
    .filter(d => d.isDirectory() && existsSync(join(o.templatesDir, d.name, 'manifest.json')))
    .map(d => loadTemplate(join(o.templatesDir, d.name), d.name));
  if (!templates.length) throw new Error(`No templates found in ${o.templatesDir}`);

  // One version per folder today; the registry (eng review D10) will materialize every tagged version here.
  const newest = new Map<string, Template>();
  for (const t of templates) {
    const prev = newest.get(t.manifest.id);
    if (!prev || compareSemver(t.manifest.version, prev.manifest.version) > 0) newest.set(t.manifest.id, t);
  }

  for (const t of templates) {
    const pinned = `${t.manifest.id}@${t.manifest.version}`;
    write(o.outDir, `t/${pinned}/demo.html`, demoHtml(t, o.assets));
    write(o.outDir, `t/${pinned}/index.html`, templatePageHtml(t, { demo: 'demo.html', base: o.base, host: o.host, client: o.assets.client }));
  }
  for (const [id, t] of newest) {
    write(o.outDir, `t/${id}/index.html`, templatePageHtml(t, { demo: `../${id}@${t.manifest.version}/demo.html`, base: o.base, host: o.host, client: o.assets.client }));
  }
  writeRegistry(o.outDir, templates, newest);
  const maps = o.mapsDir ? loadMaps(o.mapsDir, newest) : [];
  for (const m of maps) buildMap(m, newest.get(m.template)!, o);
  write(o.outDir, '404.html', notFoundHtml([...newest.keys()], o.base));
  write(o.outDir, 'index.html', homeHtml({ templates: [...newest.values()], maps, base: o.base, host: o.host, script: o.assets.home ?? '' }));
}

function loadMaps(dir: string, templates: Map<string, Template>): GalleryMap[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter(d => d.isDirectory() && existsSync(join(dir, d.name, 'map.json')))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(d => {
      const folder = join(dir, d.name);
      const fail = (msg: string): never => { throw new Error(`gallery map "${d.name}": ${msg}`); };
      let m: Record<string, unknown>;
      try { m = JSON.parse(readFileSync(join(folder, 'map.json'), 'utf8')) as Record<string, unknown>; } catch (e) { return fail(`map.json is not valid JSON (${(e as Error).message})`); }
      if (typeof m.title !== 'string' || !m.title) fail('needs a "title"');
      if (typeof m.template !== 'string' || !templates.has(m.template)) fail(`template "${String(m.template)}" isn't in templates/ (have: ${[...templates.keys()].join(', ')})`);
      const data = resolve(folder, String(m.data ?? ''));
      if (!m.data || !existsSync(data)) fail(`data file ${String(m.data)} not found`);
      if (!m.mapping || typeof m.mapping !== 'object') fail('needs a "mapping" of slot → column');
      const poster = existsSync(join(folder, 'poster.jpg')) ? join(folder, 'poster.jpg') : null;
      return {
        slug: d.name, title: m.title as string, template: m.template as string, data, mapping: m.mapping as Record<string, string>,
        options: (m.options ?? {}) as Record<string, unknown>, credit: m.credit as string | undefined, featured: Boolean(m.featured), poster,
      };
    });
}

/** An example map's page (made with the same `render` as the CLI, so it has recipe.json), its demo and its poster. */
function buildMap(m: GalleryMap, t: Template, o: SiteOptions) {
  const out = join(o.outDir, 'maps', m.slug);
  let result;
  try {
    result = render({
      template: { id: t.manifest.id, version: t.manifest.version }, templateDir: t.dir, data: m.data, mapping: m.mapping,
      title: m.title, out, recipe: true, choices: m.options, credit: m.credit,
    }, { bootstrap: o.assets.bootstrap, runtime: { inline: o.assets.runtime } });
  } catch (e) {
    throw new Error(`gallery map "${m.slug}": ${(e as Error).message}`);
  }
  m.link = result.link!;
  if (m.poster) {
    copyFileSync(m.poster, join(out, 'poster.jpg'));
    const dataUrl = `data:image/jpeg;base64,${readFileSync(m.poster).toString('base64')}`;
    writeFileSync(result.page, withPoster(readFileSync(result.page, 'utf8'), dataUrl));
  }
  write(o.outDir, `maps/${m.slug}/demo.html`, demoHtml(t, o.assets, {
    title: m.title, mapping: m.mapping, data: JSON.parse(readFileSync(m.data, 'utf8')), credit: m.credit,
  }));
}

function loadTemplate(dir: string, folder: string): Template {
  const json = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as unknown;
  const manifest = json('manifest.json');
  const deck = json('deck.json');
  const overlay = readFileSync(join(dir, 'overlay.html'), 'utf8');
  const check = validateTemplate({ manifest, deck, overlay });
  if (!check.ok) throw new Error(`Template ${folder} is invalid:\n- ${check.errors.join('\n- ')}`);
  if (!existsSync(join(dir, 'preview', 'preview.json'))) {
    throw new Error(`${folder} needs preview/preview.json (name, title, data file and column mapping) for its live demo`);
  }
  const p = json('preview/preview.json') as { name: string; title: string; data: string; mapping: Record<string, string> };
  return {
    dir,
    manifest: manifestSchema.parse(manifest),
    raw: { manifest, deck, overlay, basemap: existsSync(join(dir, 'basemap.json')) ? json('basemap.json') as Record<string, unknown> : null },
    preview: { name: p.name, title: p.title, mapping: p.mapping, data: json(join('preview', p.data)) },
  };
}

/** The live demo inside the template page's iframe: the viewer, fed by a script that compiles the preview in the browser. */
function demoHtml(t: Template, a: SiteAssets, map?: { title: string; mapping: Record<string, string>; data: unknown; credit?: string }): string {
  const shown = map ?? { title: t.preview.title, mapping: t.preview.mapping, data: t.preview.data };
  const data = { ...t.raw, ...shown };
  return pageHtml({
    title: shown.title, chrome: t.manifest.chrome, payload: null,
    beforeRuntime: `window.__zmTemplate=${serializeJsonBlock(data)};\n${a.demo}`,
  }, { bootstrap: a.bootstrap, runtime: { inline: a.runtime } });
}

const PURPOSE: Record<string, string> = { value: 'color', height: 'height', label: 'names' };
const GEOMETRY = { polygon: 'Polygons', point: 'Points', line: 'Lines' } as const;
const pct = (n: number) => `${Math.round(n * 100)}%`;
const or = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs.at(-1)}`);

function dataNeeds(m: TemplateManifest): string[] {
  return [
    `${GEOMETRY[m.geometry]} in GeoJSON (WGS84)`,
    ...Object.entries(m.slots).map(([name, s]) =>
      `A ${s.type === 'number' ? 'number' : 'text'} column for ${PURPOSE[name] ?? name} (${s.required ? 'required' : 'optional'})`),
  ];
}

function agentMayAdjust(m: TemplateManifest): string[] {
  const r = m.rules;
  const def = (v: number | undefined, f: (n: number) => string = String) => (v === undefined ? '' : ` (default ${f(v)})`);
  const lines = [`Class method: ${or(r.classMethods)}`, `Class count: ${r.classCount.min} to ${r.classCount.max}${def(r.classCount.default)}`];
  if (r.heightScale) lines.push(`Height: up to ${pct(r.heightScale.max)} of the map width${def(r.heightScale.default, pct)}`);
  lines.push(`Tilt: ${r.pitch.min}° to ${r.pitch.max}°${def(r.pitch.default, n => `${n}°`)}`);
  return lines;
}

function templatePageHtml(t: Template, o: { demo: string; base: string; host: string; client: string }): string {
  const m = t.manifest;
  const name = escapeHtml(t.preview.name);
  const defaultLink = `${o.host}/t/${m.id}@${m.version}#r=0`;
  const texts = remixTexts({ link: defaultLink, manifest: m });
  const config = { id: m.id, version: m.version, host: o.host, manifest: { geometry: m.geometry, slots: m.slots, rules: m.rules } };
  const li = (xs: string[]) => xs.map(x => `<li>${escapeHtml(x)}</li>`).join('');
  const copyBlock = (id: string, text: string) =>
    `<pre id="${id}">${escapeHtml(text)}</pre><p class="copy-row"><button type="button" class="copy" data-copy="${id}">Copy</button><span class="hint" role="status"></span></p>`;
  const communityCommand = `${texts.command} --data your-data.geojson --title "Your title"`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name}: a zullumap template</title>
<meta name="description" content="Remix this 3D map template with your own data.">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible+Next:wght@400;600&family=Familjen+Grotesk:wght@600&family=IBM+Plex+Mono&display=swap">
<style>${PAGE_CSS}</style>
</head>
<body>
<header class="bar"><a class="wordmark" href="${escapeHtml(o.base)}/">zullumap</a></header>
<main>
<section class="first" aria-label="Live demo of ${name}">
  <iframe id="zm-demo" title="Live 3D demo of ${name}" data-demo="${escapeHtml(o.demo)}"
    sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"></iframe>
  <noscript><p class="message">Turn on JavaScript to see the live 3D demo.</p></noscript>
  <p id="zm-message" class="message" role="status" hidden></p>
  <a id="zm-remix" class="primary" href="#remix">Remix this map</a>
</section>
<div class="column">
<section id="remix" aria-labelledby="remix-title">
  <h2 id="remix-title" tabindex="-1">Remix this map</h2>
  <p class="phone-note">Love this look? Remix it on your laptop: tap “Remix this map” above to send yourself the link.</p>
  <details id="remix-now" open>
    <summary>Remix now</summary>
    <ol class="steps">
      <li><h3>Get your data ready</h3><p id="zm-needs">${escapeHtml(texts.dataNeeds)}</p></li>
      <li><h3>Ask your agent</h3>${copyBlock('zm-prompt', texts.prompt)}</li>
      <li><h3>Or run it yourself</h3>${copyBlock('zm-command', texts.command)}</li>
    </ol>
  </details>
</section>
<section aria-labelledby="needs-title">
  <h2 id="needs-title">What your data needs</h2>
  <ul class="dash">${li(dataNeeds(m))}</ul>
  <h2>The agent may adjust</h2>
  <ul class="dash">${li(agentMayAdjust(m))}</ul>
</section>
<section aria-labelledby="community-title">
  <h2 id="community-title">Community maps</h2>
  <p>No remixes yet — be the first</p>
  ${copyBlock('zm-community', communityCommand)}
</section>
</div>
</main>
<footer class="column foot"><p>Template ${escapeHtml(m.id)} ${escapeHtml(m.version)} by ${escapeHtml(m.author)}, licensed ${escapeHtml(m.license)}.</p></footer>
<script type="application/json" id="zm-template-page">${serializeJsonBlock(config)}</script>
<script>${o.client.replace(/<\/(script)/gi, '<\\/$1')}</script>
</body>
</html>
`;
}

function notFoundHtml(ids: string[], base: string): string {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Not found: zullumap</title>
<style>${PAGE_CSS}</style></head>
<body>
<header class="bar"><a class="wordmark" href="${escapeHtml(base)}/">zullumap</a></header>
<main class="column"><h1>This page doesn't exist</h1><p><a href="${escapeHtml(base)}/">See the map templates</a></p></main>
<script>
// A remix link to a version that's gone lands here: send it to the template's newest page, keeping the link's choices.
(function () {
  var known = ${serializeJsonBlock(ids)}, base = ${serializeJsonBlock(base)};
  var m = location.pathname.match(/\\/t\\/([a-z0-9]+(?:-[a-z0-9]+)*)@([^/]+)\\/?$/);
  if (m && known.indexOf(m[1]) >= 0) location.replace(base + '/t/' + m[1] + '/?missing=' + encodeURIComponent(m[2]) + location.hash);
})();
</script>
</body>
</html>
`;
}

/** Plain text of an HTML attribution string (basemap credits for the footer). */
const plain = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&copy;/g, '©').replace(/\s+/g, ' ').trim();

/**
 * Home page, laid out like the approved template-page mockup (design-shotgun variant B): a top bar with real links only,
 * the featured example map live in the hero with one "Remix this map" button, how to remix, what the data needs,
 * community map tiles and the templates.
 */
function homeHtml(o: { templates: Template[]; maps: GalleryMap[]; base: string; host: string; script: string }): string {
  const featured = o.maps.find(m => m.featured) ?? o.maps[0];
  const t = (featured && o.templates.find(x => x.manifest.id === featured.template)) || o.templates[0]!;
  const pinned = `${t.manifest.id}@${t.manifest.version}`;
  const link = featured?.link ?? `${o.host}/t/${pinned}#r=0`;
  const demo = featured ? `maps/${featured.slug}/demo.html#${link.split('#')[1]}` : `t/${pinned}/demo.html#r=0`;
  const heroTitle = featured?.title ?? t.preview.name;
  const texts = remixTexts({ link, manifest: t.manifest });
  const command = `${texts.command} --data your-data.geojson --title "Your title"`;
  const li = (xs: string[]) => xs.map(x => `<li>${escapeHtml(x)}</li>`).join('');
  const nameOf = (id: string) => o.templates.find(x => x.manifest.id === id)?.preview.name ?? id;

  const tiles = o.maps.map(m => `<li><a href="maps/${escapeHtml(m.slug)}/">${m.poster
    ? `<img src="maps/${escapeHtml(m.slug)}/poster.jpg" alt="" loading="lazy" width="1200" height="900">`
    : '<span class="no-poster"></span>'}<span class="caption">${escapeHtml(m.title)} · ${escapeHtml(nameOf(m.template))}</span></a></li>`).join('');
  const templateItems = o.templates.map(x => `<li><a href="t/${escapeHtml(x.manifest.id)}/">${escapeHtml(x.preview.name)}</a></li>`).join('');
  const more = o.templates.length === 1 ? '<p>More templates are coming — publish your own</p>' : '';

  const credits = [
    ...new Set(o.maps.map(m => m.credit).filter((c): c is string => Boolean(c))),
    ...new Set(o.templates.flatMap(x => Object.values((x.raw.basemap?.sources ?? {}) as Record<string, { attribution?: string }>))
      .map(src => src.attribution).filter((a): a is string => Boolean(a)).map(a => `Basemap: ${plain(a)}`)),
    ...o.templates.map(x => `Template ${x.preview.name} by ${x.manifest.author}, ${x.manifest.license}`),
  ];

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>zullumap: 3D map templates you can remix</title>
<meta name="description" content="Open-source 3D map templates. Remix any map with your own data.">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible+Next:wght@400;600&family=Familjen+Grotesk:wght@600&family=IBM+Plex+Mono&display=swap">
<style>${PAGE_CSS}${HOME_CSS}</style>
</head>
<body>
<header class="bar home-bar">
  <a class="wordmark" href="${escapeHtml(o.base)}/">zullumap</a>
  <nav aria-label="Main"><a href="#templates">Templates</a><a href="#how">How it works</a><a href="https://github.com/jjestrada2/zullumap">GitHub</a></nav>
</header>
<main>
<h1 class="sr-only">Maps can be this beautiful: 3D map templates you can remix with your own data</h1>
<section class="hero" aria-label="Featured map: ${escapeHtml(heroTitle)}">
  <iframe id="zm-demo" title="Live 3D map: ${escapeHtml(heroTitle)}" data-demo="${escapeHtml(demo)}"
    sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"></iframe>
  <noscript><p class="message">Turn on JavaScript to see the live 3D map.</p></noscript>
  <a id="zm-remix" class="primary" href="#how" data-link="${escapeHtml(link)}">Remix this map</a>
</section>
<div class="column">
<section id="how" aria-labelledby="how-title">
  <h2 id="how-title" tabindex="-1">How to remix</h2>
  <ol class="steps">
    <li>Install <a href="https://nodejs.org/">Node.js</a> 20 or newer.</li>
    <li>Pick a map below, or a template, and copy its remix command.</li>
    <li>Run it with your own GeoJSON file and a title: you get a 3D map page to share, and a trailer if you want one.</li>
  </ol>
  <pre id="zm-command">${escapeHtml(command)}</pre>
  <p class="copy-row"><button type="button" class="copy" data-copy="zm-command">Copy</button><span class="hint" role="status"></span></p>
  ${featured ? `<p class="note">This remixes the map above, ${escapeHtml(featured.title)}.</p>` : ''}
</section>
<section aria-labelledby="needs-title">
  <h2 id="needs-title">What your data needs</h2>
  <ul class="dash">${li(dataNeeds(t.manifest))}</ul>
</section>
</div>
<section id="maps" class="maps" aria-labelledby="maps-title">
  <div class="column"><h2 id="maps-title">Community maps</h2></div>
  ${o.maps.length ? `<ul class="tiles">${tiles}</ul>` : `<div class="column"><p>No remixes yet — be the first</p></div>`}
</section>
<div class="column">
<section id="templates" aria-labelledby="templates-title">
  <h2 id="templates-title">Templates</h2>
  <ul class="dash">${templateItems}</ul>${more}
</section>
</div>
</main>
<footer class="column foot">
  <ul class="credits">${li(credits)}</ul>
  <p>zullumap is open source (MIT) · <a href="https://github.com/jjestrada2/zullumap">GitHub</a></p>
</footer>
<script>${o.script.replace(/<\/(script)/gi, '<\\/$1')}</script>
</body>
</html>
`;
}

const HOME_CSS = `
.sr-only{position:absolute!important;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
.home-bar{justify-content:space-between;height:64px}
.home-bar nav{display:flex;gap:32px}
.home-bar nav a{font:600 1rem/1 "Atkinson Hyperlegible Next",system-ui,sans-serif;text-decoration:none;padding:12px 0}
.home-bar nav a:hover{text-decoration:underline}
.hero{position:relative;height:clamp(420px,62vh,720px)}
.hero iframe{display:block;width:100%;height:100%;border:0;background:var(--paper)}
.note{color:var(--muted)}
.maps{margin-top:48px}
.tiles{list-style:none;margin:0;padding:0 48px;display:grid;grid-template-columns:repeat(4,1fr);gap:4px}
.tiles a{display:block;text-decoration:none}
.tiles img,.tiles .no-poster{display:block;width:100%;height:auto;aspect-ratio:4/3;object-fit:cover;background:var(--sheet)}
.tiles .caption{display:block;padding:8px 0 16px;font-size:.875rem;line-height:1.4}
.tiles a:hover .caption{text-decoration:underline}
.credits{list-style:none;margin:0 0 8px;padding:0;font-size:.875rem}
@media (max-width:1023px){.tiles{grid-template-columns:repeat(2,1fr)}}
@media (max-width:599px){
  .home-bar nav{gap:16px}
  .home-bar nav a{font-size:.875rem}
  .hero{height:72svh}
  .tiles{grid-template-columns:1fr;padding:0}
  .tiles .caption{padding:8px 16px 16px}
}
`;

/** Files the CLI needs to render with a template (the demo's preview data stays on the template page). */
const REGISTRY_FILES = ['manifest.json', 'deck.json', 'overlay.html', 'basemap.json'];

/**
 * The template registry (eng review D10): `registry/<id>/<version>/` per version plus `registry/index.json` with each
 * file's sha256, which `render` and `remix` check after downloading.
 */
function writeRegistry(outDir: string, templates: Template[], newest: Map<string, Template>) {
  const index: { templates: Record<string, { newest: string; versions: Record<string, { files: Record<string, string> }> }> } = { templates: {} };
  for (const t of templates) {
    const { id, version } = t.manifest;
    const files: Record<string, string> = {};
    for (const f of REGISTRY_FILES) {
      if (!existsSync(join(t.dir, f))) continue;
      const body = readFileSync(join(t.dir, f));
      write(outDir, `registry/${id}/${version}/${f}`, body);
      files[f] = `sha256-${createHash('sha256').update(body).digest('hex')}`;
    }
    const entry = (index.templates[id] ??= { newest: newest.get(id)!.manifest.version, versions: {} });
    entry.versions[version] = { files };
  }
  write(outDir, 'registry/index.json', JSON.stringify(index, null, 2) + '\n');
}

function write(root: string, file: string, html: string | Buffer) {
  const path = join(root, file);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, html);
}

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i]! - pb[i]!;
  return 0;
}

/** DESIGN.md: ink on paper, square corners, no shadows; Familjen headings, Atkinson body, Plex Mono commands. */
const PAGE_CSS = `
:root{--ink:#244C91;--ink-pressed:#173B78;--on-ink:#F3F0E8;--paper:#E9E5DC;--sheet:#F3F0E8;--text:#244C91;--muted:#4F5A85;--overprint:#E74F8A}
*{box-sizing:border-box}
html{background:var(--paper)}
body{margin:0;background:var(--paper);color:var(--text);font:1rem/1.5 "Atkinson Hyperlegible Next",system-ui,sans-serif}
a{color:var(--text)}
a:focus-visible,button:focus-visible,summary:focus-visible{outline:2px solid var(--overprint);outline-offset:2px}
.bar{height:48px;display:flex;align-items:center;padding:0 48px;background:var(--paper)}
.wordmark{font:600 1.25rem/1 "Familjen Grotesk",system-ui,sans-serif;text-decoration:none}
.first{position:relative;height:calc(100svh - 48px);min-height:420px}
.first iframe{display:block;width:100%;height:100%;border:0;background:var(--paper)}
.message{position:absolute;left:16px;right:16px;top:72px;margin:0 auto;max-width:480px;padding:16px;background:rgba(243,240,232,.92);color:var(--text)}
.message[hidden]{display:none}
.primary{display:inline-flex;align-items:center;height:48px;padding:0 24px;background:var(--ink);color:var(--on-ink);font:600 1rem/1 "Atkinson Hyperlegible Next",system-ui,sans-serif;
  text-decoration:none;box-shadow:4px 4px 0 0 var(--overprint);transition:box-shadow 120ms ease-out,transform 120ms ease-out,background-color 120ms ease-out}
.primary:active{background:var(--ink-pressed);box-shadow:0 0 0 0 var(--overprint);transform:translate(4px,4px)}
@media (hover:hover){.primary:hover{background:var(--ink-pressed);box-shadow:0 0 0 0 var(--overprint);transform:translate(4px,4px)}}
#zm-remix{position:absolute;right:28px;bottom:28px}
.column{max-width:640px;margin:0;padding:0 48px}
h1{margin:48px 0 8px;font:600 clamp(2rem,5vw,3.5rem)/1.1 "Familjen Grotesk",system-ui,sans-serif;letter-spacing:-.01em}
h2{margin:48px 0 16px;font:600 1.75rem/1.15 "Familjen Grotesk",system-ui,sans-serif}
h3{margin:0 0 8px;font:600 1rem/1.3 "Atkinson Hyperlegible Next",system-ui,sans-serif}
.steps{margin:0;padding-left:24px}
.steps li{margin:0 0 24px}
pre{margin:0;padding:12px 16px;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--sheet);border:1px solid var(--ink);font:.875rem/1.5 "IBM Plex Mono",ui-monospace,monospace}
.copy-row{display:flex;gap:16px;align-items:center;margin:8px 0 0}
.copy{min-height:44px;padding:0 16px;border:1px solid var(--ink);border-radius:0;background:none;color:var(--text);font:600 1rem/1 "Atkinson Hyperlegible Next",system-ui,sans-serif;cursor:pointer}
.hint{color:var(--muted)}
.dash{list-style:none;margin:0;padding:0}
.dash li{padding:4px 0}
.dash li::before{content:"– ";color:var(--muted)}
details>summary{display:none}
.phone-note{display:none}
.foot{margin-top:64px;padding-bottom:48px;color:var(--muted)}
.home ul{margin-top:24px;font:600 1.25rem/1.4 "Familjen Grotesk",system-ui,sans-serif}
@media (max-width:599px){
  .bar{padding:0 16px}
  .column{padding:0 16px}
  #zm-remix{left:16px;right:20px;bottom:88px;justify-content:center} /* above the demo's 72px legend peek */
  .phone-note{display:block}
  details>summary{display:list-item;min-height:44px;padding:10px 0;font-weight:600;cursor:pointer}
}
@media (prefers-reduced-motion:reduce){.primary{transition:none}}
`;
