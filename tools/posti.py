"""Prepara l'elenco di negozi, aziende e altri posti d'Europa per la ricerca del navigatore, dai dati liberi di Overture Maps.
Uso: python3 tools/posti.py CARTELLA [ovest est sud nord]   (senza riquadro: tutta Europa). Servono pyarrow, numpy e requests.

Scrive in CARTELLA:
  indice.json   { at, rel, n, z: [chiavi dei riquadri] }
  q/CHIAVE.json { o: [lat, lon], l: ["CAP località|PAESE"], p: [[nome, via, indice in l, lat, lon]] }  lat e lon: centomillesimi di grado oltre o
  c/xx.json     { "nome del paese senza accenti": [[lat, lon, abitanti, nome, PAESE]] }  xx: le prime due lettere
I riquadri si dividono in quattro finché ne restano al massimo MAX posti: la chiave è la strada fatta (0 SO, 1 SE, 2 NO, 3 NE)."""
import datetime, io, json, os, re, sys, time, unicodedata
from concurrent.futures import ThreadPoolExecutor
import numpy as np, pyarrow as pa, pyarrow.compute as pc, pyarrow.parquet as pq, requests

BASE = 'https://overturemaps-us-west-2.s3.amazonaws.com/'
OVEST, EST, SUD, NORD = -32.0, 36.0, 27.0, 72.0       # il quadrato di partenza: lo stesso numero è nell'app (Azzorre e Canarie comprese)
MAX, ZMAX, SICURO = 6000, 14, 0.4
PAESI = set('IT SM VA FR ES PT AT SI HR BE NL LU GB IE DK SE NO FI CZ SK PL HU RO BG GR RS BA ME AL EE LV LT MC AD DE CH LI CY MK MT XK GI JE GG IM FO'.split())
LINGUE = {'it', 'en', 'de', 'fr'}
s = requests.Session()
s.mount('https://', requests.adapters.HTTPAdapter(pool_maxsize=16, max_retries=requests.adapters.Retry(5, backoff_factor=1, status_forcelist=(500, 502, 503, 504))))


class Remoto(io.RawIOBase):
    """Un file lontano, letto a pezzi."""
    def __init__(self, chiave, n): self.k, self.n, self.p = chiave, n, 0
    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.p
    def seek(self, o, w=0):
        self.p = o if w == 0 else self.p + o if w == 1 else self.n + o
        return self.p
    def read(self, n=-1):
        n = self.n - self.p if n < 0 else min(n, self.n - self.p)
        if n <= 0: return b''
        for giro in range(5):
            try:
                r = s.get(BASE + self.k, headers={'Range': f'bytes={self.p}-{self.p + n - 1}'}, timeout=90)
                if r.status_code == 206 and len(r.content) == n: break
            except requests.RequestException: pass
            if giro == 4: raise IOError('lettura non riuscita: ' + self.k)
            time.sleep(2 ** giro)
        self.p += n
        return r.content


def elenco(prefisso, dopo=''):
    r = s.get(BASE, params={'list-type': 2, 'prefix': prefisso, 'delimiter': '/'} , timeout=60); r.raise_for_status()
    return re.findall(r'<Key>([^<]+)</Key>.*?<Size>(\d+)', r.text), re.findall(r'<Prefix>([^<]+)</Prefix>', r.text)


def leggi(tipo, rel, colonne, box, fatto):
    """fatto(tabella) per ogni blocco che tocca il riquadro."""
    def uno(f):
        pf = pq.ParquetFile(Remoto(f[0], int(f[1]))); m = pf.metadata
        ix = {m.schema.column(i).path: i for i in range(m.num_columns)}; out = []
        for g in range(m.num_row_groups):
            x, y = (m.row_group(g).column(ix[c]).statistics for c in ('bbox.xmin', 'bbox.ymin'))
            if x.min <= box[1] and x.max >= box[0] and y.min <= box[3] and y.max >= box[2]: out.append(fatto(pf.read_row_group(g, columns=colonne)))
        return out
    chiavi, _ = elenco(f'release/{rel}/theme={tipo[0]}/type={tipo[1]}/')
    if not chiavi: raise SystemExit('nessun file per ' + str(tipo))
    with ThreadPoolExecutor(6) as t: return [x for a in t.map(uno, chiavi) for x in a]


