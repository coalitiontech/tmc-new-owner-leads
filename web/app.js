(function () {
  'use strict';
  const L = window.LeadLib;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => (n == null ? '' : '$' + Math.round(n).toLocaleString('en-US'));
  const fmtDate = (d) => (d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');
  const short = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const todayIso = () => new Date().toISOString().slice(0, 10);

  const CACHE = 'tmc-leads-cache-v1';
  const STATUS = 'tmc-lead-status-v1';
  const STATUSES = ['New', 'Called', 'Left voicemail', 'Mailed', 'Appointment set', 'Customer', 'Not interested', 'Do not contact'];

  let data = window.__DATA__ || { meta: { sources: [] }, leads: [] };
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE) || 'null');
    if (cached && cached.meta && cached.meta.generatedAt > data.meta.generatedAt) data = cached;
  } catch (e) { /* ignore */ }
  let status = {};
  try { status = JSON.parse(localStorage.getItem(STATUS) || '{}'); } catch (e) { status = {}; }
  const saveStatus = () => { try { localStorage.setItem(STATUS, JSON.stringify(status)); } catch (e) { /* full */ } };
  const statusOf = (l) => (status[l.id] && status[l.id].s) || 'New';

  const COLS = [
    { k: 'grade', t: 'Grade', v: (l) => l.score, r: (l) => `<span class="grade g-${l.grade}" title="Score ${l.score}">${l.grade}</span>` },
    { k: 'score', t: 'Score', num: 1, v: (l) => l.score },
    { k: 'saleDate', t: 'Sold', v: (l) => l.saleDate, r: (l) => saleWhen(l) },
    { k: 'owner1', t: 'New owner', v: (l) => l.owner1, r: (l) => `<span class="owner">${l.owner1 ? esc(L.titleCase(l.owner1)) : '<span class="muted">New homeowner</span>'}</span>${l.owner2 ? ' <span class="muted">&amp; ' + esc(L.titleCase(l.owner2)) + '</span>' : ''}` },
    { k: 'siteAddress', t: 'Property', v: (l) => l.siteAddress, r: (l) => esc(L.titleCase(l.siteAddress)) },
    { k: 'city', t: 'City', v: (l) => l.city },
    { k: 'propertyType', t: 'Type', v: (l) => l.propertyType },
    { k: 'price', t: 'Price', num: 1, v: (l) => l.price || 0, r: (l) => (l.price && l.price >= 1000 ? money(l.price) : '<span class="muted">' + money(l.price) + '</span>') },
    { k: 'occupancy', t: 'Occupancy', v: (l) => l.occupancy },
    { k: 'mail', t: 'Mailing address', v: (l) => mailLine(l), r: (l) => esc(mailLine(l)) },
    { k: 'deed', t: 'Deed', v: (l) => l.deed, r: (l) => `<span title="${esc(l.deedLabel)}">${esc(l.deed)}</span>` },
    { k: 'status', t: 'Status', v: (l) => statusOf(l), r: (l) => (statusOf(l) === 'New' ? '<span class="muted">New</span>' : `<span class="status">${esc(statusOf(l))}</span>`) },
    { k: 'county', t: 'Source', v: (l) => l.county, r: (l) => `<a href="${esc(l.recordUrl)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${esc(l.county)}</a>` },
  ];

  function saleWhen(l) {
    if (l.dateApprox === 'month') return new Date(l.saleDate + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
    return fmtDate(l.saleDate);
  }

  function mailLine(l) {
    const m = l.mail || {};
    return [L.titleCase(m.line1), [m.city, m.state].filter(Boolean).join(', '), m.zip].filter(Boolean).join(' ').replace(/ ,/g, ',');
  }

  // ---------------------------------------------------------------- filters
  const GROUPS = {
    grade: { el: 'f-grade', key: (l) => l.grade, order: ['A', 'B', 'C', 'D'], label: { A: 'A  (70+)', B: 'B  (50-69)', C: 'C  (30-49)', D: 'D  (non-leads)' }, def: ['A', 'B', 'C'] },
    city: { el: 'f-city', key: (l) => l.city, order: L.TARGET_CITIES.slice().sort() },
    type: { el: 'f-type', key: (l) => l.propertyType, order: ['Single family', 'Townhouse', 'Condo', 'Multifamily', 'Mobile home', 'Unknown', 'Vacant / Ag', 'Non-residential'], def: L.RESIDENTIAL },
    owner: { el: 'f-owner', key: (l) => l.ownerType, order: ['Individual', 'Trust', 'Company', 'Bank / Gov', 'Unknown'], def: ['Individual', 'Trust', 'Company', 'Unknown'] },
    occ: { el: 'f-occ', key: (l) => l.occupancy, order: ['Owner-occupied', 'Seasonal / out of state', 'Absentee (FL)', 'Unknown'] },
    status: { el: 'f-status', key: (l) => statusOf(l), order: STATUSES, def: STATUSES.filter((s) => s !== 'Do not contact') },
  };
  const F = {};
  function resetFilters() {
    for (const [g, cfg] of Object.entries(GROUPS)) F[g] = new Set(cfg.def || cfg.order);
    F.q = ''; F.pmin = null; F.pmax = null; F.dfrom = ''; F.dto = '';
    ['q', 'pmin', 'pmax', 'dfrom', 'dto'].forEach((id) => { $(id).value = ''; });
  }

  function passes(l, skip) {
    for (const g of Object.keys(GROUPS)) if (g !== skip && !F[g].has(GROUPS[g].key(l))) return false;
    if (F.pmin != null && (l.price || 0) < F.pmin) return false;
    if (F.pmax != null && (l.price || 0) > F.pmax) return false;
    if (F.dfrom && l.saleDate < F.dfrom) return false;
    if (F.dto && l.saleDate > F.dto) return false;
    if (F.q) {
      const hay = (l.owner1 + ' ' + l.owner2 + ' ' + l.siteAddress + ' ' + l.parcel + ' ' + (l.mail && l.mail.line1) + ' ' + l.subdivision).toUpperCase();
      if (!F.q.split(/\s+/).every((w) => hay.includes(w))) return false;
    }
    return true;
  }

  const COUNTY_OF = {};
  (data.meta.sources || []).forEach((s) => (s.cities || []).forEach((c) => { COUNTY_OF[c] = s.county; }));

  function renderFilters() {
    for (const [g, cfg] of Object.entries(GROUPS)) {
      const counts = {};
      for (const l of data.leads) if (passes(l, g)) { const k = cfg.key(l); counts[k] = (counts[k] || 0) + 1; }
      let html = '';
      let lastCounty = null;
      const order = g === 'city'
        ? cfg.order.slice().sort((a, b) => (COUNTY_OF[a] || 'z').localeCompare(COUNTY_OF[b] || 'z') || a.localeCompare(b))
        : cfg.order;
      for (const k of order) {
        if (g === 'city' && COUNTY_OF[k] !== lastCounty) { lastCounty = COUNTY_OF[k]; html += `<div class="county">${esc(lastCounty || 'No source yet')}</div>`; }
        html += `<label class="opt"><input type="checkbox" data-g="${g}" value="${esc(k)}"${F[g].has(k) ? ' checked' : ''}>${esc((cfg.label && cfg.label[k]) || k)}<span class="n">${(counts[k] || 0).toLocaleString()}</span></label>`;
      }
      $(cfg.el).innerHTML = html;
    }
  }

  // ---------------------------------------------------------------- table
  let sort = { k: 'score', dir: 'desc' };
  let limit = 300;
  let view = [];
  let selected = null;

  function renderHead() {
    $('head').innerHTML = COLS.map((c) => `<th data-k="${c.k}"${c.num ? ' class="num"' : ''}${sort.k === c.k ? ` data-dir="${sort.dir}"` : ''}>${c.t}</th>`).join('');
  }

  function compute() {
    view = data.leads.filter((l) => passes(l));
    const col = COLS.find((c) => c.k === sort.k);
    const m = sort.dir === 'asc' ? 1 : -1;
    view.sort((a, b) => {
      const x = col.v(a), y = col.v(b);
      const d = typeof x === 'number' && typeof y === 'number' ? x - y : String(x || '').localeCompare(String(y || ''));
      return d * m || b.saleDate.localeCompare(a.saleDate);
    });
  }

  function renderRows() {
    const rows = view.slice(0, limit).map((l) =>
      `<tr data-id="${esc(l.id)}"${selected === l.id ? ' class="sel"' : ''}>` +
      COLS.map((c) => `<td${c.num ? ' class="num"' : ''}>${c.r ? c.r(l) : esc(c.v(l))}</td>`).join('') + '</tr>');
    $('rows').innerHTML = rows.join('') || `<tr><td colspan="${COLS.length}" class="muted" style="padding:20px">No leads match these filters.</td></tr>`;
    $('more').hidden = view.length <= limit;
    $('more').textContent = `Show ${Math.min(300, view.length - limit).toLocaleString()} more`;
  }

  function median(a) { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); const i = s.length >> 1; return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2; }

  function renderStats() {
    const prices = view.map((l) => l.price).filter((p) => p >= 1000);
    const through = (data.meta.sources || []).filter((s) => s.dataThrough).map((s) => s.dataThrough).sort().pop();
    const cells = [
      [view.length.toLocaleString(), 'Leads in view'],
      [view.filter((l) => l.grade === 'A').length.toLocaleString(), 'Grade A'],
      [view.filter((l) => l.occupancy === 'Owner-occupied').length.toLocaleString(), 'Owner-occupied'],
      [view.filter((l) => l.occupancy === 'Seasonal / out of state').length.toLocaleString(), 'Out-of-state owners'],
      [money(median(prices)) || '-', 'Median sale price'],
      [view.filter((l) => statusOf(l) !== 'New').length.toLocaleString(), 'Worked so far'],
    ];
    $('strip').innerHTML = cells.map(([b, s]) => `<div><b>${b}</b><span>${s}</span></div>`).join('');
    $('count').innerHTML = `<b>${view.length.toLocaleString()}</b> of ${data.leads.length.toLocaleString()} sales`;
  }

  function renderChart() {
    const svg = $('chart');
    const byDay = {};
    for (const l of view) byDay[l.saleDate] = (byDay[l.saleDate] || 0) + 1;
    const days = Object.keys(byDay).sort();
    if (!days.length) { svg.innerHTML = ''; return; }
    const all = [];
    for (let t = Date.parse(days[0]); t <= Date.parse(days[days.length - 1]); t += 864e5) all.push(new Date(t).toISOString().slice(0, 10));
    const W = 600, H = 48, pad = 0, max = Math.max(...all.map((d) => byDay[d] || 0));
    const bw = W / all.length;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    let out = '';
    all.forEach((d, i) => {
      const n = byDay[d] || 0, h = max ? ((H - pad - 2) * n) / max : 0;
      out += `<rect x="${(i * bw + 0.5).toFixed(2)}" y="${(H - pad - h).toFixed(2)}" width="${Math.max(1, bw - 1.5).toFixed(2)}" height="${h.toFixed(2)}"${F.dfrom === d && F.dto === d ? ' class="hi"' : ''} data-d="${d}"><title>${short(d)}: ${n} sales</title></rect>`;
    });
    svg.innerHTML = out;
    $('chartx').innerHTML = `<span>${short(all[0])}</span><span>${short(all[Math.floor(all.length / 2)])}</span><span>${short(all[all.length - 1])}</span>`;
  }

  function renderMeta() {
    const src = data.meta.sources || [];
    const through = src.filter((s) => s.dataThrough).map((s) => s.dataThrough).sort();
    const gen = data.meta.generatedAt ? new Date(data.meta.generatedAt) : null;
    $('fresh').innerHTML = gen
      ? `Pulled <b>${gen.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</b><br>Sales through <b>${through.length ? fmtDate(through[through.length - 1]) : '-'}</b>`
      : 'No data yet';
    const notes = [];
    const lagging = src.filter((s) => s.dataThrough && (Date.parse(todayIso()) - Date.parse(s.dataThrough)) / 864e5 > 21);
    if (lagging.length) notes.push(`<div class="notice">County appraisers post sales several weeks after the deed is recorded, so each county shows the <b>latest 30 days it has published</b>. ${lagging.map((s) => `${esc(s.county)}: sales through ${fmtDate(s.dataThrough)}`).join('; ')}. New sales appear automatically as the county releases them.</div>`);
    src.filter((s) => s.status === 'error').forEach((s) => notes.push(`<div class="notice err">${esc(s.county)} could not be reached on the last pull (${esc(s.error)}). Its leads will return on the next refresh.</div>`));
    $('notices').innerHTML = notes.join('');
    $('footer').innerHTML =
      '<b>Sources.</b> ' + src.map((s) => `<a href="${esc(s.home)}" target="_blank" rel="noopener">${esc(s.name)}</a> - ${s.count != null ? s.count.toLocaleString() + ' sales' : ''}${s.from ? `, ${fmtDate(s.from)} to ${fmtDate(s.dataThrough)}` : ''}`).join(' &middot; ') +
      '<br><b>Coverage.</b> Broward, St. Lucie and Martin do not publish the owner\'s mailing address, so the property address is the contact address. Martin does not publish the buyer\'s name. Indian River gives the sale month only and updates on the daily job, not with Refresh now.' +
      '<br><b>Contact data.</b> Florida property records publish owner names, the property address and the owner\'s mailing address. They do not include phone numbers or email; use the skip-trace file to append them, and scrub numbers against the National and Florida Do Not Call lists before calling.' +
      '<br><b>Refresh.</b> Data refreshes automatically every morning. "Refresh now" pulls straight from the county servers in this browser.';
  }

  function render() {
    compute(); renderFilters(); renderHead(); renderRows(); renderStats(); renderChart();
  }

  // ---------------------------------------------------------------- drawer
  function openDrawer(id) {
    const l = data.leads.find((x) => x.id === id);
    if (!l) return;
    selected = id;
    document.querySelectorAll('#rows tr').forEach((tr) => tr.classList.toggle('sel', tr.dataset.id === id));
    const st = status[l.id] || {};
    const maps = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(`${l.siteAddress}, ${l.city}, FL`);
    const dl = (pairs) => '<dl>' + pairs.filter((p) => p[1] !== '' && p[1] != null).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('') + '</dl>';
    $('drawer').innerHTML = `
      <header><button class="x" data-close aria-label="Close">&times;</button>
        <h2>${esc(L.titleCase(l.owner1) || 'New homeowner')}</h2>
        <div>${esc(L.titleCase(l.siteAddress))}, ${esc(l.city)} &middot; Grade ${l.grade}, score ${l.score}</div></header>
      <section><h4>Pitch</h4><div class="pitch">${esc(l.pitch)}</div></section>
      <section><h4>Contact</h4>${dl([
        ['Owner', l.owner1 ? esc(L.titleCase(l.owner1)) : '<span class="muted" style="font-weight:400">Not yet published by the county</span>'],
        ['Co-owner', esc(L.titleCase(l.owner2))],
        ['Buyer type', esc(l.ownerType)],
        ['Mailing address', esc(mailLine(l))],
        ['Occupancy', esc(l.occupancy)],
        ['Phone / email', '<span class="muted" style="font-weight:400">Not in county records. Append with a skip-trace.</span>'],
      ])}</section>
      <section><h4>Outreach</h4>
        <select data-status>${STATUSES.map((s) => `<option${(st.s || 'New') === s ? ' selected' : ''}>${s}</option>`).join('')}</select>
        <textarea data-note placeholder="Notes (saved in this browser)">${esc(st.n || '')}</textarea></section>
      <section><h4>Sale</h4>${dl([
        ['Sale date', saleWhen(l) + (l.dateApprox === 'month' ? ' (county publishes month only)' : '')],
        ['Price', money(l.price)],
        ['Deed', esc(l.deedLabel) + (l.deed ? ` (${esc(l.deed)})` : '')],
        ['Qualified sale', l.qualified == null ? '' : l.qualified ? 'Yes, arm\'s length' : 'No'],
        ['Book / page', esc(l.bookPage)],
      ])}</section>
      <section><h4>Property</h4>${dl([
        ['Address', esc(L.titleCase(l.siteAddress)) + ', ' + esc(l.city) + (l.zip ? ' ' + esc(l.zip) : '')],
        ['Type', esc(l.useRaw || l.propertyType)],
        ['Year built', l.yearBuilt || ''],
        ['Market value', money(l.marketValue)],
        ['Subdivision', esc(l.subdivision)],
        ['Lot', l.acres ? l.acres + ' acres' : ''],
        ['Parcel', esc(l.parcel)],
        ['County', esc(l.county)],
      ])}</section>
      <section><h4>Why this grade</h4><ol>${l.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ol></section>
      <section class="acts">
        <a class="btn navy" href="${esc(l.recordUrl)}" target="_blank" rel="noopener">County record</a>
        <a class="btn line" href="${maps}" target="_blank" rel="noopener">Map</a>
        <button class="btn line" data-copy>Copy mailing label</button>
      </section>`;
    $('drawer').classList.add('open');
    $('drawer').setAttribute('aria-hidden', 'false');
    const d = $('drawer');
    d.querySelector('[data-close]').onclick = closeDrawer;
    d.querySelector('[data-status]').onchange = (e) => { status[l.id] = { ...(status[l.id] || {}), s: e.target.value, t: Date.now() }; saveStatus(); render(); };
    d.querySelector('[data-note]').onchange = (e) => { status[l.id] = { ...(status[l.id] || {}), n: e.target.value, t: Date.now() }; saveStatus(); };
    d.querySelector('[data-copy]').onclick = (e) => {
      const m = l.mail || {};
      const label = m.line1 ? `${L.titleCase(l.owner1) || 'New Homeowner'}\n${L.titleCase(m.line1)}\n${m.city}, ${m.state} ${m.zip}` : `${L.titleCase(l.owner1) || 'New Homeowner'}\n${L.titleCase(l.siteAddress)}\n${l.city}, FL ${l.zip || ''}`;
      navigator.clipboard.writeText(label).then(() => { e.target.textContent = 'Copied'; });
    };
  }
  function closeDrawer() {
    $('drawer').classList.remove('open'); $('drawer').setAttribute('aria-hidden', 'true');
    selected = null; document.querySelectorAll('#rows tr.sel').forEach((tr) => tr.classList.remove('sel'));
  }

  // ---------------------------------------------------------------- export
  function download(name, rows) {
    const csv = rows.map((r) => r.map((v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function exportCsv() {
    const head = ['Grade', 'Score', 'Sale date', 'Price', 'Deed', 'Owner 1', 'Owner 2', 'Buyer type', 'Property address', 'City', 'County', 'Property type', 'Year built', 'Market value',
      'Mailing address', 'Mailing city', 'Mailing state', 'Mailing ZIP', 'Occupancy', 'Pitch', 'Status', 'Notes', 'Parcel', 'Book/page', 'County record', 'Score reasons'];
    download(`tmc-leads-${todayIso()}.csv`, [head].concat(view.map((l) => [l.grade, l.score, l.saleDate, l.price, l.deed, l.owner1, l.owner2, l.ownerType, l.siteAddress, l.city, l.county,
      l.propertyType, l.yearBuilt, l.marketValue, l.mail.line1, l.mail.city, l.mail.state, l.mail.zip, l.occupancy, l.pitch, statusOf(l), (status[l.id] || {}).n || '', l.parcel, l.bookPage, l.recordUrl, l.reasons.join('; ')])));
  }
  // Florida appraisers list individuals as "LAST FIRST MIDDLE".
  function splitName(l) {
    if (l.ownerType !== 'Individual') return ['', '', l.owner1];
    const p = String(l.owner1).replace(/&.*$/, '').trim().split(/\s+/);
    if (l.nameOrder === 'first-last') return [L.titleCase(p.slice(0, -1).join(' ')), L.titleCase(p[p.length - 1]), ''];
    return [L.titleCase(p.slice(1).join(' ')), L.titleCase(p[0]), ''];
  }
  function exportSkip() {
    const head = ['First Name', 'Last Name', 'Entity Name', 'Property Address', 'Property City', 'Property State', 'Property Zip', 'Mailing Address', 'Mailing City', 'Mailing State', 'Mailing Zip', 'Lead ID'];
    download(`tmc-skiptrace-${todayIso()}.csv`, [head].concat(view.filter((l) => l.ownerType !== 'Bank / Gov').map((l) => {
      const [f, last, ent] = splitName(l);
      return [f, last, ent, L.titleCase(l.siteAddress), l.city, 'FL', l.zip || (l.occupancy === 'Owner-occupied' ? l.mail.zip : ''), L.titleCase(l.mail.line1), l.mail.city, l.mail.state, l.mail.zip, l.id];
    })));
  }

  // ---------------------------------------------------------------- refresh in browser
  async function refreshNow() {
    const btn = $('refresh');
    btn.disabled = true;
    const today = todayIso();
    const meta = { generatedAt: new Date().toISOString(), today, sources: [] };
    let leads = [];
    for (const s of L.SOURCES) {
      const prev = (data.meta.sources || []).find((x) => x.id === s.id);
      if (s.serverOnly) { // no CORS on this county's server: keep the daily job's rows
        if (prev) meta.sources.push(prev);
        leads = leads.concat(data.leads.filter((l) => l.source === s.id));
        continue;
      }
      btn.textContent = 'Pulling ' + s.county + '...';
      try {
        const res = await s.run();
        const win = L.windowFor(L.finalize(res.leads, today));
        leads = leads.concat(win.rows);
        meta.sources.push({ id: s.id, county: s.county, name: s.name, home: s.home, cities: s.cities, status: 'ok', count: win.rows.length, from: win.from, dataThrough: res.dataThrough || win.to });
      } catch (e) {
        meta.sources.push({ id: s.id, county: s.county, name: s.name, home: s.home, cities: s.cities, status: 'error', error: String(e.message || e), count: 0 });
        if (prev) leads = leads.concat(data.leads.filter((l) => l.source === s.id)); // keep the last good rows
      }
    }
    const seen = new Set();
    leads = leads.filter((l) => (seen.has(l.id) ? false : seen.add(l.id)));
    data = { meta, leads };
    try { localStorage.setItem(CACHE, JSON.stringify(data)); } catch (e) { /* quota */ }
    btn.disabled = false; btn.textContent = 'Refresh now';
    renderMeta(); render();
  }

  // ---------------------------------------------------------------- events
  $('filters').addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.g) { t.checked ? F[t.dataset.g].add(t.value) : F[t.dataset.g].delete(t.value); }
    else if (t.id === 'pmin' || t.id === 'pmax') F[t.id] = t.value === '' ? null : Number(t.value);
    else if (t.id === 'dfrom' || t.id === 'dto') F[t.id] = t.value;
    limit = 300; render();
  });
  let qt;
  $('q').addEventListener('input', (e) => { clearTimeout(qt); qt = setTimeout(() => { F.q = e.target.value.trim().toUpperCase(); limit = 300; render(); }, 150); });
  $('filters').addEventListener('click', (e) => {
    const all = e.target.dataset.all, none = e.target.dataset.none;
    if (all) { F[all] = new Set(GROUPS[all].order); render(); }
    if (none) { F[none] = new Set(); render(); }
  });
  $('reset').onclick = () => { resetFilters(); limit = 300; render(); };
  $('head').onclick = (e) => {
    const k = e.target.dataset.k; if (!k) return;
    sort = sort.k === k ? { k, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { k, dir: ['score', 'grade', 'saleDate', 'price'].includes(k) ? 'desc' : 'asc' };
    render();
  };
  $('rows').onclick = (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) openDrawer(tr.dataset.id); };
  $('chart').onclick = (e) => {
    const d = e.target.dataset && e.target.dataset.d; if (!d) return;
    if (F.dfrom === d && F.dto === d) { F.dfrom = F.dto = ''; } else { F.dfrom = F.dto = d; }
    $('dfrom').value = F.dfrom; $('dto').value = F.dto; render();
  };
  $('more').onclick = () => { limit += 300; renderRows(); };
  $('csv').onclick = exportCsv;
  $('skip').onclick = exportSkip;
  $('refresh').onclick = refreshNow;
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });

  resetFilters();
  renderMeta();
  render();
})();
