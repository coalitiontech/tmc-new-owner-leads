// County adapters. Each returns normalised sale rows for the latest
// WINDOW_DAYS of sales the county has published. Runs in Node 18+ and in the
// browser (all endpoints below send CORS headers), so only `fetch` is used.

import { DAY, WINDOW_DAYS, isoDate, matchCity, titleCase, propertyType, parseCityStateZip } from './scoring.js';


async function arcgis(url, params, tries = 3) {
  const body = new URLSearchParams({ f: 'json', ...params });
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      if (json.error) throw new Error(json.error.message || 'ArcGIS error');
      return json;
    } catch (e) {
      if (i >= tries - 1) throw new Error(url.split('/rest/services/')[1] + ': ' + e.message);
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
}

// Max date in a layer, then every row in the WINDOW_DAYS before it.
async function arcgisWindow(layer, { dateField, where, outFields, chunk = 250 }) {
  const stat = await arcgis(layer + '/query', {
    where: where || '1=1',
    outStatistics: JSON.stringify([{ statisticType: 'max', onStatisticField: dateField, outStatisticFieldName: 'MX' }]),
  });
  const a = stat.features?.[0]?.attributes || {};
  const max = a.MX ?? a.mx ?? Object.values(a)[0];
  if (!max) return { rows: [], max: null };
  const from = isoDate(max - (WINDOW_DAYS - 1) * DAY);
  const w = `${dateField} >= DATE '${from}'` + (where ? ` AND (${where})` : '');
  const ids = (await arcgis(layer + '/query', { where: w, returnIdsOnly: 'true' })).objectIds || [];
  const rows = [];
  const batches = [];
  for (let i = 0; i < ids.length; i += chunk) batches.push(ids.slice(i, i + chunk));
  // A few batches in flight at once keeps county servers happy.
  for (let i = 0; i < batches.length; i += 4) {
    const res = await Promise.all(batches.slice(i, i + 4).map((b) =>
      arcgis(layer + '/query', { objectIds: b.join(','), outFields, returnGeometry: 'false' })));
    for (const r of res) for (const f of r.features || []) rows.push(f.attributes);
  }
  return { rows, max: isoDate(max) };
}

const num = (v) => {
  const n = Number(String(v ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null;
};
const clean = (s) => (s == null ? '' : String(s).replace(/\s+/g, ' ').trim());
const cleanName = (s) => clean(s).replace(/\s*&$/, '');

// ---------------------------------------------------------------- Palm Beach
const PBC_LAYER = 'https://gis.pbcgov.org/arcgis/rest/services/Parcels/PARCEL_QSALES_PAPA/FeatureServer/13';
const PBC_CITIES = ['BOCA RATON', 'BOYNTON BEACH', 'DELRAY BEACH', 'WELLINGTON', 'WEST PALM BEACH', 'JUPITER',
  'LAKE WORTH', 'LAKE WORTH BEACH', 'GREENACRES', 'PALM BEACH GARDENS'];

async function palmBeach() {
  const { rows, max } = await arcgisWindow(PBC_LAYER, {
    dateField: 'SALE_DATE',
    where: `MUNICIPALITY IN (${PBC_CITIES.map((c) => `'${c}'`).join(',')})`,
    outFields: 'PARCEL_NUMBER,OWNER_NAME1,OWNER_NAME2,SITE_ADDR_STR,MUNICIPALITY,PADDR1,PADDR2,PADDR3,SALE_DATE,PRICE,INSTRUMENT,QUAL_CODE,PROPERTY_USE,TOTAL_MARKET,YEAR_ADDED,SUBDIV_NAME,BOOK,PAGE,HMSTD_FLG,ACRES,SALEKEY',
  });
  const leads = rows.map((r) => {
    const last = clean(r.PADDR3 || r.PADDR2);
    const csz = parseCityStateZip(last);
    const line1 = clean(r.PADDR1);
    const line2 = r.PADDR3 && r.PADDR2 ? clean(r.PADDR2) : '';
    return {
      id: 'PBC-' + (r.SALEKEY || r.PARCEL_NUMBER + '-' + r.SALE_DATE),
      source: 'pbc',
      county: 'Palm Beach',
      parcel: r.PARCEL_NUMBER,
      saleDate: isoDate(r.SALE_DATE),
      price: num(r.PRICE),
      deed: clean(r.INSTRUMENT).toUpperCase(),
      qualified: r.QUAL_CODE === 'Q' ? true : r.QUAL_CODE === 'D' ? false : null,
      owner1: cleanName(r.OWNER_NAME1),
      owner2: cleanName(r.OWNER_NAME2),
      siteAddress: clean(r.SITE_ADDR_STR),
      city: matchCity(r.MUNICIPALITY),
      zip: '',
      mail: { line1: [line1, line2].filter(Boolean).join(', '), city: csz.city, state: csz.state, zip: csz.zip },
      propertyType: propertyType(r.PROPERTY_USE),
      useRaw: titleCase(r.PROPERTY_USE),
      yearBuilt: r.YEAR_ADDED ? Number(r.YEAR_ADDED) : null,
      marketValue: r.TOTAL_MARKET ?? null,
      subdivision: titleCase(r.SUBDIV_NAME),
      acres: r.ACRES ?? null,
      bookPage: r.BOOK ? `${r.BOOK}/${r.PAGE}` : '',
      recordUrl: 'https://pbcpao.gov/Property/Details?parcelId=' + r.PARCEL_NUMBER,
    };
  });
  return { leads, dataThrough: max };
}

export const SOURCES = [
  {
    id: 'pbc',
    county: 'Palm Beach',
    name: 'Palm Beach County Property Appraiser - sales layer (gis.pbcgov.org)',
    home: 'https://pbcpao.gov/',
    cities: ['Boca Raton', 'Boynton Beach', 'Delray Beach', 'Wellington', 'West Palm Beach', 'Jupiter', 'Lake Worth', 'Greenacres', 'Palm Beach Gardens'],
    run: palmBeach,
  },
];
