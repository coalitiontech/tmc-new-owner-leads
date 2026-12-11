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

// ----------------------------------------------------------- Port St. Lucie
// City of Port St. Lucie parcel layer (St. Lucie County appraiser data). It
// carries sale, owner and site address but no mailing address or deed type.
const PSL_LAYER = 'https://services1.arcgis.com/YdUP5V6WwzeG8T8r/arcgis/rest/services/RE_PARCELS_WEB/FeatureServer/0';
const DOR_USE = { '00': 'Vacant', '01': 'Single family', '02': 'Mobile home', '03': 'Multifamily 10+', '04': 'Condominium', '05': 'Cooperative', '08': 'Multifamily' };

async function portStLucie() {
  const { rows, max } = await arcgisWindow(PSL_LAYER, {
    dateField: 'SaleDate',
    where: 'SalePrice > 100',
    outFields: 'PARCELID,Owner1,Owner2,ADDRESS,STR_ZIP,SaleDate,SalePrice,NALCode,LUC,YearBuilt,TotalValue,FinishedArea,LegalDescription,Book,Page,VACANT,TotalLand,LandUnitType',
  });
  const leads = rows.map((r) => {
    const use = DOR_USE[String(r.LUC || '').slice(0, 2)] || 'Other (' + r.LUC + ')';
    return {
      id: 'PSL-' + r.PARCELID + '-' + r.SaleDate,
      source: 'psl',
      county: 'St. Lucie',
      parcel: r.PARCELID,
      saleDate: isoDate(r.SaleDate),
      price: num(r.SalePrice),
      deed: '',
      qualified: r.NALCode === '0001' ? true : null,
      owner1: cleanName(r.Owner1).toUpperCase(),
      owner2: cleanName(r.Owner2).toUpperCase(),
      nameOrder: 'first-last',
      siteAddress: clean(r.ADDRESS),
      city: 'Port St. Lucie',
      zip: clean(r.STR_ZIP),
      mail: { line1: '', city: '', state: '', zip: '' },
      propertyType: propertyType(use),
      useRaw: use + (r.FinishedArea ? `, ${Number(r.FinishedArea).toLocaleString('en-US')} sq ft` : ''),
      yearBuilt: r.YearBuilt || null,
      marketValue: r.TotalValue ?? null,
      subdivision: titleCase(clean(r.LegalDescription).split(/ BLK | LOT /)[0]),
      acres: r.LandUnitType === 'SqFt' && r.TotalLand ? Math.round((r.TotalLand / 43560) * 100) / 100 : null,
      bookPage: r.Book ? `${r.Book}/${r.Page}` : '',
      recordUrl: 'https://www.paslc.gov/',
    };
  });
  return { leads, dataThrough: max };
}

// ------------------------------------------------------------------ Broward
// Broward County Property Appraiser public map service. Sales and parcel info
// are separate tables joined on folio. The service name carries a version
// (e.g. BCPA_EXTERNAL_JAN26), so the newest one is discovered at run time.
// No mailing address or deed type is published here.
const BCPA_ROOT = 'https://gisweb-adapters.bcpa.net/arcgis/rest/services';
const BCPA_CITY = { FL: 'Fort Lauderdale', PB: 'Pompano Beach' };

async function getJson(url, tries = 4) {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (e) {
      if (i >= tries - 1) throw e;
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
  }
}

