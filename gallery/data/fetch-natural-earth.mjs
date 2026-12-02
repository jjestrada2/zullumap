// Downloads Natural Earth admin-0 countries (1:110m, public domain) and writes world-countries.geojson with
// name, population, GDP and GDP per person; Antarctica is left out (almost no people, huge in Mercator).
// Usage: node gallery/data/fetch-natural-earth.mjs
import { writeFileSync } from 'node:fs';

const URL_NE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_countries.geojson';
const res = await fetch(URL_NE, { signal: AbortSignal.timeout(120_000) });
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const ne = await res.json();
const round = c => (Array.isArray(c[0]) ? c.map(round) : [Math.round(c[0] * 1e4) / 1e4, Math.round(c[1] * 1e4) / 1e4]);
const features = ne.features
  .filter(f => f.properties.CONTINENT !== 'Antarctica')
  .map(f => {
    const p = f.properties;
    const pop = p.POP_EST > 0 ? p.POP_EST : null;
    return {
      type: 'Feature',
      properties: {
        name: p.NAME, population: pop, gdp_musd: p.GDP_MD > 0 ? p.GDP_MD : null,
        gdp_per_person: pop && p.GDP_MD > 0 ? Math.round((p.GDP_MD * 1e6) / pop) : null,
      },
      geometry: { type: f.geometry.type, coordinates: round(f.geometry.coordinates) },
    };
  });
writeFileSync(new URL('./world-countries.geojson', import.meta.url), JSON.stringify({ type: 'FeatureCollection', features }));
console.error(`wrote ${features.length} countries`);
