import { describe, expect, test } from 'vitest';
import { findVideoTools, type Strategy } from '../src/video-tools';

const tools = (from: string) => ({ chromium: { from } as never, ffmpeg: `/bin/ffmpeg-${from}`, playwrightCli: '/cli.js' });

function strategy(o: { local?: boolean; cached?: boolean; installs?: boolean }) {
  const calls: string[] = [];
  let installed = false;
  const s: Strategy = {
    dir: '/cache/video-tools',
    fromLocal: () => (o.local ? tools('local') : null),
    fromDir: () => (o.cached || installed ? tools('cache') : null),
    install: dir => { calls.push(`install ${dir}`); installed = o.installs ?? true; return installed; },
  };
  return { s, calls };
}

describe('findVideoTools: the recording browser and ffmpeg arrive on the first trailer run (design re-review D7)', () => {
  test('uses tools installed next to zullumap without installing anything', async () => {
    const { s, calls } = strategy({ local: true });
    const err: string[] = [];
    expect((await findVideoTools({ err: m => err.push(m) }, s)).ffmpeg).toBe('/bin/ffmpeg-local');
    expect(calls).toEqual([]);
    expect(err).toEqual([]);
  });

  test('uses the copy set up on an earlier run', async () => {
    const { s, calls } = strategy({ cached: true });
    expect((await findVideoTools({ err: () => {} }, s)).ffmpeg).toBe('/bin/ffmpeg-cache');
    expect(calls).toEqual([]);
  });

  test('first run: says so, installs once into its own folder, then uses it', async () => {
    const { s, calls } = strategy({});
    const err: string[] = [];
    expect((await findVideoTools({ err: m => err.push(m) }, s)).ffmpeg).toBe('/bin/ffmpeg-cache');
    expect(calls).toEqual(['install /cache/video-tools']);
    expect(err).toEqual(['Setting up video tools (one time, about 300 MB with the recording browser)…']);
  });

  test('a failed setup says what to check', async () => {
    const { s } = strategy({ installs: false });
    await expect(findVideoTools({ err: () => {} }, s)).rejects.toThrow("Couldn't set up the video tools; check your internet connection and run the trailer again");
  });
});

describe('the real lookup', () => {
  test('finds Playwright, its command line (to download Chromium) and the ffmpeg binary', async () => {
    const { existsSync } = await import('node:fs');
    const { defaultStrategy } = await import('../src/video-tools');
    const t = await defaultStrategy().fromLocal();
    expect(t).not.toBeNull();
    expect(existsSync(t!.playwrightCli)).toBe(true);
    expect(existsSync(t!.ffmpeg)).toBe(true);
    expect(typeof t!.chromium.launch).toBe('function');
  });
});
