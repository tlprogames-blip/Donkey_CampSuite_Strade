// Prepara i file con autovelox e tutor e quelli con le aree di sosta per camper, un paese alla volta, dagli estratti di OpenStreetMap di Geofabrik.
// Uso: node tools/prepara.mjs [IT FR …]   (senza niente: tutti i paesi; --lista: ne scrive le sigle). Serve osmium-tool.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = 'https://download.geofabrik.de/europe/';
// Riserva, se il primo non risponde o è lentissimo: stessi estratti, non per tutti i paesi, nomi con «_».
const RISERVA = 'https://download.openstreetmap.fr/extracts/europe/';
export const PAESI = {
  IT: 'italy', FR: 'france', ES: 'spain', PT: 'portugal', AT: 'austria', SI: 'slovenia', HR: 'croatia', BE: 'belgium', NL: 'netherlands',
  LU: 'luxembourg', GB: 'united-kingdom', IE: 'ireland-and-northern-ireland', DK: 'denmark', SE: 'sweden', NO: 'norway', FI: 'finland',
  CZ: 'czech-republic', SK: 'slovakia', PL: 'poland', HU: 'hungary', RO: 'romania', BG: 'bulgaria', GR: 'greece', RS: 'serbia',
  BA: 'bosnia-herzegovina', ME: 'montenegro', AL: 'albania', EE: 'estonia', LV: 'latvia', LT: 'lithuania', MC: 'monaco', AD: 'andorra'
};
// Qui solo le aree di sosta: gli autovelox non si raccolgono (vedi VIETATI).
export const SOLO_SOSTE = { DE: 'germany', CH: 'switzerland', LI: 'liechtenstein', CY: 'cyprus', MK: 'macedonia', MT: 'malta' };
// Paesi in cui avvisare è vietato: non si raccolgono, e si scarta anche quello che ne esce dai vicini. In Francia si può indicare solo una zona.
const VIETATI = ['germany', 'switzerland', 'liechtenstein', 'cyprus', 'macedonia'], SOLO_ZONA = ['france'];

// ---------- lettura ----------
const testo = s => s.replace(/%([0-9a-f]+)%/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
// Righe OPL di osmium → { nodi: Map(id → {lat, lon, tag}), vie: Map(id → {tag, nodi: [id]}), rel: [{id, tag, membri}] }
export function leggiOpl(txt) {
  const nodi = new Map(), vie = new Map(), rel = [];
  for (const riga of txt.split('\n')) {
    if (!'nwr'.includes(riga[0] || ' ')) continue;
    const campi = riga.split(' '), id = +campi[0].slice(1), c = {};
    for (const x of campi.slice(1)) c[x[0]] = x.slice(1);
    const tag = Object.fromEntries((c.T || '').split(',').filter(Boolean).map(x => { const i = x.indexOf('='); return [testo(x.slice(0, i)), testo(x.slice(i + 1))]; }));
    if (riga[0] === 'n') { if (c.x && c.y) nodi.set(id, { lat: +c.y, lon: +c.x, tag }); }
    else if (riga[0] === 'w') vie.set(id, { tag, nodi: (c.N || '').split(',').filter(Boolean).map(x => parseInt(x.slice(1), 10)) });
    else rel.push({ id, tag, membri: (c.M || '').split(',').filter(Boolean).map(m => { const i = m.indexOf('@'); return { tipo: m[0], id: +m.slice(1, i), ruolo: testo(m.slice(i + 1)) }; }) });
  }
  return { nodi, vie, rel };
}
// Confini .poly di Geofabrik → anelli; quelli con «!» sono buchi.
export function leggiPoly(txt) {
  const anelli = []; let a = null;
  for (const r of txt.split('\n').slice(1)) {
    const s = r.trim();
    if (!s) continue;
    if (s === 'END') { if (a) anelli.push(a); a = null; continue; }
    if (!a) { a = { buco: s[0] === '!', p: [] }; continue; }
    const [lon, lat] = s.split(/\s+/).map(Number);
    a.p.push([lon, lat]);
  }
  return anelli;
}
export function dentro(anelli, lat, lon) {
  const in1 = p => {
    let s = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > lat) !== (p[j][1] > lat) && lon < (p[j][0] - p[i][0]) * (lat - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) s = !s;
    return s;
  };
  return anelli.some(a => !a.buco && in1(a.p)) && !anelli.some(a => a.buco && in1(a.p));
}

