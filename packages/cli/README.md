# zullumap

Remixable 3D map templates. Turn a GeoJSON file into an interactive 3D map page you can open by
double-click and share, record a fly-through video for LinkedIn, or remix someone else's map with your
own data.

Gallery and template pages: https://jjestrada2.github.io/zullumap/

## Make a map

```bash
npx zullumap render risograph-choropleth --data mine.geojson \
  --map value=population --map height=population --map label=name \
  --title "Population by neighborhood" --out my-map
```

`--map` connects the template's slots to your data's columns: `value` (number, color), `height`
(number, optional) and `label` (text, optional). Your data must be polygons in GeoJSON (WGS84). The page is
saved to `my-map/index.html`, with `recipe.json` next to it so others can remix it.

Templates come from the zullumap registry. A version is downloaded once, checked against its checksum and
cached in `~/.cache/zullumap/templates/`; `risograph-choropleth@1.0.0` pins a version.

Options: `--options choices.json` (class method, class count, height scale, tilt, within the template's
rules), `--no-recipe` (no remix link), `--no-open` (don't open the browser), `--template-dir <folder>`
(a template on your computer).

## Record a trailer

```bash
npx zullumap trailer my-map
```

Saves `my-map/trailer.mp4`: a 4:5 fly-through ending on a card with a QR code people can scan to remix
your map. The first run sets up the recording browser and ffmpeg (one time, about 300 MB). `--size`,
`--duration` and `--fps` adjust it.

## Remix a map

```bash
npx zullumap remix "https://jjestrada2.github.io/zullumap/t/risograph-choropleth@1.0.0#r=0;mn;c5" \
  --data mine.geojson --map value=population --title "My remix"
```

The source can be a remix link (from a template page or a trailer's QR code), a published map page URL,
or a map page folder. The template and every choice come from the original; class breaks and framing are
re-fitted to your data. Columns with the same names as the original's are reused.

## Requirements

Node.js 20 or newer. Map pages load fonts from Google Fonts and need a browser with WebGL.

## License

MIT. Templates carry their own licenses (the risograph template is CC BY 4.0).