def norma(x):
    """Come nvNorm nell'app: minuscole, senza accenti, solo lettere e cifre separate da uno spazio."""
    x = unicodedata.normalize('NFD', x.lower()).replace('ß', 'ss').replace('ø', 'o').replace('ł', 'l').replace('đ', 'd').replace('æ', 'ae').replace('œ', 'oe')
    x = ''.join(c for c in x if not unicodedata.combining(c))
    return ' '.join(''.join(c if c.isalnum() else ' ' for c in x).split())


def scrivi(p, o):
    with open(p, 'w', encoding='utf-8') as f: json.dump(o, f, ensure_ascii=False, separators=(',', ':'))


def pulito(a, n=90):
    return pc.utf8_slice_codeunits(pc.utf8_trim_whitespace(pc.replace_substring_regex(pc.fill_null(a, ''), r'\s+', ' ')), 0, n)


def posti(rel, box, dove):
    paesi = pa.array(sorted(PAESI))
    def fatto(t):
        a = t['addresses'].combine_chunks()
        a = a.chunk(0) if isinstance(a, pa.ChunkedArray) else a
        # il primo indirizzo di ogni posto
        off, lun = a.offsets.to_numpy(), np.asarray(pc.fill_null(pc.list_value_length(a), 0))
        ind = a.values.take(pa.array(off[:-1], mask=lun == 0))
        b, nomi = t['bbox'].combine_chunks(), t['names'].combine_chunks()
        g = lambda st, n: pc.struct_field(st, n)
        u = pa.table({'n': pulito(g(nomi, 'primary')), 'v': pulito(g(ind, 'freeform')), 'c': pulito(g(ind, 'locality'), 50), 'z': pulito(g(ind, 'postcode'), 10),
                      'k': pc.fill_null(g(ind, 'country'), ''), 'x': pc.cast(g(b, 'xmin'), pa.float64()), 'y': pc.cast(g(b, 'ymin'), pa.float64()),
                      's': pc.fill_null(t['confidence'], 0.0), 'o': pc.fill_null(t['operating_status'], 'open')})
        f = pc.field
        return u.filter((f('n') != '') & f('k').isin(paesi) & (f('s') >= SICURO) & (f('o') != 'permanently_closed') & (f('x') >= box[0]) & (f('x') < box[1]) & (f('y') >= box[2]) & (f('y') < box[3])).drop(['s', 'o'])
    t = pa.concat_tables(leggi(('places', 'place'), rel, ['names', 'addresses', 'bbox', 'confidence', 'operating_status'], box, fatto)).combine_chunks()
    x, y = t['x'].to_numpy(), t['y'].to_numpy(); n = 1 << ZMAX
    ix = np.clip(((x - OVEST) / (EST - OVEST) * n).astype(np.int64), 0, n - 1); iy = np.clip(((y - SUD) / (NORD - SUD) * n).astype(np.int64), 0, n - 1)
    m = np.zeros(len(x), np.int64)
    for b in range(ZMAX): m |= ((ix >> b) & 1) << (2 * b) | ((iy >> b) & 1) << (2 * b + 1)
    ordine = np.argsort(m, kind='stable'); m = m[ordine]; t = t.take(pa.array(ordine)).combine_chunks()
    os.makedirs(dove + '/q'); chiavi = []; tot = 0
    def dividi(k, z, da, a):
        nonlocal tot
        if da == a: return
        if a - da > MAX and z < ZMAX:
            passo = 2 * (ZMAX - z - 1); base = m[da] >> (passo + 2) << (passo + 2); q = da
            for i in range(4):
                e = da + int(np.searchsorted(m[da:a], base + ((i + 1) << passo)))
                dividi(k + str(i), z + 1, q, e); q = e
            return
        w, h = (EST - OVEST) / (1 << z), (NORD - SUD) / (1 << z)
        cx = sum((int(c) & 1) << (z - 1 - i) for i, c in enumerate(k)); cy = sum((int(c) >> 1) << (z - 1 - i) for i, c in enumerate(k))
        lat0, lon0 = round(SUD + cy * h, 5), round(OVEST + cx * w, 5); L, p, visti = {}, [], set()
        for r in t.slice(da, a - da).to_pylist():
            l = (r['z'] + ' ' + r['c']).strip() + '|' + r['k']; d = (r['n'].lower(), r['v'].lower() or (round(r['y'], 3), round(r['x'], 3)))
            if d in visti: continue
            visti.add(d); p.append([r['n'], r['v'], L.setdefault(l, len(L)), round((r['y'] - lat0) * 1e5), round((r['x'] - lon0) * 1e5)])
        scrivi(f'{dove}/q/{k or "r"}.json', {'o': [lat0, lon0], 'l': list(L), 'p': p}); chiavi.append(k or 'r'); tot += len(p)
    dividi('', 0, 0, len(m))
    return chiavi, tot


