> **Aggiornamento, 26 dicembre 2026, v0.3.0.** Il gioco ora si chiama **Mulis**. Il testo qui sotto descrive la
> v0.2.0 e usa i nomi di allora; per pubblicare vale il README.
>
> - "Sim" → **Resident**; `§` e Simoleons → **monete, ◉**; cristallo verde → **lanterna ambrata**.
> - Barra comandi, pannelli e coda azioni ridisegnati (dock piatto prugna e ambra, azione in corso a parole).
> - Pagina, pacchetto, Worker, database e chiavi di salvataggio rinominati. I salvataggi vecchi si aprono ancora.
> - Un test e il controllo e2e bloccano il ritorno di quei nomi e simboli.
> - Restano solo nel codice, non visibili: `sim` come nome di variabile e i vecchi nomi dei file per leggere i salvataggi.
> - Il nome non è stato verificato come marchio (EUIPO, UIBM).
>
> **Aggiornamento, 1 gennaio 2027, v0.3.2.** Primo deploy su `mulis.hiddenbytes.dev`: si vedeva solo il badge.
>
> - **Causa:** difetto della v0.3.1. Quando il livello scelto era troppo pesante la pagina si ricaricava, ma intanto
>   mostrava il menu e poi lo cancellava. In più nessun avviso durante il caricamento.
> - **Ora:** schermata di avvio che dice il passo in corso; il menu compare solo quando il livello è deciso; un
>   messaggio leggibile se manca WebGL o l'avvio fallisce; l'archivio del browser ha 8 secondi per rispondere.
> - I telefoni in automatico arrivano al massimo a Medium. High resta selezionabile nelle impostazioni.
> - Il badge mostra il commit anche quando il deploy parte a mano dalla dashboard.
> - Provato con il motore WebKit di Safari su Linux, senza GPU. Un iPhone vero resta da provare.
>
> **Aggiornamento, 31 dicembre 2026, v0.3.1.**
>
> - Chi non scrive un nome riceve un suggerimento casuale, adatto al genere e mai doppio nella famiglia.
> - **Corretto un difetto introdotto dalla v0.2.0:** su un dispositivo vicino alla soglia la scelta automatica
>   poteva prendere Medium invece di Low e bloccare l'interfaccia. Qui la stima oscilla fra 24 e 32 ms, con la
>   soglia a 24; il codice originale passava 72 prove su 72, questo ne falliva 14 su 102. Ora il livello scelto
>   viene provato sulla scena vera prima della prima schermata e, se non regge, il gioco riparte un livello più
>   in basso. Dopo la correzione: 48 su 48. Costo: un ricaricamento, solo su quei dispositivi.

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
| **M7** | Nessuna configurazione | Worker di soli file su `workers.dev`, privato dietro Access, header di sicurezza, `version.json`, guida nel README |

Non sono stati toccati stato della simulazione, IA, percorsi, prenotazioni, formato dei
salvataggi, bilanciamento, pose, rig e bersaglio di selezione. Unica eccezione voluta dal
prompt: l'arredo della casa iniziale.

## Le sei leve

| Leva | Che cosa c'è | Livelli | Costo (software, 1440×900) |
|---|---|---|---|
| 1. Densità | Staccionata a listelli, fiori, tegole in rilievo, bidoni, idrante, panchina, vasi, tavolino, vaschetta per uccelli. Listelli e fiori sono istanze con altezza, inclinazione e tinta diverse: tre draw call in tutto. Il resto è fuso nelle mesh esistenti | Tutti; tegole in rilievo e listelli fitti da Medium | Draw call 303 → 311, +19.000 triangoli su Low |
| 2. Riflesso | **Lo specchio del bagno riflette davvero la stanza**, Sim compresi: seconda camera ritagliata sul vetro | Low 128 px ogni 6 fotogrammi, Medium 256 ogni 2, High 512 sempre | Low 4–11 ms a ridisegno, cioè 1–2 ms di media; High circa 50 ms |
| 3. Bloom | Solo le sorgenti in inventario, mai la luce del giorno | Medium/High: sfocatura vera a un quarto di risoluzione. Low: un alone per sorgente, una draw call | Notte: Low 4 ms, High 42 ms. Mezzogiorno: zero |
| 4. Fasci di luce | Strati fra la finestra e la sua macchia di sole, tagliati da mobili e Sim; polvere da Medium. Nessuno a mezzogiorno | 3, 5 o 7 strati | Sotto il rumore della misura |
| 5–6. Materiali e luce | M1 e M3; ACES resta escluso | Tutti | Nel totale |

