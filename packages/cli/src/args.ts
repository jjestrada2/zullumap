import { parseArgs } from 'node:util';
import { join } from 'node:path';

export interface RenderArgs {
  template: { id: string; version: string | undefined };
  /** A local template folder; without it the template comes from the registry. */
  templateDir: string | undefined;
  data: string;
  mapping: Record<string, string>;
  title: string;
  out: string;
  options: string | undefined;
  recipe: boolean;
  open: boolean;
  /** Also save a picture of the opening view as the page's poster and as poster.jpg (eng re-review D17). */
  poster: boolean;
  /** Who made the data, shown in the map's credits (needed for CC BY data). */
  credit: string | undefined;
}

const TEMPLATE_RE = /^([a-z0-9]+(?:-[a-z0-9]+)*)(?:@(\d+\.\d+\.\d+))?$/;

/** `zullumap render <template>[@<version>] [--template-dir <folder>] --data <file> --map slot=column --title "…" --out <folder>` */
export function parseRenderArgs(argv: string[]): RenderArgs {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true, strict: true,
    options: {
      'template-dir': { type: 'string' }, data: { type: 'string' }, map: { type: 'string', multiple: true },
      title: { type: 'string' }, out: { type: 'string' }, options: { type: 'string' },
      'no-recipe': { type: 'boolean' }, 'no-open': { type: 'boolean' }, poster: { type: 'boolean' }, credit: { type: 'string' },
    },
  });
  const spec = positionals[0];
  const t = spec ? TEMPLATE_RE.exec(spec) : null;
  if (!t) throw new Error('Name the template: zullumap render <template>@<version>, e.g. risograph-choropleth@1.0.0');
  if (positionals.length > 1) throw new Error(`Unexpected argument "${positionals[1]}"`);
  if (!values.data) throw new Error('--data is required: the GeoJSON file to map');
  if (!values.map?.length) throw new Error('--map is required: map each template slot to a data column, e.g. --map value=<column>');
  if (!values.title) throw new Error('--title is required: the map title');
  if (!values.out) throw new Error('--out is required: the folder to write the map page to');

  const mapping = parseMaps(values.map);
  return {
    template: { id: t[1]!, version: t[2] }, templateDir: values['template-dir'], data: values.data, mapping,
    title: values.title, out: values.out, options: values.options, recipe: !values['no-recipe'], open: !values['no-open'],
    poster: Boolean(values.poster), credit: values.credit,
  };
}

export interface TrailerArgs { map: string; width: number; height: number; duration: number; fps: number; out: string }

/** `zullumap trailer <map-folder> [--size 1080x1350] [--duration 12] [--fps 30] [--out trailer.mp4]` */
export function parseTrailerArgs(argv: string[]): TrailerArgs {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true, strict: true,
    options: { size: { type: 'string' }, duration: { type: 'string' }, fps: { type: 'string' }, out: { type: 'string' } },
  });
  const map = positionals[0];
  if (!map) throw new Error('Name the map folder: zullumap trailer <map-folder>');
  const size = /^(\d+)x(\d+)$/.exec(values.size ?? '1080x1350');
  if (!size) throw new Error('--size must look like 1080x1350 (width x height in pixels)');
  const width = Number(size[1]), height = Number(size[2]);
  if ([width, height].some(n => n < 320 || n > 2160)) throw new Error('--size width and height must be between 320 and 2160 pixels');
  if (width % 2 || height % 2) throw new Error('--size width and height must be even numbers (H.264 needs them)');
  const duration = Number(values.duration ?? 12);
  if (!(duration >= 1 && duration <= 30)) throw new Error('--duration must be between 1 and 30 seconds');
  const fps = Number(values.fps ?? 30);
  if (!(Number.isInteger(fps) && fps >= 1 && fps <= 60)) throw new Error('--fps must be between 1 and 60');
  return { map, width, height, duration, fps, out: values.out ?? join(map, 'trailer.mp4') };
}

export interface RemixArgs {
  source: string;
  /** A local template folder; without it the template comes from the registry. */
  templateDir: string | undefined;
  data: string;
  /** Checked after the recipe is read, so the error can show the original title. */
  title: string | undefined;
  mapping: Record<string, string>;
  template?: { id: string; version: string };
  /** Defaults to a folder named after the title. */
  out: string | undefined;
  recipe: boolean;
  open: boolean;
  credit?: string;
}

/** `zullumap remix <map-folder | remix-link | map-page-url> [--template-dir <folder>] --data <file> --title "…" [--map slot=column] [--template id@version] [--out <folder>]` */
export function parseRemixArgs(argv: string[]): RemixArgs {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true, strict: true,
    options: {
      'template-dir': { type: 'string' }, data: { type: 'string' }, map: { type: 'string', multiple: true },
      title: { type: 'string' }, out: { type: 'string' }, template: { type: 'string' }, credit: { type: 'string' },
      'no-recipe': { type: 'boolean' }, 'no-open': { type: 'boolean' },
    },
  });
  const source = positionals[0];
  if (!source) throw new Error('Name what to remix: a map page folder, a remix link or a map page URL');
  if (positionals.length > 1) throw new Error(`Unexpected argument "${positionals[1]}"`);
  if (!values.data) throw new Error('--data is required: the GeoJSON file with your data');
  let template: RemixArgs['template'];
  if (values.template) {
    const t = TEMPLATE_RE.exec(values.template);
    if (!t?.[2]) throw new Error('--template needs a version, e.g. --template risograph-choropleth@1.0.0');
    template = { id: t[1]!, version: t[2] };
  }
  const args: RemixArgs = {
    source, templateDir: values['template-dir'], data: values.data, title: values.title,
    mapping: parseMaps(values.map ?? []), out: values.out, recipe: !values['no-recipe'], open: !values['no-open'],
  };
  if (template) args.template = template;
  if (values.credit) args.credit = values.credit;
  return args;
}

function parseMaps(maps: string[]): Record<string, string> {
  const mapping: Record<string, string> = {};
  for (const m of maps) {
    const eq = m.indexOf('=');
    if (eq < 1 || eq === m.length - 1) throw new Error(`--map needs slot=column (got "${m}")`);
    mapping[m.slice(0, eq)] = m.slice(eq + 1);
  }
  return mapping;
}
