import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { GALLERY_HOST } from '@zullumap/core';

export interface RegistryOptions { registry: string; cacheDir: string }
interface Index { templates: Record<string, { newest: string; versions: Record<string, { files: Record<string, string> }> }> }

const CHECKSUMS = '.checksums.json';
const TIMEOUT_MS = 15_000;

/** The registry on the gallery site (eng review D10); ZULLUMAP_REGISTRY points elsewhere (tests, mirrors). */
export function registryOptions(): RegistryOptions {
  const cacheRoot = process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache');
  return {
    registry: (process.env.ZULLUMAP_REGISTRY ?? `${GALLERY_HOST}/registry`).replace(/\/$/, ''),
    cacheDir: process.env.ZULLUMAP_CACHE ?? join(cacheRoot, 'zullumap', 'templates'),
  };
}

/**
 * Find a template version in the registry, download its files, check each against the index's sha256, and cache them
 * in `<cache>/<id>/<version>/`. A bare id means the newest version. Offline, a verified cached copy is used.
 */
export async function resolveTemplate(ref: { id: string; version: string | undefined }, o: RegistryOptions) {
  const notes: string[] = [];
  let index: Index;
  try {
    index = await getJson(`${o.registry}/index.json`) as Index;
  } catch (e) {
    const dir = ref.version ? join(o.cacheDir, ref.id, ref.version) : '';
    if (dir && cachedCopyIsIntact(dir)) {
      notes.push(`Couldn't reach the template registry, so using the copy of ${ref.id}@${ref.version} saved on this computer (offline)`);
      return { dir, ref: { id: ref.id, version: ref.version! }, notes };
    }
    throw new Error(`Couldn't reach the template registry at ${o.registry} (${(e as Error).message}). ` +
      'Check your internet connection, or use a template folder on this computer with --template-dir <folder>');
  }

  const entry = index.templates?.[ref.id];
  if (!entry) {
    throw new Error(`There is no template "${ref.id}" in the registry (templates: ${Object.keys(index.templates ?? {}).join(', ')})`);
  }
  const version = ref.version ?? entry.newest;
  const files = entry.versions[version]?.files;
  if (!files) {
    throw new Error(`${ref.id}@${version} is not in the template registry; the newest is ${entry.newest}. ` +
      `Use it with --template ${ref.id}@${entry.newest}`);
  }

  const dir = join(o.cacheDir, ref.id, version);
  if (!matches(dir, files)) await download(`${o.registry}/${ref.id}/${version}`, files, dir, o.cacheDir);
  return { dir, ref: { id: ref.id, version }, notes };
}

/** Download every file into a temporary folder, check it, and only then put the folder in place. */
async function download(base: string, files: Record<string, string>, dir: string, cacheDir: string) {
  mkdirSync(cacheDir, { recursive: true });
  const tmp = mkdtempSync(join(cacheDir, '.download-'));
  try {
    for (const [name, expected] of Object.entries(files)) {
      const res = await fetch(`${base}/${name}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`Couldn't download ${name} from the template registry (HTTP ${res.status})`);
      const body = Buffer.from(await res.arrayBuffer());
      if (sha256(body) !== expected) {
        throw new Error(`${name} from the template registry doesn't match its checksum, so it wasn't used. Try again later, or report it at https://github.com/jjestrada2/zullumap/issues`);
      }
      writeFileSync(join(tmp, name), body);
    }
    writeFileSync(join(tmp, CHECKSUMS), JSON.stringify(files));
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(join(dir, '..'), { recursive: true });
    renameSync(tmp, dir);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function matches(dir: string, files: Record<string, string>): boolean {
  return Object.entries(files).every(([name, hash]) => existsSync(join(dir, name)) && sha256(readFileSync(join(dir, name))) === hash);
}

function cachedCopyIsIntact(dir: string): boolean {
  try {
    return matches(dir, JSON.parse(readFileSync(join(dir, CHECKSUMS), 'utf8')) as Record<string, string>);
  } catch {
    return false;
  }
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const sha256 = (b: Buffer) => `sha256-${createHash('sha256').update(b).digest('hex')}`;
