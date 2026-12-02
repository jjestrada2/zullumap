// Downloads Bogotá's 20 urban localidades with the 2020 population projection from the city's mapping service and
// writes bogota-localidades.geojson with population and density (people per km²). Sumapaz (rural, 784 km²) is left
// out so the map shows the city.
// Source: Secretaría Distrital de Planeación (SDP), published by IDECA (UAECD), CC BY 4.0.
// Usage: node gallery/data/fetch-bogota-localidades.mjs
import { writeFileSync } from 'node:fs';

const LAYER = 'https://serviciosgis.catastrobogota.gov.co/arcgis/rest/services/social/poblacion/MapServer/8/query';
const params = new URLSearchParams({ where: '1=1', outFields: 'LOCNOMBRE,POBLAC', outSR: '4326', geometryPrecision: '5', maxAllowableOffset: '0.0001', f: 'geojson' });
const res = await fetch(`${LAYER}?${params}`, { signal: AbortSignal.timeout(120_000) });
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const src = await res.json();

/** Area of a lon/lat ring in km² (spherical excess on a 6371 km sphere). */
function ringArea(ring) {
  const R = 6371, rad = Math.PI / 180;
  let s = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i], [x2, y2] = ring[i + 1];
    s += (x2 - x1) * rad * (2 + Math.sin(y1 * rad) + Math.sin(y2 * rad));
  }
  return Math.abs((s * R * R) / 2);
}
const polygons = g => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
const area = g => polygons(g).reduce((a, p) => a + ringArea(p[0]) - p.slice(1).reduce((h, r) => h + ringArea(r), 0), 0);
// The service drops accents; official names.
const NAMES = {
  'ANTONIO NARIÑO': 'Antonio Nariño', 'BARRIOS UNIDOS': 'Barrios Unidos', BOSA: 'Bosa', CANDELARIA: 'La Candelaria', CHAPINERO: 'Chapinero',
  'CIUDAD BOLIVAR': 'Ciudad Bolívar', ENGATIVA: 'Engativá', FONTIBON: 'Fontibón', KENNEDY: 'Kennedy', 'LOS MARTIRES': 'Los Mártires',
  'PUENTE ARANDA': 'Puente Aranda', 'RAFAEL URIBE URIBE': 'Rafael Uribe Uribe', 'SAN CRISTOBAL': 'San Cristóbal', 'SANTA FE': 'Santa Fe',
  SUBA: 'Suba', TEUSAQUILLO: 'Teusaquillo', TUNJUELITO: 'Tunjuelito', USAQUEN: 'Usaquén', USME: 'Usme',
};
const title = s => NAMES[s] ?? s;

const features = src.features.filter(f => f.geometry && f.properties.LOCNOMBRE !== 'SUMAPAZ').map(f => {
  const km2 = area(f.geometry);
  return {
    type: 'Feature',
    properties: { localidad: title(f.properties.LOCNOMBRE), population: f.properties.POBLAC, density: Math.round(f.properties.POBLAC / km2), area_km2: Math.round(km2 * 10) / 10 },
    geometry: f.geometry,
  };
});
writeFileSync(new URL('./bogota-localidades.geojson', import.meta.url), JSON.stringify({ type: 'FeatureCollection', features }));
console.error(`wrote ${features.length} localidades`);
