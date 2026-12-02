import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withPoster } from '@zullumap/viewer/src/page';
import type { TrailerArgs } from './args';
import { encodeArgs, framePlan } from './trailer-plan';
import { findVideoTools, type VideoTools } from './video-tools';

const MAX_POSTER_BYTES = 200 * 1024;
/** Pages render at half size and 2× density, so text and the QR are sized for phones watching a 1080 px video. */
const DPR = 2;

export interface TrailerIo { err(line: string): void; progress(line: string): void }

/** Record the map page's fly-through frame by frame and encode an MP4 (spike T1 contract), then add the poster to the page. */
export async function recordTrailer(a: TrailerArgs, io: TrailerIo): Promise<{ out: string; poster: boolean }> {
  const index = mapIndex(a.map);
  const plan = framePlan(a);
  const frames = mkdtempSync(join(tmpdir(), 'zm-frames-'));
  try {
    const { poster, ffmpeg } = await withCapturePage(index, { width: a.width / DPR, height: a.height / DPR, dpr: DPR }, io, async (page, errors, tools) => {
      // Poster: the opening view without overlay, as a small JPEG (eng re-review D16).
      const poster = await openingView(page);
      const name = (i: number) => join(frames, `f${String(i).padStart(5, '0')}.png`);
      for (const [i, t] of plan.times.entries()) {
        await page.evaluate(t => (window as any).zullumap.renderFrame(t), t);
        await page.screenshot({ path: name(i) });
        io.progress(`Recording frame ${i + 1} of ${plan.cameraFrames}`);
      }
      await page.evaluate(() => (window as any).zullumap.showEndCard());
      await page.screenshot({ path: name(plan.cameraFrames) });
      for (let i = plan.cameraFrames + 1; i < plan.total; i++) copyFileSync(name(plan.cameraFrames), name(i));
      io.progress('');
      if (errors.length) throw new Error(`The map page reported an error while recording: ${errors[0]}`);
      return { poster, ffmpeg: tools.ffmpeg };
    });

    const out = resolve(a.out);
    const enc = spawnSync(ffmpeg, encodeArgs({ framesDir: frames, fps: a.fps, out }), { encoding: 'utf8' });
    if (enc.status !== 0) throw new Error(`Video encoding failed: ${(enc.stderr || enc.error?.message || '').trim()}`);

    if (poster) writeFileSync(index, withPoster(readFileSync(index, 'utf8'), poster));
    else io.err('Warning: the poster image came out over 200 KB, so the page keeps its title card');
    return { out, poster: Boolean(poster) };
  } finally {
    rmSync(frames, { recursive: true, force: true });
  }
}

/**
 * `render --poster` (eng re-review D17): a landscape picture of the opening view, inlined as the page's poster
 * and saved as poster.jpg (gallery tiles use it). Returns the file path, or null if it came out over 200 KB.
 */
export async function capturePoster(map: string, io: TrailerIo): Promise<string | null> {
  const index = mapIndex(map);
  // 4:3 like the gallery tiles, which suits tall cities as well as wide countries.
  const poster = await withCapturePage(index, { width: 1200, height: 900, dpr: 1 }, io, page => openingView(page, { tight: true }));
  if (!poster) {
    io.err('Warning: the poster image came out over 200 KB, so the page keeps its title card');
    return null;
  }
  writeFileSync(index, withPoster(readFileSync(index, 'utf8'), poster));
  const file = join(resolve(map), 'poster.jpg');
  writeFileSync(file, Buffer.from(poster.slice(poster.indexOf(',') + 1), 'base64'));
  return file;
}

function mapIndex(map: string): string {
  const index = join(resolve(map), 'index.html');
  if (!existsSync(index) || !readFileSync(index, 'utf8').includes('id="zm-page"')) {
    throw new Error(`No zullumap map in ${resolve(map)} (make one with zullumap render)`);
  }
  return index;
}

