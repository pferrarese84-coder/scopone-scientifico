# Scopone Scientifico — prototipo multiplayer

Gioco di Scopone Scientifico per **4 giocatori a coppie**, pensato per smartphone
in orizzontale, con tavolo unico automatico, Bot e sostituzioni umano ↔ Bot.
Server autoritativo Node + Express + Socket.IO (come “La Stoppa”).

> **Grafica (come “La Stoppa” aggiornata):** sfondo con i “brutti ceffi”
> seduti intorno al tavolino bianco con logo Peroni (`public/tavolo-ceffi.webp`),
> carte napoletane leggere in WebP con retro originale (`public/carte-webp/`,
> precaricate in lobby), riquadri giocatori scuri con badge colorato, fumetto
> dell'ultima azione, etichette gialle e pulsanti Chat/Audio/Regole.
> **Niente fiches, niente piatto, niente mano del mazziere** e
> niente ventaglio in mano ai ceffi. Al posto delle fiches i riquadri mostrano
> punti della coppia e scope. **Quante carte ha preso una coppia non è
> scritto da nessuna parte durante la mano** (niente barra al centro del
> tavolo, niente conteggi nei riquadri): si scopre nel riepilogo finale.
> Le carte prese si impilano fisicamente, coperte, alla destra di un
> giocatore designato della coppia (posto 3 per la coppia 1+3, posto 2
> per la coppia 2+4: nell'anteprima, alla destra di Bot 3 e di Bot 2),
> con uno spessore che cresce in proporzione alle carte prese; la carta
> con cui si fa scopa resta semi-nascosta sotto la pila, rivolta verso il
> giocatore opposto rispetto a chi tiene il mazzetto (le scope di Bot 3
> rivolte verso Pasquale, quelle di Bot 2 verso Bot 4), con una parte
> scoperta che sporge (una per ogni scopa). Le carte-scopa sono grandi
> (112% della larghezza della pila, con bordo e ombra marcati) e
> sporgono parecchio, pur restando semi-nascoste sotto il mazzetto; con
> più scope si aprono a ventaglio ben aperto lungo il lato della pila,
> così ognuna resta chiaramente distinguibile e se ne legge valore e
> seme per quanto possibile. Le pile sono ancorate
> alle coordinate dello sfondo, così stanno **sempre sul piano bianco del
> tavolino** (mai sul pavimento a graniglia) e **lontano dalle birre** in
> ogni punto di vista, alla destra del giocatore designato vicino al
> margine del tavolino: per Bot 3 in alto a sinistra, a sinistra della
> birra in alto senza coprirla; per Bot 2 in alto vicino al margine
> destro, sopra la birra senza coprirla; bordo sinistro verso il basso
> per il giocatore a sinistra; basso-sinistra sopra la mano per il
> proprio posto (alla sua destra finirebbe sulla mano o sulla birra).
>
> **Animazioni delle carte:** a inizio mano le 40 carte coperte volano dal
> posto del mazziere ai 4 giocatori in cascata rapida (~1,8 secondi, il
> primo Bot aspetta che finisca); ogni carta calata vola dal posto del
> giocatore al centro del tavolo Peroni; con la presa, le carte prese e
> quella giocata si raccolgono e volano verso la pila della coppia, che
> cresce all'atterraggio (alla scopa solo banner grande al culmine del
> volo, **senza applausi**, come chiesto da Pasquale); a fine mano anche il
> residuo sul tavolo vola alla coppia dell'ultima presa prima del riepilogo.
> Le animazioni non bloccano i tocchi, non si ripetono al rientro automatico
> e si riducono a suoni/banner con `prefers-reduced-motion`.
>
> **Carte JPG di fallback:** la cartella `public/carte/` (JPG originali, ~13 MB)
> resta nel progetto locale ma **non è inclusa nello ZIP**, per tenerlo leggero:
> il gioco usa le WebP; se una WebP mancasse, il client prova automaticamente
> la JPG corrispondente in `carte/` (se la cartella viene aggiunta) e in ultima
> istanza mostra un'etichetta con il nome della carta.

## Avvio locale

Requisiti: Node.js 18 o superiore.

```bash
npm install
npm start
```

Poi apri **http://localhost:3000**.

Da telefono sulla stessa rete Wi-Fi: apri `http://<IP-del-computer>:3000`
(es. `http://192.168.1.10:3000`). L'IP del computer si trova con `ipconfig`
(Windows) o `ip addr` / `ifconfig` (Linux/macOS).

In alternativa: `avvia-test.sh` (Linux/macOS) o `avvia-test.bat` (Windows)
installano le dipendenze la prima volta e avviano il server.

Variabili d'ambiente facoltative:

