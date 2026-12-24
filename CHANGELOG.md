# Cambiamenti
## 24/12/2026
- Nuovo elenco di negozi, aziende e altri posti d'Europa (Overture Maps) per la ricerca del navigatore: ramo `posti`, rifatto ogni mese da `tools/posti.py`.
- Aree di sosta: anche il numero di telefono, quando è segnato.
- Anche le aree di sosta per camper (`dati/soste/`), dagli stessi estratti: 38 paesi, compresi quelli in cui gli autovelox non si raccolgono.
## 23/12/2026
- Prima versione: raccolta settimanale di autovelox e tutor per 32 paesi.
- Se il server degli estratti non risponde si riprova per dieci minuti: al primo giro era irraggiungibile per qualche momento.
- Ogni paese si salva appena pronto, e se il server principale è lento si passa a quello di OpenStreetMap Francia.
