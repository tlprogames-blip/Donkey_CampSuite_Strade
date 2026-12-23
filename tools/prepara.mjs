// Prepara i file con autovelox e tutor, un paese alla volta, dagli estratti di OpenStreetMap di Geofabrik.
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
// Paesi in cui avvisare è vietato: non si raccolgono, e si scarta anche quello che ne esce dai vicini. In Francia si può indicare solo una zona.
const VIETATI = ['germany', 'switzerland', 'liechtenstein', 'cyprus', 'macedonia'], SOLO_ZONA = ['france'];

// ---------- lettura ----------
const testo = s => s.replace(/%([0-9a-f]+)%/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
// Righe OPL di osmium → { nodi: Map(id → {lat, lon, tag}), rel: [{id, tag, membri}] }
export function leggiOpl(txt) {
  const nodi = new Map(), rel = [];
  for (const riga of txt.split('\n')) {
    if (riga[0] !== 'n' && riga[0] !== 'r') continue;
    const campi = riga.split(' '), id = +campi[0].slice(1), c = {};
    for (const x of campi.slice(1)) c[x[0]] = x.slice(1);
    const tag = Object.fromEntries((c.T || '').split(',').filter(Boolean).map(x => { const i = x.indexOf('='); return [testo(x.slice(0, i)), testo(x.slice(i + 1))]; }));
    if (riga[0] === 'n') { if (c.x && c.y) nodi.set(id, { lat: +c.y, lon: +c.x, tag }); }
    else rel.push({ id, tag, membri: (c.M || '').split(',').filter(Boolean).map(m => { const i = m.indexOf('@'); return { tipo: m[0], id: +m.slice(1, i), ruolo: testo(m.slice(i + 1)) }; }) });
  }
  return { nodi, rel };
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
export function riquadro({ cam, tut }) {
  const la = [...cam.map(c => c[1]), ...tut.flatMap(t => [t[1], t[3]])], lo = [...cam.map(c => c[2]), ...tut.flatMap(t => [t[2], t[4]])];
  return la.length ? [Math.min(...la), Math.min(...lo), Math.max(...la), Math.max(...lo)] : null;
}

// ---------- lavoro ----------
if (process.argv[2] === '--lista') console.log(Object.keys(PAESI).join(' '));
else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const DATI = fileURLToPath(new URL('../dati/', import.meta.url)), IND = DATI + 'indice.json';
  mkdirSync(DATI, { recursive: true });
  const ind = existsSync(IND) ? JSON.parse(readFileSync(IND, 'utf8')) : { v: 1, paesi: {} };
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
  const lista = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(PAESI);
  let male = 0;
  for (const k of lista) {
    const pbf = join(tmp, 'p.osm.pbf'), pic = join(tmp, 'f.osm.pbf');
    try {
      if (!PAESI[k]) throw new Error('paese sconosciuto');
      estratto(PAESI[k], pbf);
      execFileSync('osmium', ['tags-filter', '-O', '-o', pic, pbf, 'n/highway=speed_camera', 'r/enforcement=maxspeed,average_speed'], { stdio: ['ignore', 'inherit', 'inherit'] });
      const o = prepara(leggiOpl(execFileSync('osmium', ['cat', pic, '-f', 'opl,add_metadata=false', '-o', '-'], { maxBuffer: 1 << 30 }).toString()), vietato, zona);
      const n = o.cam.length + o.tut.length, prima = ind.paesi[k] ? ind.paesi[k].cam + ind.paesi[k].tut : 0;
      if (n < prima * 0.6) throw new Error('voci crollate da ' + prima + ' a ' + n + ': resta il file di prima');
      const nuovo = JSON.stringify({ v: 1, ...o }), f = DATI + k + '.json';
      const cambia = !existsSync(f) || readFileSync(f, 'utf8') !== nuovo;
      if (cambia) writeFileSync(f, nuovo);
      const oggi = new Date().toISOString().slice(0, 10);
      ind.paesi[k] = { at: cambia || !ind.paesi[k] ? oggi : ind.paesi[k].at, cam: o.cam.length, tut: o.tut.length, box: riquadro(o) };
      console.log(k, o.cam.length, 'autovelox,', o.tut.length, 'tutor,', Math.round(nuovo.length / 1024), 'KB');
    } catch (e) { male++; console.error(k, 'NON aggiornato:', e.message); }
    finally { rmSync(pbf, { force: true }); rmSync(pic, { force: true }); }
  }
  rmSync(tmp, { recursive: true, force: true });
  ind.controllo = new Date().toISOString().slice(0, 10);
  writeFileSync(IND, JSON.stringify(ind, null, 1) + '\n');
  if (male) { console.error(male + ' paesi non aggiornati'); process.exitCode = 1; }
}