- `PORT` — porta del server (default `3000`).
- `BOT_DELAY_MS` — ritardo dei Bot in millisecondi (default `900`; nei test
  automatici viene usato un valore piccolo per completare una mano in fretta).
- `TABLE_KEEP_ALIVE_MS` — quanto il tavolo resta vivo senza nessun umano
  connesso (default 2 ore, come la Stoppa).

## Andare online (come la Stoppa)

1. Crea un **nuovo repository GitHub vuoto** (es. `scopone-scientifico`),
   senza README iniziale.
2. Estrai `scopone-online.zip` e carica nel repository **tutto il contenuto**
   così com'è: `server.js`, `package.json`, `package-lock.json`,
   `.gitignore`, `README.md`, `public/` e `tests/` devono stare alla
   **radice** del repository (niente cartella contenitore).
3. Sul servizio web (lo stesso usato per la Stoppa) crea un nuovo servizio
   collegato a questo repository, con:
   - **Build command:** `npm install`
   - **Start command:** `npm start`

   Il server legge la porta da `process.env.PORT`, quindi non serve altro.
4. A deploy finito apri l'indirizzo del servizio, entra, scegli il posto,
   aggiungi i Bot o condividi l'invito su WhatsApp.

## Come si gioca (prototipo)

1. Entri con il tuo nome (viene ricordato: alle visite successive trovi
   **“Entra come [nome]”**) e **scegli tu il posto dove sederti**: vedi i
   4 posti intorno al tavolino con chi c'è seduto (umano, Bot o libero) e
   il compagno di fronte che ne deriva. Puoi prendere un posto libero o il
   posto di un Bot, mai quello di un altro umano; se sono tutti umani il
   tavolo è completo. Vale anche per chi entra dall'invito WhatsApp.
   Ruota il telefono in orizzontale.
   **Rientro sempre automatico:** se passi a WhatsApp o a un'altra app, se il
   telefono chiude o ricarica la pagina in background, al ritorno rientri da
   solo con lo stesso nome e riprendi posto, carte, coppia, punteggi e turno.
   Il tavolo resta vivo **2 ore** anche se tutti vanno in background, in lobby
   e a partita iniziata. Per dimenticare il rientro su quel telefono usa
   “Cambia nome / esci” nel pannello.
2. In **lobby** il primo umano ⭐ sceglie la partita a **11 o 21 punti**
   (come i 4/8/12 giri nella Stoppa), può aggiungere/rimuovere Bot, condividere
   l'invito su WhatsApp e avviare quando i 4 posti sono pieni.
   In lobby ognuno può anche cambiare posto, spostandosi su un posto
   libero o scambiandosi con un Bot, per scegliere il compagno:
   **posti 1+3 contro 2+4** (compagno di fronte).
3. In partita tocchi una carta in mano: se non può prendere la cali sul tavolo;
   se può prendere, le carte prendibili si illuminano e scegli la combinazione
   con i pulsanti (con **Annulla** per ripensarci).
4. A fine mano vedi il riepilogo completo (carte, denari, settebello, primiera
   con i valori, scope, totale mano e totale partita) e il primo umano fa
   partire la prossima mano. A **fine partita** (11 o 21 punti) parte la
   celebrazione: banner grande con coppa, nomi della coppia vincitrice e
   punteggio finale, coriandoli e **una pernacchia** (`public/pernacchia.mp3`,
   caricata da Pasquale) come sfottò per la coppia perdente — una sola volta,
   per tutti i connessi, rispettando il pulsante Audio on/off e senza
   ripartire al rientro a partita già finita. Il riepilogo finale resta
   consultabile sotto il banner. Dal riepilogo il primo umano ⭐ può chiedere
   la **rivincita immediata** (stessi posti/Bot e stesso target, punteggi
   azzerati, distribuzione subito senza passare dalla lobby; il mazziere
   continua la rotazione) oppure la **nuova partita in lobby** (dove si
   possono cambiare punti, posti e Bot).

## Regole implementate

- Mazzo napoletano da 40 carte, **10 a testa**, tavolo inizialmente vuoto.
- Valori di presa: Asso=1, 2–7 valore numerico, Fante=8, Cavallo=9, Re=10.
- **Presa obbligatoria** se possibile; la carta di **uguale valore ha precedenza**
  sulla somma; altrimenti si prende con combinazioni la cui somma eguaglia la
  carta giocata. Con più prese valide, sceglie il giocatore.
- **Scopa** quando si svuota il tavolo, **inclusa l'ultima giocata della mano**
  (regola fondamentale di Pasquale: è la più emozionante 😊). Vale 1 punto.
- Le carte residue sul tavolo a fine mano vanno alla coppia dell'ultima presa
  (senza scopa per il residuo).
- Punti di mano: **carte** (più di 20), **denari** (più di 5), **settebello**,
  **primiera**, **1 per ogni scopa**. Parità = nessun punto.
