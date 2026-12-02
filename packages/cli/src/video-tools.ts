import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

type Chromium = typeof import('playwright').chromium;
export interface VideoTools { chromium: Chromium; ffmpeg: string; /** Playwright's CLI, to download Chromium. */ playwrightCli: string }

/** Versions the trailer recorder is tested with (spike T1). */
export const VIDEO_TOOL_VERSIONS = { playwright: '1.65.1', 'ffmpeg-static': '5.3.0' };

export interface Strategy {
  /** Folder zullumap installs the tools into on the first trailer run. */
  dir: string;
  /** Tools installed next to zullumap (this repo, or a user who added them). */
  fromLocal(): Promise<VideoTools | null> | VideoTools | null;
  fromDir(dir: string): Promise<VideoTools | null> | VideoTools | null;
  install(dir: string): boolean;
}

/**
 * The recording browser and ffmpeg aren't installed with zullumap (render and remix don't need them); the first
 * trailer run sets them up once (design re-review D7; measured at about 275 MB on macOS, so the message says 300).
 */
export async function findVideoTools(io: { err(line: string): void }, s: Strategy = defaultStrategy()): Promise<VideoTools> {
  const found = (await s.fromLocal()) ?? (await s.fromDir(s.dir));
  if (found) return found;
  io.err('Setting up video tools (one time, about 300 MB with the recording browser)…');
  if (!s.install(s.dir)) throw new Error("Couldn't set up the video tools; check your internet connection and run the trailer again");
  const installed = await s.fromDir(s.dir);
  if (!installed) throw new Error("Couldn't set up the video tools; check your internet connection and run the trailer again");
  return installed;
}

export function videoToolsDir(): string {
  const cacheRoot = process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache');
  return process.env.ZULLUMAP_TOOLS ?? join(cacheRoot, 'zullumap', 'video-tools');
}

export function defaultStrategy(): Strategy {
  return {
    dir: videoToolsDir(),
    fromLocal: () => load(createRequire(import.meta.url)),
    fromDir: dir => (existsSync(join(dir, 'package.json')) ? load(createRequire(join(dir, 'package.json'))) : null),
    install: dir => {
      mkdirSync(dir, { recursive: true });
      if (!existsSync(join(dir, 'package.json'))) {
        writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'zullumap-video-tools', private: true }) + '\n');
      }
      const specs = Object.entries(VIDEO_TOOL_VERSIONS).map(([name, v]) => `${name}@${v}`);
      const r = spawnSync('npm', ['install', '--no-save', '--no-audit', '--no-fund', '--loglevel=error', ...specs],
        { cwd: dir, stdio: 'inherit', shell: process.platform === 'win32' });
      return r.status === 0;
    },
  };
}

/** Load Playwright and the ffmpeg binary through one resolver; fetch ffmpeg's binary if its install step was skipped. */
async function load(req: NodeRequire): Promise<VideoTools | null> {
  let playwrightEntry: string, ffmpegPkg: string;
  try {
    playwrightEntry = req.resolve('playwright');
    ffmpegPkg = req.resolve('ffmpeg-static');
  } catch {
    return null;
  }
  let ffmpeg = req(ffmpegPkg) as string | null;
  if (!ffmpeg || !existsSync(ffmpeg)) {
    // Some npm setups skip install scripts, and ffmpeg-static downloads its binary in one.
    spawnSync(process.execPath, [req.resolve('ffmpeg-static/install.js')], { stdio: 'inherit' });
    ffmpeg = req(ffmpegPkg) as string | null;
    if (!ffmpeg || !existsSync(ffmpeg)) return null;
  }
  // require, not import(): Playwright's CommonJS entry re-exports playwright-core, which import() doesn't expose by name in Node.
  const { chromium } = req(playwrightEntry) as typeof import('playwright');
  // Playwright exports only its library; its command line is the package's `bin` file.
  const pkgPath = req.resolve('playwright/package.json');
  const bin = (req(pkgPath) as { bin?: Record<string, string> }).bin?.playwright ?? 'cli.js';
  return { chromium, ffmpeg, playwrightCli: join(dirname(pkgPath), bin) };
}
