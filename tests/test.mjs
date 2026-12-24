// Prove su una mappa finta: passa davvero da osmium, come nel lavoro settimanale.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dentro, leggiOpl, leggiPoly, prepara, riquadro, soste, telefono } from '../tools/prepara.mjs';
let male = 0;
const ok = (n, c) => { if (!c) male++; console.log((c ? 'OK   ' : 'FAIL ') + n); };
const d = mkdtempSync(join(tmpdir(), 'prova-')), nodo = (id, lat, lon, t = '') => `<node id="${id}" version="1" lat="${lat}" lon="${lon}">${t}</node>`;
const tag = o => Object.entries(o).map(([k, v]) => `<tag k="${k}" v="${v}"/>`).join(''), cam = o => tag({ highway: 'speed_camera', ...o });
const rel = (id, m, t) => `<relation id="${id}" version="1">${m.map(([r, n]) => `<member type="node" ref="${n}" role="${r}"/>`).join('')}${tag(t)}</relation>`;
writeFileSync(join(d, 'a.osm'), '<osm version="0.6" generator="prova">' + [
  nodo(1, 45, 11, cam({ maxspeed: '70', name: 'Via Roma, km 3 = nord' })), nodo(2, 45.1, 11, cam({})), nodo(3, 45.2, 11, cam({ maxspeed: '30 mph' })), nodo(4, 50, 11, cam({})),
  nodo(5, 46, 5, cam({})), nodo(10, 45.095, 11), nodo(11, 45.105, 11), nodo(20, 45.3, 11), nodo(21, 45.4, 11), nodo(22, 50, 11.1), nodo(99, 45, 12, tag({ highway: 'crossing' })),
  rel(100, [['device', 2], ['from', 10], ['to', 11]], { type: 'enforcement', enforcement: 'maxspeed', maxspeed: '90' }),
  rel(101, [['from', 20], ['to', 21]], { type: 'enforcement', enforcement: 'average_speed', maxspeed: '130' }),
  rel(102, [['from', 20], ['to', 22]], { type: 'enforcement', enforcement: 'average_speed' }),
  rel(103, [['device', 99], ['from', 20]], { type: 'enforcement', enforcement: 'traffic_signals' })].join('') + '</osm>');
execFileSync('osmium', ['cat', '-O', '-o', join(d, 'a.pbf'), join(d, 'a.osm')], { stdio: 'ignore' });
execFileSync('osmium', ['tags-filter', '-O', '-o', join(d, 'f.pbf'), join(d, 'a.pbf'), 'n/highway=speed_camera', 'r/enforcement=maxspeed,average_speed'], { stdio: 'ignore' });
const l = leggiOpl(execFileSync('osmium', ['cat', join(d, 'f.pbf'), '-f', 'opl,add_metadata=false', '-o', '-']).toString());
ok('i nodi delle relazioni ci sono, l’attraversamento no', l.nodi.has(10) && l.nodi.has(21) && !l.nodi.has(99));
ok('testi con virgole, spazi e uguale', l.nodi.get(1).tag.name === 'Via Roma, km 3 = nord');
const vie = leggiPoly('germania\n1\n  9 48\n  13 48\n  13 54\n  9 54\n  9 48\nEND\n!2\n  10 49\n  10.5 49\n  10.5 49.5\n  10 49\nEND\nEND\n'), fr = leggiPoly('francia\n1\n 0 43\n 7 43\n 7 49\n 0 49\n 0 43\nEND\nEND\n');
ok('confini: dentro, fuori e buco', dentro(vie, 50, 11) && !dentro(vie, 45, 11) && !dentro(vie, 49.1, 10.3));
const o = prepara(l, p => dentro(vie, p.lat, p.lon), p => dentro(fr, p.lat, p.lon)), c = Object.fromEntries(o.cam.map(x => [x[0], x]));
ok('nel paese vietato niente, né autovelox né tutor', !c[4] && o.cam.length === 4 && o.tut.length === 1 && o.tut[0][0] === 101);
ok('limiti: dal nodo, dalla relazione, in miglia, sconosciuto', c[1][3] === 70 && c[2][3] === 90 && c[3][3] === 48 && c[5][3] === 0);
ok('verso di marcia: nord', c[2][4].length === 1 && c[2][4][0] === 0 && !c[1][4].length);
ok('Francia: solo zona', c[5][5] === 1 && c[1][5] === 0);
ok('riquadro del paese', JSON.stringify(riquadro(o)) === '[45,5,46,11]' && riquadro({ cam: [], tut: [] }) === null);
// aree di sosta: punto, perimetro (con il suo punto doppio), parcheggio riservato, parcheggio normale, area privata, scarico vicino
const via = (id, n, t) => `<way id="${id}" version="1">${n.map(x => `<nd ref="${x}"/>`).join('')}${tag(t)}</way>`;
writeFileSync(join(d, 's.osm'), '<osm version="0.6" generator="prova">' + [
  nodo(1, 45, 11, tag({ tourism: 'caravan_site', name: 'Area «Il Mulino», centro', fee: '5 EUR', 'capacity': '20', power_supply: 'yes', drinking_water: 'yes', toilets: 'no' })),
  nodo(2, 45.0008, 11, tag({ amenity: 'sanitary_dump_station' })), nodo(3, 46, 11), nodo(4, 46, 11.0002), nodo(5, 46.0002, 11.0001), nodo(6, 46.0001, 11.0001, tag({ tourism: 'caravan_site', phone: '+39 0583 317385; +39 333 1234567' })),
  nodo(7, 47, 11, tag({ amenity: 'parking', motorhome: 'designated', fee: 'no' })), nodo(8, 47.1, 11, tag({ amenity: 'parking', motorhome: 'yes' })), nodo(9, 47.2, 11, tag({ tourism: 'caravan_site', access: 'private' })),
  via(50, [3, 4, 5, 3], { tourism: 'caravan_site', name: 'Prato' })].join('') + '</osm>');
execFileSync('osmium', ['tags-filter', '-O', '-o', join(d, 's.pbf'), join(d, 's.osm'), 'nwr/tourism=caravan_site', 'nwr/motorhome=designated', 'nwr/amenity=sanitary_dump_station'], { stdio: 'ignore' });
const q = soste(leggiOpl(execFileSync('osmium', ['cat', join(d, 's.pbf'), '-f', 'opl,add_metadata=false', '-o', '-']).toString())), S = Object.fromEntries(q.map(x => [x[0], x]));
ok('aree di sosta: solo quelle giuste, senza doppioni', q.length === 3 && !!S.n1 && !!S.w50 && !!S.n7);
ok('nome, posti, a pagamento, servizi (con lo scarico lì vicino)', JSON.stringify(S.n1) === JSON.stringify(['n1', 45, 11, 'a', 'Area «Il Mulino», centro', 20, 2, 7]));
ok('area disegnata: vale il centro', S.w50[4] === 'Prato' && Math.abs(S.w50[1] - 46.00007) < 1e-4 && Math.abs(S.w50[2] - 11.0001) < 1e-4);
ok('parcheggio riservato ai camper, gratis', S.n7[3] === 'p' && S.n7[6] === 1);
ok('telefono: preso anche dal doppione, assente dove non c’è', S.w50[8] === '+390583317385' && S.n1.length === 8);
ok('telefono: forme strane', telefono({ phone: '0039 (0)583/1' }) === '' && telefono({ 'contact:phone': '0039 0583 317385' }) === '+390583317385' && telefono({ phone: 'chiedere al bar', mobile: '333-1234567' }) === '3331234567' && telefono({}) === '');
process.exit(male ? 1 : 0);