- Primiera: 7=21, 6=18, Asso=16, 5=15, 4=14, 3=13, 2=12, figure=10, con la
  migliore carta per ciascun seme. Una coppia senza un seme ha primiera
  incompleta e perde il punto contro una completa; se entrambe sono
  incomplete, nessun punto.
- **Niente napola, niente re bello, niente asso piglia tutto.**
- Fine partita: vince chi raggiunge o supera il target scelto (11 o 21) ed è
  avanti; se le coppie sono pari sopra il target si gioca un'altra mano.
  Poi celebrazione con coppa, coriandoli e pernacchia per i perdenti
  (una sola volta, mai retroattiva al rientro), con rivincita immediata
  a stessi posti/target o nuova partita in lobby.
- Il mazziere ruota a ogni mano. Convenzione di turno: a schermo tu sei in
  basso, il compagno in alto, gli avversari ai lati; inizia il giocatore
  successivo al mazziere (alla sua destra) e il turno procede in senso
  antiorario. La prima mano il mazziere è il primo umano.

## Bot e sostituzioni

- I Bot sono **leali**: usano solo la propria mano e le carte pubbliche/uscite.
  Prendono scope, settebello, denari e carte da primiera quando conviene ed
  evitano per quanto possibile di lasciare un tavolo facilmente scopabile
  (somma totale ≤ 10 o carta singola).
- Se un umano si disconnette (background, WhatsApp, pagina chiusa), il posto
  resta **sempre** occupato, in lobby e a partita iniziata: carte, coppia,
  punteggi e turno restano per il **rientro automatico** con lo stesso nome.
  Se non torna, gli altri possono **sostituirlo con un Bot** (anche in lobby).
  La partita si avvia solo con gli umani connessi, per non restare bloccati.
- Un umano in arrivo **sceglie il posto** (libero in lobby, oppure di un Bot
  anche a partita in corso, conservando mano, posto, coppia, punteggi e
  turno, senza vedere le carte altrui). Nessuno viene seduto in automatico e
  il posto di un altro umano non si può prendere: se il tavolo è pieno di
  umani, resta in attesa con messaggio “tavolo completo” (può seguire e
  scrivere in chat). Chi invece **rientra** con lo stesso nome non risceglie:
  riprende subito il suo posto. Le azioni pendenti di un Bot sostituito
  vengono annullate.
- La chat **non** emette suoni di fiches/monete. I suoni sono solo: carta
  calata, presa e la **pernacchia di fine partita** per la coppia perdente
  (tutti disattivabili con 🔊/🔇; la pernacchia suona una sola volta alla
  celebrazione e non riparte al rientro a partita già finita). Il banner
  grande SCOPA **non** è accompagnato da applausi.

## Test

```bash
npm test
```

31 test: logica (prese, precedenza dell'uguale, scopa all'ultima giocata,
conteggio mano, primiera, target 11/21, mano intera tra Bot), integrazione
Socket.IO (umano + Bot che completa una mano intera, scelta target bloccata in
partita, scelta del posto da nuovo umano (posto libero, posto Bot in lobby e a partita iniziata, posto umano non prendibile, tavolo pieno di umani, scambio col Bot in lobby), sostituzioni, **rientro automatico**
in partita e in lobby con stesso nome/posto/carte, tavolo tenuto vivo e poi
azzerato dopo il keep-alive, **fine partita con rientro senza celebrazione
retroattiva, rivincita immediata a stessi posti/target con punteggi azzerati
e nuova partita in lobby**) e decisione animazioni (distribuzione solo a
nuova mano, giocata solo a `seq` avanzato, niente animazioni retroattive al
primo stato/rientro, residuo di fine mano, coda senza accumulo, spessore
proporzionale della pila prese, carte-scopa registrate per coppia,
**celebrazione di fine partita una sola volta e mai retroattiva** e audit
UI: niente applausi alla scopa, niente barra centrale, nessun conteggio
delle carte prese scritto durante la mano, pernacchia e rivincita presenti).

## Limiti noti del prototipo

- **Un solo tavolo** per server (come la Stoppa): niente stanze multiple.
- Stato solo in memoria: se il server si riavvia, la partita si perde.
- Niente account/password: il rientro automatico avviene con lo stesso nome
  (memorizzato sul telefono per 2 ore), quindi è pensato per un piccolo gruppo
  di amici fidati. Se tutti restano in background oltre le 2 ore, il tavolo
  si azzera.
- Animazioni delle carte lato client (distribuzione, calata, presa, residuo):
  fluidità e inquadratura definitive vanno confermate sul telefono.
- I Bot ragionano in modo basilare sul compagno (non “segnalano” né contano
  tutte le carte in modo perfetto): sono avversari dignitosi, non campioni.
