// Lead normalisation helpers and scoring. Shared by the Node fetcher and the
// browser (the build step inlines this file), so keep it dependency-free.

export const TARGET_CITIES = [
  'Boca Raton', 'Boynton Beach', 'Delray Beach', 'Wellington', 'West Palm Beach',
  'Jupiter', 'Port St. Lucie', 'Lake Worth', 'Fort Lauderdale', 'Greenacres',
  'Hobe Sound', 'Palm Beach Gardens', 'Pompano Beach', 'Vero Beach',
];

const CITY_ALIASES = {
  'LAKE WORTH BEACH': 'Lake Worth',
  'PORT SAINT LUCIE': 'Port St. Lucie',
  'PORT ST LUCIE': 'Port St. Lucie',
  'PT ST LUCIE': 'Port St. Lucie',
  'FT LAUDERDALE': 'Fort Lauderdale',
  'PALM BCH GARDENS': 'Palm Beach Gardens',
  'PALM BEACH GDNS': 'Palm Beach Gardens',
};

export function matchCity(raw) {
  if (!raw) return null;
  const up = String(raw).toUpperCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();
  if (CITY_ALIASES[up]) return CITY_ALIASES[up];
  return TARGET_CITIES.find((c) => c.toUpperCase().replace(/\./g, '') === up) || null;
}

export const WINDOW_DAYS = 30;

export const DAY = 86400000;
export const isoDate = (ms) => new Date(ms).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

export function titleCase(s) {
  if (!s) return '';
  return String(s).toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\b(Llc|Lp|Inc|Pa|Ii|Iii|Iv|Us|Usa|Fl|Na|Tr)\b/g, (m) => m.toUpperCase());
}

export function propertyType(raw) {
  const u = String(raw || '').toUpperCase();
  if (/VACANT|LAND|AG CLASS|RIVER|LAKES/.test(u)) return 'Vacant / Ag';
  if (/MOBILE|MANUFACTURED|MHT|MODULAR/.test(u)) return 'Mobile home';
  if (/TOWNHO/.test(u)) return 'Townhouse';
  if (/CONDO|COOP|CO-OP/.test(u) && !/OFF|WAREH|MEDIC|MARINA|STORE|COMM/.test(u)) return 'Condo';
  if (/MULTI|DUPLEX|TRIPLEX|QUAD/.test(u)) return 'Multifamily';
  if (/SINGLE|SFR|RESIDENTIAL|ZERO LOT/.test(u) && !/COMM/.test(u)) return 'Single family';
  return 'Non-residential';
}

export const RESIDENTIAL = ['Single family', 'Townhouse', 'Condo', 'Multifamily', 'Mobile home', 'Unknown'];

const COMPANY = /\b(LLC|L L C|INC|CORP|CORPORATION|COMPANY|CO\b|LTD|LP|LLLP|L P|PARTNERS|PARTNERSHIP|HOLDINGS|PROPERTIES|INVESTMENTS?|VENTURES|GROUP|ENTERPRISES|REALTY|HOMES|DEVELOPMENT|BUILDERS|CAPITAL|EQUITY|FUND|ASSETS|MANAGEMENT|ASSOCIATION|ASSN|CHURCH|MINISTRIES|FOUNDATION|PROJECT|OPPORTUNITY)\b/;
const INSTITUTION = /\b(BANK|MORTGAGE|FEDERAL|FANNIE|FREDDIE|NATIONAL ASSOCIATION|SECRETARY OF|HOUSING AND URBAN|HUD|COUNTY|CITY OF|STATE OF|SCHOOL BOARD|AUTHORITY|DISTRICT|UNITED STATES|LENDING|LOAN|SERVICING|CREDIT UNION)\b/;
const TRUST = /\b(TRUST|TRUSTEE|TR|TRS|REVOCABLE|REV|LIVING|ESTATE)\b/;

export function ownerType(name) {
  const u = String(name || '').toUpperCase();
  if (!u) return 'Unknown';
  if (INSTITUTION.test(u)) return 'Bank / Gov';
  if (COMPANY.test(u)) return 'Company';
  if (TRUST.test(u)) return 'Trust';
  return 'Individual';
}

const DEED_LABELS = {
  WD: 'Warranty deed', SW: 'Special warranty deed', SWD: 'Special warranty deed',
  QC: 'Quit claim', QCD: 'Quit claim', CT: 'Certificate of title', TD: 'Tax deed',
  LE: 'Life estate deed', PR: 'Personal rep. deed', DT: "Trustee's deed", TRD: "Trustee's deed",
  SA: 'Sale by agreement', RD: 'Re-recorded deed', GD: 'Guardian deed', PL: 'Plat', DL: 'Deed in lieu',
  FJ: 'Final judgment', CD: 'Corrective deed', ED: 'Executor deed', DD: 'Deed',
};
export const deedLabel = (code) => DEED_LABELS[String(code || '').toUpperCase()] || (code ? String(code) : '');

// Parse "CITY ST 12345 6789" or "CITY, ST 12345" style mailing last lines.
export function parseCityStateZip(line) {
  const m = String(line || '').trim().match(/^(.*?)[,\s]+([A-Z]{2})\s+(\d{5})(?:[-\s]?(\d{4}))?$/i);
  if (!m) return { city: titleCase(line), state: '', zip: '' };
  return { city: titleCase(m[1]), state: m[2].toUpperCase(), zip: m[3] };
}