// ---------- calcolo ----------
const rad = d => d * Math.PI / 180;
const dist = (a, b) => { const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2; return 12742000 * Math.asin(Math.sqrt(h)); };
const verso = (a, b) => { const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat)), x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon)); return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360; };
const limite = t => { const m = /^(\d{2,3})(?:\s*(mph))?$/.exec(String(t.maxspeed || '').trim()); return m ? Math.round(+m[1] * (m[2] ? 1.609344 : 1)) : 0; };
const cifre = x => Math.round(x * 1e5) / 1e5;   // circa 1 metro
// → { cam: [[id, lat, lon, limite, [versi], zona]], tut: [[id, latA, lonA, latB, lonB, limite, zona]] }; limite 0 = non si sa.
export function prepara({ nodi, rel }, vietato = () => false, zona = () => false) {
  const cam = new Map(), tut = [];
  const metti = (id, max) => {
    const n = nodi.get(id);
    if (!n || vietato(n)) return null;
    let c = cam.get(id);
    if (!c) { c = [id, cifre(n.lat), cifre(n.lon), limite(n.tag), [], zona(n) ? 1 : 0]; cam.set(id, c); }
    if (max && !c[3]) c[3] = max;
    return c;
  };
  for (const [id, n] of nodi) if (n.tag.highway === 'speed_camera') metti(id, 0);
  for (const r of rel) {
    if (r.tag.type !== 'enforcement') continue;
    const di = q => r.membri.filter(m => m.tipo === 'n' && m.ruolo === q && nodi.has(m.id)), max = limite(r.tag);
    const da = di('from')[0] && nodi.get(di('from')[0].id), a = di('to')[0] && nodi.get(di('to')[0].id);
    if (r.tag.enforcement === 'average_speed') {
      if (da && a && !vietato(da) && !vietato(a) && dist(da, a) >= 200) tut.push([r.id, cifre(da.lat), cifre(da.lon), cifre(a.lat), cifre(a.lon), max, zona(da) || zona(a) ? 1 : 0]);
    } else if (r.tag.enforcement === 'maxspeed') {
      for (const d of di('device')) {
        const c = metti(d.id, max), fine = a || nodi.get(d.id);
        if (c && da && dist(da, fine) > 15) { const v = Math.round(verso(da, fine)) % 360; if (!c[4].includes(v)) c[4].push(v); }
      }
    }
  }
  return { cam: [...cam.values()].sort((x, y) => x[0] - y[0]), tut: tut.sort((x, y) => x[0] - y[0]) };
}
// Aree di sosta per camper: tourism=caravan_site e i parcheggi riservati ai camper (motorhome=designated); non quelle private.
// Il primo numero di telefono scritto bene («+39 0583 317385; +39 …» → «+390583317385»); '' se non c'è.
export function telefono(t) {
  for (const k of ['phone', 'contact:phone', 'mobile', 'contact:mobile', 'phone:mobile']) for (const x of String(t[k] || '').split(/[;,\/]| or | o /)) {
    const n = x.replace(/\(0\)/g, '').replace(/[^\d+]/g, '').replace(/^00/, '+');
    if (/^\+?\d{6,15}$/.test(n)) return n;
  }
  return '';
}
// → [[id, lat, lon, tipo, nome, posti, costo, servizi, telefono (solo se c'è)]]: tipo a = area di sosta, p = parcheggio; posti 0 = non si sa; costo 0 = non si sa,
// 1 gratis, 2 a pagamento; servizi, somma di 1 acqua, 2 corrente, 4 scarico, 8 bagni.
export function soste({ nodi, vie, rel }) {
  const centro = ids => {
    const p = [...new Set(ids)].map(i => nodi.get(i)).filter(Boolean);
    return p.length ? { lat: p.reduce((a, x) => a + x.lat, 0) / p.length, lon: p.reduce((a, x) => a + x.lon, 0) / p.length } : null;
  };
  const tutto = [...[...nodi].map(([id, n]) => ['n' + id, n.tag, () => n]), ...[...vie].map(([id, v]) => ['w' + id, v.tag, () => centro(v.nodi)]),
    ...rel.map(r => ['r' + r.id, r.tag, () => centro(r.membri.flatMap(m => (m.tipo === 'w' ? (vie.get(m.id) || { nodi: [] }).nodi : m.tipo === 'n' ? [m.id] : [])))])];
  const si = v => v != null && v !== 'no', scarichi = [], out = [];
  for (const [, t, dove] of tutto) if (t.amenity === 'sanitary_dump_station') { const p = dove(); if (p) scarichi.push(p); }
  for (const [id, t, dove] of tutto) {
    const area = t.tourism === 'caravan_site';
    if (!area && !(t.amenity === 'parking' && t.motorhome === 'designated')) continue;
    if (['private', 'no'].includes(t.access) || t.motorhome === 'no') continue;
    const p = dove();
    if (!p) continue;
    const scarico = si(t.sanitary_dump_station) || si(t['sanitary_dump_station:chemical_toilet']) || scarichi.some(s => Math.abs(s.lat - p.lat) < 0.002 && dist(s, p) < 150);
    const posti = [t['capacity:motorhome'], t.capacity, t['capacity:caravan']].map(x => parseInt(x, 10)).find(x => x > 0 && x < 2000) || 0;
    out.push([id, cifre(p.lat), cifre(p.lon), area ? 'a' : 'p', String(t.name || '').slice(0, 70), posti, t.fee === 'no' ? 1 : si(t.fee) ? 2 : 0,
      (si(t.water_point) || si(t.drinking_water) ? 1 : 0) + (si(t.power_supply) ? 2 : 0) + (scarico ? 4 : 0) + (si(t.toilets) ? 8 : 0), ...(telefono(t) ? [telefono(t)] : [])]);
  }
  // la stessa area segnata due volte (punto e perimetro): resta quella con più notizie
  const val = x => (x[4] ? 4 : 0) + (x[5] ? 2 : 0) + (x[6] ? 1 : 0) + (x[7] ? 1 : 0), ord = out.sort((a, b) => val(b) - val(a) || (a[0] < b[0] ? -1 : 1)), tieni = [], celle = new Map();
  const cella = (la, lo) => Math.floor(la * 200) + '/' + Math.floor(lo * 200);
  for (const x of ord) {
    const vicini = [-1, 0, 1].flatMap(i => [-1, 0, 1].flatMap(j => celle.get(cella(x[1] + i / 200, x[2] + j / 200)) || []));
    const gia = vicini.find(y => dist({ lat: x[1], lon: x[2] }, { lat: y[1], lon: y[2] }) < 60);
    if (gia) { if (x[8] && !gia[8]) gia[8] = x[8]; continue; }
    tieni.push(x);
    const c = cella(x[1], x[2]); if (!celle.has(c)) celle.set(c, []); celle.get(c).push(x);
  }
  return tieni.sort((a, b) => (a[0] < b[0] ? -1 : 1));
}
export function riquadro({ cam, tut }) {
  const la = [...cam.map(c => c[1]), ...tut.flatMap(t => [t[1], t[3]])], lo = [...cam.map(c => c[2]), ...tut.flatMap(t => [t[2], t[4]])];
  return la.length ? [Math.min(...la), Math.min(...lo), Math.max(...la), Math.max(...lo)] : null;
}

