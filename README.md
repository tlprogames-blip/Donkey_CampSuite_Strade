# Autovelox, tutor e aree di sosta d'Europa

File pronti per Donkey CampSuite (spia del Quadro e mappa delle aree di sosta), rifatti ogni lunedì da GitHub.

- `dati/indice.json`: i paesi, con data, numero di voci e riquadro geografico.
- `dati/IT.json` e gli altri: `cam` = `[id, lat, lon, limite, [versi], zona]`, `tut` = `[id, lat e lon di inizio, lat e lon di fine, limite, zona]`.
  Limite in km/h, 0 se non si conosce. `zona` 1: si può indicare solo una zona, non il punto.
- `dati/soste.json` e `dati/soste/IT.json` e gli altri: aree di sosta per camper, `s` = `[id, lat, lon, tipo, nome, posti, costo, servizi, telefono]` (il telefono solo se c'è).
  Tipo `a` area di sosta, `p` parcheggio riservato ai camper. Costo 0 non si sa, 1 gratis, 2 a pagamento. Servizi, somma di: 1 acqua, 2 corrente, 4 scarico, 8 bagni.
  Per le aree di sosta ci sono anche i paesi esclusi qui sotto.

Nel ramo [`posti`](../../tree/posti) c'è l'elenco di negozi e aziende per la ricerca del navigatore (`tools/posti.py`, licenze in `tools/POSTI.md`).

**Paesi esclusi (solo autovelox).** Dove avvisare è vietato (Germania, Svizzera, Liechtenstein, Cipro, Macedonia del Nord) non si raccoglie niente, nemmeno le postazioni dei vicini a ridosso del confine. In Francia è indicata solo la zona.

I confini usati per scartarli stanno in `confini/` (file di Geofabrik): per rinnovarli basta cancellarli.

**Limiti.** I dati li inseriscono i volontari di OpenStreetMap: possono mancare postazioni, o essercene di tolte. Non sostituiscono i cartelli.

## Licenza
I dati in `dati/` sono © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), licenza [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), ricavati dagli estratti di [Geofabrik](https://download.geofabrik.de/) o, di riserva, di [OpenStreetMap Francia](https://download.openstreetmap.fr/). Chi li usa deve citare la fonte e, se pubblica una versione modificata dei dati, usare la stessa licenza.

## Uso a mano
`node tests/test.mjs` prova il programma, `node tools/prepara.mjs IT` rifà un solo paese (serve `osmium-tool`).
Se un paese non si scarica, o le voci crollano di oltre il 40%, resta il file della settimana prima e il lavoro risulta fallito.