async function bcpaTables() {
  let name = 'BCPA_EXTERNAL_JAN26';
  try {
    const list = await getJson(BCPA_ROOT + '?f=json', 2);
    const ext = (list.services || []).map((s) => s.name).filter((n) => /^BCPA_EXTERNAL_/.test(n));
    const ver = (n) => { const m = n.match(/_(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(\d\d)$/); return m ? Number(m[2]) * 12 + 'JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC'.indexOf(m[1]) / 3 : -1; };
    if (ext.length) name = ext.sort((a, b) => ver(a) - ver(b)).pop();
  } catch (e) { /* keep the known name */ }
  const svc = await getJson(`${BCPA_ROOT}/${name}/MapServer?f=json`);
  const tables = (svc.tables || []).concat(svc.layers || []);
  const find = (suffix) => (tables.find((t) => t.name.endsWith(suffix)) || {}).id;
  const sales = find('.BCPA_SALES') ?? 37;
  const info = find('.BCPA_INFO') ?? 36;
  return { sales: `${BCPA_ROOT}/${name}/MapServer/${sales}`, info: `${BCPA_ROOT}/${name}/MapServer/${info}` };
}

async function broward() {
  const t = await bcpaTables();
  // Whole-table statistics fail on this server; look back 45 days instead.
  const since = isoDate(Date.now() - 45 * DAY);
  const first = await arcgis(t.sales + '/query', { where: `SALE_DATE >= DATE '${since}'`, outFields: 'SALE_DATE', orderByFields: 'SALE_DATE DESC', resultRecordCount: '1' }, 4);
  const maxMs = first.features?.[0]?.attributes?.SALE_DATE;
  if (!maxMs) return { leads: [], dataThrough: null };
  const from = isoDate(maxMs - (WINDOW_DAYS - 1) * DAY);
  const sales = [];
  for (let off = 0; off < 20000; off += 1000) {
    const r = await arcgis(t.sales + '/query', { where: `SALE_DATE >= DATE '${from}'`, outFields: '*', orderByFields: 'SALE_DATE DESC', resultOffset: String(off), resultRecordCount: '1000' }, 4);
    const f = (r.features || []).map((x) => x.attributes);
    sales.push(...f);
    if (f.length < 1000) break;
  }
  const folios = [...new Set(sales.map((s) => s.FOLIO_NUMBER))];
  const info = {};
  for (let i = 0; i < folios.length; i += 150) {
    const r = await arcgis(t.info + '/query', {
      where: `FOLIO_NUMBER IN (${folios.slice(i, i + 150).map((f) => `'${f}'`).join(',')}) AND SITUS_CITY IN ('FL','PB')`,
      outFields: 'FOLIO_NUMBER,NAME_LINE_1,USE_CODE,SITUS_STREET_NUMBER,SITUS_STREET_DIRECTION,SITUS_STREET_NAME,SITUS_STREET_TYPE,SITUS_STREET_POST_DIR,SITUS_UNIT_NUMBER,SITUS_CITY,SITUS_ZIP_CODE,ACTUAL_YEAR_BUILT,BLDG_YEAR_BUILT,JUST_BUILDING_VALUE,UNDER_AIR_SQFT',
    }, 4);
    for (const f of r.features || []) info[f.attributes.FOLIO_NUMBER] = f.attributes;
  }
  const leads = [];
  for (const s of sales) {
    const p = info[s.FOLIO_NUMBER];
    if (!p) continue;
    const use = DOR_USE[String(p.USE_CODE || '').padStart(2, '0').slice(0, 2)] || 'Other (' + p.USE_CODE + ')';
    const street = [p.SITUS_STREET_NUMBER, p.SITUS_STREET_DIRECTION, p.SITUS_STREET_NAME, p.SITUS_STREET_TYPE, p.SITUS_STREET_POST_DIR].map(clean).filter(Boolean).join(' ');
    leads.push({
      id: 'BCPA-' + s.FOLIO_NUMBER + '-' + s.SALE_DATE,
      source: 'bcpa',
      county: 'Broward',
      parcel: s.FOLIO_NUMBER,
      saleDate: isoDate(s.SALE_DATE),
      price: num(s.SALE_AMOUNT),
      deed: '',
      qualified: s.SALE_VER === 'Q' ? true : null,
      owner1: cleanName(String(p.NAME_LINE_1 || '').replace(/,/g, ' ')),
      owner2: '',
      siteAddress: street + (clean(p.SITUS_UNIT_NUMBER) ? ' #' + clean(p.SITUS_UNIT_NUMBER) : ''),
      city: BCPA_CITY[p.SITUS_CITY],
      zip: clean(p.SITUS_ZIP_CODE).slice(0, 5),
      mail: { line1: '', city: '', state: '', zip: '' },
      propertyType: propertyType(use),
      useRaw: use + (p.UNDER_AIR_SQFT ? `, ${Number(p.UNDER_AIR_SQFT).toLocaleString('en-US')} sq ft` : ''),
      yearBuilt: Number(p.ACTUAL_YEAR_BUILT || p.BLDG_YEAR_BUILT) || null,
      marketValue: null,
      subdivision: '',
      acres: null,
      bookPage: '',
      recordUrl: 'https://web.bcpa.net/BcpaClient/#/Record-Search',
    });
  }
  return { leads, dataThrough: isoDate(maxMs) };
}

// ------------------------------------------------------------------- Martin
// Martin County GIS publishes recorded sales by appraiser account (AIN) with
// price and book/page, and address points carry the same AIN. The buyer's
// name and property type are not published, so those leads are addressed to
// "the new homeowner".
const MARTIN = 'https://geoweb.martin.fl.us/arcgis/rest/services';
const MARTIN_SALES = MARTIN + '/Land_Records/Parcel_Sales_test/MapServer/0';
const MARTIN_ADDR = MARTIN + '/geocoding/address_points/MapServer/0';

async function martin() {
  const { rows, max } = await arcgisWindow(MARTIN_SALES, {
    dateField: 'RECORD_DATE1',
    where: 'CONSIDERATION1 > 100',
    outFields: 'AIN,RECORD_DATE1,CONSIDERATION1,BOOK1,PAGE1',
  });
  const ains = [...new Set(rows.map((r) => String(r.AIN)))];
  const addr = {};
  for (let i = 0; i < ains.length; i += 150) {
    const r = await arcgis(MARTIN_ADDR + '/query', {
      where: `AIN IN (${ains.slice(i, i + 150).map((a) => `'${a}'`).join(',')}) AND (ZIP_CODE = '33455' OR CITY_NAME = 'HOBE SOUND')`,
      outFields: 'AIN,PARCEL,ST_NO,PREFIX,STREET,STREET_TYP,POSTDIR,SUITE,CITY_NAME,ZIP_CODE,SUBDIVISIO',
      returnGeometry: 'false',
    });
    for (const f of r.features || []) if (!addr[f.attributes.AIN]) addr[f.attributes.AIN] = f.attributes;
  }
  const leads = [];
  for (const r of rows) {
    const a = addr[String(r.AIN)];
    if (!a) continue;
    const street = [a.ST_NO != null ? String(Math.round(a.ST_NO)) : '', a.PREFIX, a.STREET, a.STREET_TYP, a.POSTDIR].map(clean).filter(Boolean).join(' ');
    leads.push({
      id: 'MC-' + r.AIN + '-' + r.RECORD_DATE1,
      source: 'martin',
      county: 'Martin',
      parcel: clean(a.PARCEL) || String(r.AIN),
      saleDate: isoDate(r.RECORD_DATE1),
      price: num(r.CONSIDERATION1),
      deed: '',
      qualified: null,
      owner1: '',
      owner2: '',
      siteAddress: street + (clean(a.SUITE) ? ' #' + clean(a.SUITE) : ''),
      city: 'Hobe Sound',
      zip: clean(a.ZIP_CODE),
      mail: { line1: '', city: '', state: '', zip: '' },
      propertyType: 'Unknown',
      useRaw: '',
      yearBuilt: null,
      marketValue: null,
      subdivision: titleCase(a.SUBDIVISIO),
      acres: null,
      bookPage: r.BOOK1 ? `${clean(r.BOOK1)}/${clean(r.PAGE1)}` : '',
      recordUrl: 'https://www.pa.martin.fl.us/',
    });
  }
  return { leads, dataThrough: max };
}

// ------------------------------------------------------------ Indian River
// Indian River County Property Appraiser parcel layer: current owner, mailing
// address and last sale. Sales carry a year and month only, and the server
// sends no CORS headers, so it refreshes on the daily job, not in the browser.
const IRC_LAYER = 'https://gisportal.ircgov.com/server3/rest/services/IRCPA/Parcels_MS/MapServer/0';

async function indianRiver() {
  const yr = new Date().getUTCFullYear();
  const st = await arcgis(IRC_LAYER + '/query', {
    where: `SALE_YEAR >= ${yr - 1} AND AD_CITY = 'VERO BEACH'`,
    outStatistics: JSON.stringify([{ statisticType: 'count', onStatisticField: 'OBJECTID', outStatisticFieldName: 'N' }]),
    groupByFieldsForStatistics: 'SALE_YEAR,SALE_MONTH',
  });
  const months = (st.features || []).map((f) => f.attributes).map((a) => [a.SALE_YEAR ?? a.sale_year, a.SALE_MONTH ?? a.sale_month]).filter((m) => m[0] && m[1]);
  if (!months.length) return { leads: [], dataThrough: null };
  months.sort((a, b) => a[0] * 12 + a[1] - (b[0] * 12 + b[1]));
  const [y, m] = months[months.length - 1];
  const ids = (await arcgis(IRC_LAYER + '/query', { where: `SALE_YEAR = ${y} AND SALE_MONTH = ${m} AND AD_CITY = 'VERO BEACH'`, returnIdsOnly: 'true' })).objectIds || [];
  const rows = [];
  for (let i = 0; i < ids.length; i += 250) {
    const r = await arcgis(IRC_LAYER + '/query', {
      objectIds: ids.slice(i, i + 250).join(','), returnGeometry: 'false',
      outFields: 'PP_PIN,OWNER_NAME,SITE_ADDR,AD_UNIT,AD_ZIP,PROPUSE_CD,DOR_DESC,SUBDIV_NME,SALE_YEAR,SALE_MONTH,SALE_PRICE,LAND_ACRES,CAMA_VALUE,ACT_YEAR,OWN_ADDR1,OWN_ADDR2,OWN_CITY,OWN_STATE,OWN_ZIP,LINK_TO_PA2',
    });
    for (const f of r.features || []) rows.push(f.attributes);
  }
  const mm = String(m).padStart(2, '0');
  const leads = rows.map((r) => ({
    id: 'IRC-' + r.PP_PIN + '-' + y + mm,
    source: 'irc',
    county: 'Indian River',
    parcel: clean(r.PP_PIN).replace(/\.0$/, ''),
    saleDate: `${y}-${mm}-01`,
    dateApprox: 'month',
    price: num(r.SALE_PRICE),
    deed: '',
    qualified: null,
    owner1: cleanName(String(r.OWNER_NAME || '').replace(/,/g, ' ')),
    owner2: '',
    siteAddress: clean(r.SITE_ADDR) + (clean(r.AD_UNIT) ? ' #' + clean(r.AD_UNIT) : ''),
    city: 'Vero Beach',
    zip: clean(r.AD_ZIP),
    mail: { line1: [clean(r.OWN_ADDR1), clean(r.OWN_ADDR2)].filter(Boolean).join(', '), city: titleCase(r.OWN_CITY), state: clean(r.OWN_STATE).toUpperCase(), zip: clean(r.OWN_ZIP).slice(0, 5) },
    propertyType: propertyType(r.DOR_DESC),
    useRaw: titleCase(r.DOR_DESC),
    yearBuilt: r.ACT_YEAR || null,
    marketValue: r.CAMA_VALUE ?? null,
    subdivision: titleCase(r.SUBDIV_NME),
    acres: r.LAND_ACRES ?? null,
    bookPage: '',
    recordUrl: clean(r.LINK_TO_PA2) || 'https://www.ircpa.org/',
  }));
  return { leads, dataThrough: `${y}-${mm}-01` };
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
  {
    id: 'psl',
    county: 'St. Lucie',
    name: 'City of Port St. Lucie parcel layer with St. Lucie County appraiser sales (services1.arcgis.com)',
    home: 'https://www.paslc.gov/',
    cities: ['Port St. Lucie'],
    run: portStLucie,
  },
  {
    id: 'bcpa',
    county: 'Broward',
    name: 'Broward County Property Appraiser public map service (gisweb-adapters.bcpa.net)',
    home: 'https://web.bcpa.net/',
    cities: ['Fort Lauderdale', 'Pompano Beach'],
    run: broward,
  },
  {
    id: 'martin',
    county: 'Martin',
    name: 'Martin County GIS recorded sales joined to address points (geoweb.martin.fl.us)',
    home: 'https://www.pa.martin.fl.us/',
    cities: ['Hobe Sound'],
    run: martin,
  },
  {
    id: 'irc',
    county: 'Indian River',
    name: 'Indian River County Property Appraiser parcel layer (gisportal.ircgov.com)',
    home: 'https://www.ircpa.org/',
    cities: ['Vero Beach'],
    serverOnly: true,
    run: indianRiver,
  },
];