// ---------- lavoro ----------
if (process.argv[2] === '--lista') console.log(Object.keys({ ...PAESI, ...SOLO_SOSTE }).join(' '));
else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const DATI = fileURLToPath(new URL('../dati/', import.meta.url)), IND = DATI + 'indice.json';
  const INDS = DATI + 'soste.json', DATIS = DATI + 'soste/';
  mkdirSync(DATIS, { recursive: true });
  const ind = existsSync(IND) ? JSON.parse(readFileSync(IND, 'utf8')) : { v: 1, paesi: {} };
  const indS = existsSync(INDS) ? JSON.parse(readFileSync(INDS, 'utf8')) : { v: 1, paesi: {} };
  // si lascia perdere se per un minuto e mezzo arrivano meno di 1 MB al secondo
  const curl = (url, f) => execFileSync('curl', ['-fsSL', '--retry', '2', '--retry-delay', '30', '--retry-all-errors', '--connect-timeout', '30', '--speed-limit', '1000000', '--speed-time', '90', '-w', '%{url} %{http_code} %{size_download} byte in %{time_total} s\n', '-o', f, url], { stdio: ['ignore', 'inherit', 'inherit'] });
  const estratto = (nome, f) => {
    try { curl(BASE + nome + '-latest.osm.pbf', f); } catch (e) { console.error(nome + ': provo la riserva'); curl(RISERVA + nome.replaceAll('-', '_') + '-latest.osm.pbf', f); }
  };
  const tmp = mkdtempSync(join(tmpdir(), 'strade-')), pol = {}, conf = fileURLToPath(new URL('../confini/', import.meta.url));
  mkdirSync(conf, { recursive: true });   // i confini restano nella repo: cambiano di rado e così funziona anche il server di riserva
  for (const n of [...VIETATI, ...SOLO_ZONA]) {
    const f = conf + n + '.poly';
    if (!existsSync(f)) { curl(BASE + n + '.poly', f + '.tmp'); renameSync(f + '.tmp', f); }
    pol[n] = leggiPoly(readFileSync(f, 'utf8'));
    if (!pol[n].length) throw new Error('confine vuoto: ' + n);
  }
  const vietato = p => VIETATI.some(n => dentro(pol[n], p.lat, p.lon)), zona = p => SOLO_ZONA.some(n => dentro(pol[n], p.lat, p.lon));
  const lista = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys({ ...PAESI, ...SOLO_SOSTE });
  let male = 0;
  const oggi = new Date().toISOString().slice(0, 10);
  // Scrive il file di un paese e la sua riga nell'indice; se le voci crollano di oltre il 40% resta quello di prima.
  const scrivi = (ind, k, f, dati, n, prima, riga) => {
    if (n < prima * 0.6) throw new Error('voci crollate da ' + prima + ' a ' + n + ': resta il file di prima');
    const nuovo = JSON.stringify({ v: 1, ...dati }), cambia = !existsSync(f) || readFileSync(f, 'utf8') !== nuovo;
    if (cambia) writeFileSync(f, nuovo);
    ind.paesi[k] = { at: cambia || !ind.paesi[k] ? oggi : ind.paesi[k].at, ...riga };
    return Math.round(nuovo.length / 1024) + ' KB';
  };
  const filtra = (da, a, ...cosa) => { execFileSync('osmium', ['tags-filter', '-O', '-o', a, da, ...cosa], { stdio: ['ignore', 'inherit', 'inherit'] }); return leggiOpl(execFileSync('osmium', ['cat', a, '-f', 'opl,add_metadata=false', '-o', '-'], { maxBuffer: 1 << 30 }).toString()); };
  for (const k of lista) {
    const pbf = join(tmp, 'p.osm.pbf'), pic = join(tmp, 'f.osm.pbf');
    const prova = fn => { try { fn(); } catch (e) { male++; console.error(k, 'NON aggiornato:', e.message); } };
    prova(() => {
      const nome = PAESI[k] || SOLO_SOSTE[k];
      if (!nome) throw new Error('paese sconosciuto');
      estratto(nome, pbf);
      if (PAESI[k]) prova(() => {
        const o = prepara(filtra(pbf, pic, 'n/highway=speed_camera', 'r/enforcement=maxspeed,average_speed'), vietato, zona), i = ind.paesi[k];
        console.log(k, o.cam.length, 'autovelox,', o.tut.length, 'tutor,', scrivi(ind, k, DATI + k + '.json', o, o.cam.length + o.tut.length, i ? i.cam + i.tut : 0, { cam: o.cam.length, tut: o.tut.length, box: riquadro(o) }));
      });
      prova(() => {
        const s = soste(filtra(pbf, pic, 'nwr/tourism=caravan_site', 'nwr/motorhome=designated', 'nwr/amenity=sanitary_dump_station')), i = indS.paesi[k];
        console.log(k, s.length, 'aree di sosta,', scrivi(indS, k, DATIS + k + '.json', { s }, s.length, i ? i.n : 0, { n: s.length, box: riquadro({ cam: s, tut: [] }) }));
      });
    });
    rmSync(pbf, { force: true }); rmSync(pic, { force: true });
  }
  rmSync(tmp, { recursive: true, force: true });
  ind.controllo = indS.controllo = oggi;
  writeFileSync(IND, JSON.stringify(ind, null, 1) + '\n');
  writeFileSync(INDS, JSON.stringify(indS, null, 1) + '\n');
  if (male) { console.error(male + ' paesi non aggiornati'); process.exitCode = 1; }
}