const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// Score 0-100. Each rule records a short reason the rep can read.
export function scoreLead(lead, today) {
  let s = 0;
  const why = [];
  const add = (pts, text) => { s += pts; why.push((pts >= 0 ? '+' : '') + pts + ' ' + text); };

  const price = lead.price || 0;
  const nominal = price < 1000;
  const armsLength = lead.qualified === true || (!nominal && ['WD', 'SW', 'SWD'].includes(lead.deed));
  if (armsLength && !nominal) add(25, 'arm\'s-length sale');
  else if (nominal) add(-25, 'nominal price, likely family/estate transfer');
  else if (lead.qualified == null && price >= 50000) add(20, 'market-priced sale (county does not flag qualification)');
  else add(5, 'market-priced, unqualified sale');

  if (['QC', 'QCD', 'LE', 'CD', 'RD', 'PL'].includes(lead.deed)) add(-15, deedLabel(lead.deed).toLowerCase());
  if (['CT', 'TD', 'FJ', 'DL'].includes(lead.deed)) add(-5, 'foreclosure / tax deed');

  const ot = lead.ownerType;
  if (ot === 'Individual') add(20, 'individual buyer');
  else if (ot === 'Trust') add(12, 'personal trust buyer');
  else if (ot === 'Company') add(-5, 'company / investor buyer');
  else if (ot === 'Bank / Gov') add(-30, 'bank or government buyer');

  const pt = lead.propertyType;
  if (pt === 'Single family') add(20, 'single-family home');
  else if (pt === 'Townhouse') add(15, 'townhouse');
  else if (pt === 'Condo') add(8, 'condo (building may have security)');
  else if (pt === 'Multifamily') add(6, 'small multifamily');
  else if (pt === 'Mobile home') add(3, 'mobile home');
  else if (pt === 'Unknown') add(5, 'property type not published');
  else add(-30, 'not a residence');

  if (price >= 1000000) add(15, 'price $1M+');
  else if (price >= 500000) add(12, 'price $500K-$1M');
  else if (price >= 300000) add(8, 'price $300K-$500K');
  else if (price >= 1000) add(4, 'price under $300K');

  if (lead.occupancy === 'Owner-occupied') add(10, 'mailing address is the home');
  else if (lead.occupancy === 'Seasonal / out of state') add(8, 'out-of-state owner, remote monitoring fit');
  else if (lead.occupancy === 'Absentee (FL)') add(0, 'mails elsewhere in FL');

  const age = daysBetween(lead.saleDate, today);
  if (age <= 14) add(10, 'sold in last 2 weeks');
  else if (age <= 30) add(6, 'sold in last 30 days');
  else if (age <= 60) add(3, 'sold in last 60 days');

  if (lead.yearBuilt && Number(lead.yearBuilt) >= new Date(today).getUTCFullYear() - 2) add(5, 'new construction');

  s = Math.max(0, Math.min(100, s));
  const grade = s >= 70 ? 'A' : s >= 50 ? 'B' : s >= 30 ? 'C' : 'D';
  return { score: s, grade, reasons: why };
}

export function pitchFor(lead) {
  if (lead.propertyType === 'Non-residential' || lead.propertyType === 'Vacant / Ag') return 'Not a home - skip';
  if (!lead.owner1) return 'Buyer name not yet published - mail "To the new homeowner"';
  if (lead.ownerType === 'Company') return 'Investor / rental - pitch landlord monitoring & leak sensors';
  if (lead.occupancy === 'Seasonal / out of state') return 'Seasonal owner - remote video, freeze/flood & hurricane monitoring';
  if (lead.yearBuilt && Number(lead.yearBuilt) >= new Date().getUTCFullYear() - 2) return 'New build - pre-wire / smart-home install';
  if ((lead.price || 0) >= 1000000) return 'High-value home - full camera + monitored alarm package';
  if (lead.propertyType === 'Condo') return 'Condo - in-unit alarm, door/window sensors';
  return 'New homeowner - change codes, replace prior owner\'s system';
}

export function classifyOccupancy(siteAddr, mail) {
  if (!mail || !mail.line1) return 'Unknown';
  if (mail.state && mail.state !== 'FL') return 'Seasonal / out of state';
  const a = norm(siteAddr).replace(/(APT|UNIT|STE)/g, '');
  const b = norm(mail.line1).replace(/(APT|UNIT|STE)/g, '');
  if (a && b && (a === b || a.startsWith(b) || b.startsWith(a))) return 'Owner-occupied';
  // Compare house number + first street word as a looser check.
  const ka = String(siteAddr || '').toUpperCase().split(/\s+/).slice(0, 2).join(' ');
  const kb = String(mail.line1 || '').toUpperCase().split(/\s+/).slice(0, 2).join(' ');
  if (ka && ka === kb) return 'Owner-occupied';
  return 'Absentee (FL)';
}

// Fill derived fields, score, and drop rows outside the target area.
export function finalize(leads, today) {
  const out = [];
  for (const l of leads) {
    if (!l.city) continue;
    l.ownerType = ownerType(l.owner1);
    l.occupancy = classifyOccupancy(l.siteAddress, l.mail);
    l.deedLabel = deedLabel(l.deed);
    Object.assign(l, scoreLead(l, today));
    l.pitch = pitchFor(l);
    out.push(l);
  }
  return out;
}

// Keep the latest WINDOW_DAYS of sales each source has published.
export function windowFor(leads) {
  if (!leads.length) return { from: null, to: null, rows: [] };
  const to = leads.reduce((m, l) => (l.saleDate > m ? l.saleDate : m), '0000');
  const cut = isoDate(Date.parse(to) - (WINDOW_DAYS - 1) * DAY);
  const rows = leads.filter((l) => l.saleDate >= cut);
  const from = rows.reduce((m, l) => (l.saleDate < m ? l.saleDate : m), to);
  return { from, to, rows };
}