**Inventario delle sorgenti** (soglia del bloom: 1,0; intensità a notte piena): lampade 2,4 · lampioni 3,2 ·
fari 2,2 · schermi 1,7 · fuoco 2,8. Di giorno il fattore è zero. Nella casa iniziale: 20 mesh di lampade, 4 di
lampioni, 12 fari, 3 schermi; nessun camino.

Scelte dichiarate: di superfici eroe ce n'è una fatta sul serio. I vetri di notte e i pavimenti lucidi non hanno
un riflesso planare. Il bloom non è coperto da ciò che sta davanti alla lampada.

## Prestazioni

Stessa macchina, una prova dopo l'altra, 1440×900. **Rendering software, senza GPU:
serve a confrontare prima e dopo, non dice nulla sull'iPhone.**

| Vista | Prima | Adesso (livello automatico: Low) | |
|---|---|---|---|
| Predefinita, mattina | 168,0 ms | 174,5 ms | +4 % |
| Predefinita, mezzogiorno | 167,3 ms | 160,5 ms | −4 % |
| Predefinita, tramonto | 165,5 ms | 181,7 ms | +10 % |
| Predefinita, notte | 160,6 ms | 178,2 ms | +11 % |
| Salotto, mezzogiorno | 190,3 ms | 169,6 ms | −11 % |
| Salotto, notte | 187,9 ms | 173,4 ms | −8 % |
| Fasci del mattino | 192,4 ms | 179,1 ms | −7 % |
| Interno al crepuscolo | 181,8 ms | 180,2 ms | −1 % |
| Draw call, vista predefinita | 529 | 311–322 | −40 % |
| Triangoli, vista predefinita | 28.940 | 139.188 | ×4,8 |

Low rinuncia al multisampling e disegna 1,25× i pixel, e usa Lambert per le superfici opache.
Le viste del tramonto e della notte sono quelle che pagano aloni e fasci: restano entro il +15 % ammesso.
Medium e High, sullo stesso rendering software, costano circa cinque volte tanto: sono pensati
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
traslucidi. Due test fallivano a caso già prima: `SessionLogScoping` e
`contextMenu` (il secondo Sim poteva essere uscito per il lavoro o per una gita casuale; ora il test li
tiene a casa, e passa 20 volte su 20).

## Difetti trovati strada facendo

- La pagina pubblicata avrebbe bussato a `127.0.0.1:1421` sul computer di ogni visitatore: ora
  succede solo in locale.
- Il pulsante Lab avrebbe aperto una pagina inesistente in produzione: ora si apre nel gioco.
- Numeri come `mood Δ42.19926128034211` nei Life Events: corretta l'intera classe, con controllo e2e.
- Il `$19,285` segnalato nel prompt non esiste nel codice: è il simbolo `§` letto male. Il controllo
  automatico ora lo garantisce.

## Decisioni e passi che restano a Daniele

1. **Creare l'applicazione Access**, prima di tutto il resto, con la sola tua e-mail.
2. **Collegare Workers Builds** al repository e fare il **primo deploy**. Passi esatti nel README.
   La documentazione Cloudflare consente di proteggere un indirizzo `workers.dev`, ma non dice se accetta
   quello di un Worker non ancora creato: il README ha l'alternativa sicura.
3. Aprire al pubblico o usare un dominio proprio: non previsto in questo giro.

**Decisa da Daniele il 26 dicembre 2026: durata del giorno.** `dayDurationSec` torna da 200 a 86400, il valore
documentato in `docs/TECHNICAL.md`. A 60× un giorno dura 24 minuti invece di circa 3 secondi.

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

1. Accedi con Access, apri `/version.json`, poi il gioco: il badge deve coincidere.
2. Crea una famiglia, poi Settings: annota "Quality in use" e "Frame time".
3. Trascina con un dito, pizzica, ruota con due dita: nessun Sim deve partire da solo.
4. Tieni premuto sul divano: deve aprirsi il menu.
5. Build → posa un mobile; Save; chiudi Safari; riapri; Load.
6. Guarda la casa all'alba, di giorno e di notte: le stanze si leggono bene? Lo specchio del bagno riflette?
