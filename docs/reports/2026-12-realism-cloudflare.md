# Report — realismo credibile e predisposizione Cloudflare (v0.2.0)

26 dicembre 2026. Prompt eseguito: `docs/opus-prompt-realism-cloudflare.md`, M0–M8.
**Nulla è stato pubblicato.** Badge atteso: `v0.2.0 · <commit>`.

## Cosa è cambiato

| | Prima | Adesso |
|---|---|---|
| **M0** | `npm install` falliva, nessun lockfile | `npm ci` pulito su npm 10, zero vulnerabilità note. Vite 5 → 6 (richiesto da Vitest 4) e un `override` che aggira un bug di npm |
| **M1** | Tutto Lambert, un solo parquet | Una libreria di materiali; piastrelle in bagno e cucina, moquette in camera, rovere in salotto e ingresso, colore delle pareti per stanza |
| **M2** | Muri di vetro, casa senza ombre, cornicione marrone | Muri opachi che si abbassano verso la camera, ombre vere, occlusione lungo i muri e sotto i mobili, gronda e falda di tegole |
| **M3** | Sette luci sovrapposte | Sole/luna più cielo, una sola tabella oraria; ogni lampada illumina la propria stanza e passa dalle porte |
| **M4** | Scatole a spigolo vivo, casa spoglia | Mobili smussati, cuscini, alberi, auto, staccionata; divano a due moduli, secondo letto, piani cucina, lavabo, librerie; Sim con viso e vestiti; creatore sopra la scena viva |
| **M5** | Inquadratura lontana, nessun tocco | Trascina, pizzica, ruota, tieni premuto; pannelli a scheda su telefono; testi interni tradotti |
| **M6** | Nessun livello | Low/Medium/High scelti con un test di velocità all'avvio; scelta manuale e diagnostica in Settings |
| **M7** | Nessuna configurazione | Worker di soli file, header di sicurezza, `version.json`, guida nel README |

Non sono stati toccati stato della simulazione, IA, percorsi, prenotazioni, formato dei
salvataggi, bilanciamento, pose, rig e bersaglio di selezione. Unica eccezione voluta dal
prompt: l'arredo della casa iniziale.

## Prestazioni

Stessa macchina, una prova dopo l'altra, 1440×900. **Rendering software, senza GPU:
serve a confrontare prima e dopo, non dice nulla sull'iPhone.**

| Vista | Prima | Adesso (livello automatico: Low) | |
|---|---|---|---|
| Predefinita, mezzogiorno | 165,6 ms | 154,4 ms | −7 % |
| Predefinita, notte | 174,7 ms | 162,8 ms | −7 % |
| Salotto, mezzogiorno | 194,2 ms | 163,1 ms | −16 % |
| Salotto, notte | 191,7 ms | 169,5 ms | −12 % |
| Draw call | 529 | 303–313 | −41 % |
| Triangoli | 28.940 | 119.938 | ×4,1 |

Low rinuncia al multisampling e disegna 1,25× i pixel, e usa Lambert per le superfici opache.
Medium e High, sullo stesso rendering software, costano circa quattro volte tanto: sono pensati
per le GPU e **non sono stati misurati su una GPU**. Dettagli in ADR-0011.

## Verifiche fatte

- `npm ci` e `npm run check` da clone pulito; suite e2e completa in Chromium.
- Partita intera giocata su desktop e su formato iPhone verticale: creazione di quattro Sim, tre
  velocità, posa/spostamento/cancellazione di un mobile, muro, porta, salvataggio, ricarica,
  caricamento, giorno e notte, lotto espanso, sei angoli di camera.
- Build di produzione servita da `wrangler dev`: nessuna richiesta verso altri siti, nessun errore
  CSP, salvataggio che sopravvive alla ricarica, badge uguale a `version.json`,
  `admin.html` e `dashboard.html` assenti.

Test aggiornati perché fissavano scelte che il prompt sostituisce: Sim senza ombra e muri
traslucidi. Resi stabili due test che fallivano a caso già prima (`SessionLogScoping`, `contextMenu`).

## Difetti trovati strada facendo

- La pagina pubblicata avrebbe bussato a `127.0.0.1:1421` sul computer di ogni visitatore: ora
  succede solo in locale.
- Il pulsante Lab avrebbe aperto una pagina inesistente in produzione: ora si apre nel gioco.
- Numeri come `mood Δ42.19926128034211` nei Life Events: corretta l'intera classe, con controllo e2e.
- Il `$19,285` segnalato nel prompt non esiste nel codice: è il simbolo `§` letto male. Il controllo
  automatico ora lo garantisce.

## Decisioni e passi che restano a Daniele

1. **Pubblico o privato**, e quindi Access.
2. **Nome.** "Sims" è un marchio di Electronic Arts. Proposte neutre: *Quattro Mura*, *Casa Viva*,
   *Piccole Vite*, *Vicinato*, *Hearthside*. Nessuna è stata verificata come marchio o dominio.
3. **Clic su Cloudflare**, nell'ordine del README. Il primo deploy non ha indirizzo di proposito.
4. **Durata del giorno.** `config/gameConfig.json` ha `dayDurationSec: 200` con velocità iniziale 60×:
   un giorno dura circa 3 secondi, la luce lampeggia e i bisogni vanno a zero subito. È bilanciamento,
   quindi non l'ho toccato, ma prima di mostrare il gioco va deciso (prima era 86400).

## Non verificato

- **iPhone vero**: fluidità, livello scelto dal test, calore, gesti con dita reali, Safari, tacca e
  barra in basso. Layout e gesti sono provati solo in Chromium con le dimensioni dell'iPhone.
- **Salvataggi su Safari**: dove manca la scrittura OPFS il codice ripiega su localStorage; il
  percorso esiste ma non è stato eseguito su Safari.
- **GPU desktop** ai livelli Medium e High.

Limiti noti: un letto appoggiato al muro nasconde la testa di chi dorme (la posa è più lunga della
casella e le pose erano intoccabili), quindi nei vecchi salvataggi conviene spostarlo di una casella.
Con i muri abbassati le finestre illuminate si vedono come luce sul prato; con "Walls: up" si vedono i vetri.

## Prova di due minuti su iPhone (dopo il deploy)

1. Apri `/version.json`, poi il gioco: il badge deve coincidere.
2. Crea una famiglia, poi Settings: annota "Quality in use" e "Frame time".
3. Trascina con un dito, pizzica, ruota con due dita: nessun Sim deve partire da solo.
4. Tieni premuto sul divano: deve aprirsi il menu.
5. Build → posa un mobile; Save; chiudi Safari; riapri; Load.
6. Guarda la casa di giorno e di notte e dimmi se le stanze si leggono bene.
