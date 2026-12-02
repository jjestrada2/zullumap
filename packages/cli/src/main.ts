import { join } from 'node:path';
import { parseRemixArgs, parseRenderArgs, parseTrailerArgs } from './args';
import { remix } from './remix';
import { capturePoster, recordTrailer } from './trailer';
import { registryOptions, resolveTemplate } from './registry';
import { render } from './render';
import type { PageAssets } from '@zullumap/viewer/src/page';

export interface Io {
  out(line: string): void;
  err(line: string): void;
  open(file: string): void;
  loadAssets(): PageAssets;
  isTTY: boolean;
  /** Overwrite one status line (frame counter); '' clears it. */
  progress(line: string): void;
}

export const USAGE = `zullumap: remixable 3D map templates

Usage:
  zullumap render <template>[@<version>] --data <file.geojson> [--template-dir <folder>]
                  --map value=<column> [--map height=<column>] [--map label=<column>]
                  --title "<title>" --out <folder> [--options <choices.json>] [--credit "Data: …"] [--poster] [--no-recipe] [--no-open]
  zullumap remix <map-folder | remix-link | map-page-url> --data <file.geojson> [--template-dir <folder>]
                 --title "<title>" [--map slot=<column>] [--out <folder>] [--template <id>@<version>] [--no-recipe] [--no-open]
  zullumap trailer <map-folder> [--size 1080x1350] [--duration 12] [--fps 30] [--out trailer.mp4]

Example:
  zullumap render risograph-choropleth \\
    --data examples/bogota-grid.geojson --map value=density --map height=density \\
    --title "Density in Bogotá (synthetic)" --out my-map
  zullumap remix my-map \\
    --data mine.geojson --title "Density in Medellín"
  zullumap trailer my-map`;

/** CLI entry: returns the exit code. */
export async function main(argv: string[], io: Io): Promise<number> {
  const [command, ...rest] = argv;
  try {
    if (!command || command === '--help' || command === '-h' || command === 'help') {
      io.out(USAGE);
      return command ? 0 : 1;
    }
    if (command === 'remix') {
      const args = parseRemixArgs(rest);
      const r = await remix(args, io.loadAssets());
      for (const n of r.notes) io.out(`Note: ${n}`);
      for (const w of r.warnings) io.err(`Warning: ${w}`);
      io.out(`Saved your map: ${join(r.outDir, 'index.html')}`);
      io.out(`Make a trailer: zullumap trailer ${r.outDir}`);
      if (r.link) io.out(`Remix link: ${r.link}`);
      if (args.open && io.isTTY) io.open(r.page);
      return 0;
    }
    if (command === 'trailer') {
      const args = parseTrailerArgs(rest);
      const r = await recordTrailer(args, io);
      io.out(`Saved your trailer: ${r.out}`);
      if (r.poster) io.out('Added the opening view to the map page as its poster');
      return 0;
    }
    if (command !== 'render') throw new Error(`Unknown command "${command}"\n\n${USAGE}`);
    const args = parseRenderArgs(rest);
    let templateDir = args.templateDir, template = args.template;
    if (!templateDir) {
      const t = await resolveTemplate(args.template, registryOptions());
      for (const n of t.notes) io.out(`Note: ${n}`);
      templateDir = t.dir;
      template = t.ref;
    }
    const r = render({ ...args, templateDir, template }, io.loadAssets());
    for (const w of r.warnings) io.err(`Warning: ${w}`);
    io.out(`Saved your map: ${join(r.outDir, 'index.html')}`);
    if (args.poster) {
      const poster = await capturePoster(r.outDir, io);
      if (poster) io.out(`Saved the poster: ${poster}`);
    }
    io.out(`Make a trailer: zullumap trailer ${r.outDir}`);
    if (r.link) io.out(`Remix link: ${r.link}`);
    if (args.open && io.isTTY) io.open(r.page);
    return 0;
  } catch (e) {
    io.err(`zullumap: ${(e as Error).message}`);
    return 1;
  }
}