def paesi(rel, box, dove):
    """Città, paesi e frazioni con i nomi nelle quattro lingue dell'app."""
    def fatto(t):
        f = pc.field
        t = t.filter(f('country').isin(pa.array(sorted(PAESI))) & f('subtype').isin(pa.array(['locality', 'localadmin', 'borough', 'macrohood', 'neighborhood', 'dependency', 'country'])))
        out = []
        for r in t.to_pylist():
            b, n = r['bbox'], r['names']
            if not n or not n['primary'] or not (box[0] <= b['xmin'] < box[1] and box[2] <= b['ymin'] < box[3]): continue
            if r['subtype'] in ('country', 'dependency') and r['country'] not in ('SM', 'MC', 'LI', 'GI', 'VA', 'AD', 'MT'): continue
            nomi = {n['primary'], *(v for k, v in (n['common'] or []) if k in LINGUE)}
            out.append((nomi, n['primary'], r['country'], b['ymin'], b['xmin'], r['population'] or 0, r['subtype']))
        return out
    c = {}
    for a in leggi(('divisions', 'division'), rel, ['names', 'country', 'subtype', 'population', 'bbox'], box, fatto):
        for nomi, primo, paese, lat, lon, ab, tipo in a:
            for k in {norma(x) for x in nomi}:
                if len(k) >= 2: c.setdefault(k[:2], {}).setdefault(k, []).append([round(lat, 3), round(lon, 3), ab, primo, paese])
    os.makedirs(dove + '/c'); n = 0
    for xx, d in c.items():
        for k, v in d.items():
            v.sort(key=lambda r: -r[2]); buoni = []
            for r in v:   # comune e capoluogo con lo stesso nome sono lo stesso posto
                if all(abs(r[0] - g[0]) > .15 or abs(r[1] - g[1]) > .2 for g in buoni): buoni.append(r)
            d[k] = buoni[:12]; n += len(d[k])
        scrivi(f'{dove}/c/{xx.replace(" ", "_")}.json', d)
    return n


if __name__ == '__main__':
    dove = sys.argv[1]; box = [float(x) for x in sys.argv[2:6]] or [OVEST, EST, SUD, NORD]
    rel = sorted(re.findall(r'release/(\d{4}-\d\d-\d\d\.\d+)/', ' '.join(elenco('release/')[1])))[-1]
    nc = paesi(rel, box, dove); print('città e paesi:', nc, flush=True)
    z, n = posti(rel, box, dove); print('posti:', n, 'riquadri:', len(z), flush=True)
    if len(sys.argv) < 6 and (n < 10e6 or nc < 1e5): raise SystemExit('troppo pochi: qualcosa non va, restano i dati di prima')
    scrivi(dove + '/indice.json', {'at': datetime.date.today().isoformat(), 'rel': rel, 'n': n, 'z': z})