/** Open a map page in the recording browser (capture mode), ready to draw frames; always closes the browser. */
async function withCapturePage<T>(
  index: string, size: { width: number; height: number; dpr: number }, io: TrailerIo,
  fn: (page: Page, errors: string[], tools: VideoTools) => Promise<T>,
): Promise<T> {
  const tools = await findVideoTools(io);
  const browser = await launch(tools.chromium, tools.playwrightCli, io);
  try {
    const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.dpr });
    // Only the page itself, its basemap and fonts load while recording (trust model).
    const allowed = allowedHosts(readFileSync(index, 'utf8'));
    await context.route(/^https?:/, route => (allowed.has(new URL(route.request().url()).host) ? route.continue() : route.abort()));
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(pathToFileURL(index).href + '?zm-capture');
    try {
      await page.waitForFunction(() => (window as unknown as { zullumap?: { isReady: boolean } }).zullumap?.isReady === true, null, { timeout: 60_000 });
    } catch {
      const status = await page.locator('#zm-status').textContent().catch(() => '');
      throw new Error(`The map didn't load in the recording browser${status ? `: ${status}` : ''}${errors.length ? ` (${errors[0]})` : ''}`);
    }
    await page.evaluate(() => document.fonts.ready);
    return await fn(page, errors, tools);
  } finally {
    await browser.close();
  }
}

/** The opening view without overlay or chrome, as a JPEG data URL of at most 200 KB (or null). */
async function openingView(page: Page, o: { tight?: boolean } = {}): Promise<string | null> {
  await page.evaluate(() => (window as any).zullumap.setDecorations(false));
  if (o.tight) await page.evaluate(() => (window as any).zullumap.frameForPoster());
  await page.evaluate(() => (window as any).zullumap.renderFrame(0));
  const poster = await posterJpeg(page);
  await page.evaluate(() => (window as any).zullumap.setDecorations(true));
  return poster;
}

async function posterJpeg(page: Page): Promise<string | null> {
  for (const quality of [80, 70, 60, 50, 40]) {
    const buf = await page.screenshot({ type: 'jpeg', quality });
    if (buf.length <= MAX_POSTER_BYTES) return `data:image/jpeg;base64,${buf.toString('base64')}`;
  }
  return null;
}

/** Hosts the recording page may reach: Google Fonts and the basemap's tile/style hosts. */
function allowedHosts(html: string): Set<string> {
  const hosts = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);
  const json = /<script type="application\/json" id="zm-page">(.*?)<\/script>/s.exec(html)?.[1];
  const basemap = json ? (JSON.parse(json) as { basemap?: Record<string, unknown> | null }).basemap : null;
  const visit = (v: unknown) => {
    if (typeof v === 'string' && /^https?:\/\//.test(v)) hosts.add(new URL(v.replace(/\{[^}]+\}/g, '0')).host);
    else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object') Object.values(v).forEach(visit);
  };
  visit(basemap);
  return hosts;
}

type Chromium = import('./video-tools').VideoTools['chromium'];
type Page = Awaited<ReturnType<Awaited<ReturnType<Chromium['launch']>>['newPage']>>;

/** GPU WebGL on macOS (ANGLE Metal, spike T1: ~300 ms/frame); software WebGL elsewhere. Downloads Chromium if missing. */
async function launch(chromium: Chromium, playwrightCli: string, io: TrailerIo) {
  const args = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [];
  try {
    return await chromium.launch({ args });
  } catch (e) {
    if (!/Executable doesn't exist|install/i.test((e as Error).message)) throw e;
    io.err('Downloading the recording browser (one time, about 200 MB)…');
    // Headless recording only needs Chromium's headless shell, not the full browser (about a third of the download).
    const r = spawnSync(process.execPath, [playwrightCli, 'install', 'chromium', '--only-shell'], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('Could not install the recording browser; check your internet connection and run the trailer again');
    return chromium.launch({ args });
  }
}
