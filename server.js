'use strict';
/*
 * Scopone Scientifico multiplayer — prototipo per Pasquale.
 * Server autoritativo (Express + Socket.IO), tavolo unico automatico.
 *
 * Convenzione posti/turno: i posti 0 e 2 sono una coppia, 1 e 3 l'altra
 * (compagno di fronte). A schermo: tu in basso, il posto successivo in
 * senso antiorario alla tua destra, il compagno in alto, l'altro avversario
 * a sinistra. Il mazziere ruota a ogni mano; inizia il giocatore successivo
 * al mazziere (alla sua destra) e il turno procede in senso antiorario
 * (posto +1 modulo 4).
 *
 * Regole di Pasquale: scopa valida anche all'ultima giocata; niente napola,
 * niente re bello, niente asso piglia tutto; target 11 o 21 scelto in lobby.
 *
 * Grafica/rientro come “La Stoppa” aggiornata: sfondo “brutti ceffi”
 * (tavolo-ceffi.webp), carte WebP leggere con retro originale, niente fiches
 * e niente mano del mazziere. Rientro SEMPRE automatico: se il telefono va
 * in background (WhatsApp, altra app) o chiude/ricarica la pagina, al ritorno
 * il giocatore rientra da solo con lo stesso nome e riprende posto, carte,
 * coppia, punteggi e turno. Il tavolo resta vivo 2 ore anche se tutti vanno
 * in background, in lobby e a partita iniziata.
 */
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const SUITS = ['denari', 'coppe', 'spade', 'bastoni'];
const RANK_NAMES = {
  1: 'Asso', 2: 'Due', 3: 'Tre', 4: 'Quattro', 5: 'Cinque',
  6: 'Sei', 7: 'Sette', 8: 'Otto', 9: 'Nove', 10: 'Dieci',
};
const RANK_LABELS = {
  1: 'Asso', 2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7',
  8: 'Fante', 9: 'Cavallo', 10: 'Re',
};
const PRIMIERA_VALUES = { 7: 21, 6: 18, 1: 16, 5: 15, 4: 14, 3: 13, 2: 12, 8: 10, 9: 10, 10: 10 };

function makeCard(rank, suit) {
  return {
    id: `${rank}-${suit}`,
    rank,
    suit,
    value: rank, // Asso=1, 2..7 numerico, Fante=8, Cavallo=9, Re=10
    name: `${RANK_LABELS[rank]} di ${suit}`,
    // Carte leggere WebP (come la Stoppa aggiornata); fallback JPG se la
    // cartella carte/ è presente, altrimenti il client mostra l'etichetta.
    img: `/carte-webp/${RANK_NAMES[rank]}_di_${suit}.webp`,
    imgFallback: `/carte/${RANK_NAMES[rank]}_di_${suit}.jpg`,
  };
}

function createDeck() {
  const deck = [];
  for (const suit of SUITS) for (let rank = 1; rank <= 10; rank++) deck.push(makeCard(rank, suit));
  return deck;
}

function shuffle(deck, rng = Math.random) {
  const d = deck.slice();
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

function cardById(id) {
  if (typeof id !== 'string') return null;
  const m = /^([1-9]|10)-(denari|coppe|spade|bastoni)$/.exec(id);
  return m ? makeCard(Number(m[1]), m[2]) : null;
}

const teamOfSeat = (seat) => seat % 2;

/*
 * Prese valide per una carta giocata sulle carte del tavolo.
 * - Se sul tavolo c'è una carta di uguale valore, si può prendere solo
 *   quella (una alla volta): l'uguale ha precedenza sulla somma.
 * - Altrimenti tutte le combinazioni (2+ carte) con somma = valore giocato.
 * Restituisce un array di opzioni, ognuna array di carte del tavolo.
 */
function captureOptions(playedCard, tableCards) {
  const equals = tableCards.filter((c) => c.value === playedCard.value);
  if (equals.length > 0) return equals.map((c) => [c]);
  const options = [];
  const cards = tableCards.slice().sort((a, b) => a.value - b.value);
  const chosen = [];
  (function search(start, sum) {
    if (sum === playedCard.value) {
      if (chosen.length >= 2) options.push(chosen.slice());
      return;
    }
    if (sum > playedCard.value) return;
    for (let i = start; i < cards.length; i++) {
      if (sum + cards[i].value > playedCard.value) break; // ordinate per valore
      chosen.push(cards[i]);
      search(i + 1, sum + cards[i].value);
      chosen.pop();
    }
  })(0, 0);
  return options;
}

function sameIdSet(a, b) {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((x) => set.has(x));
}

/*
 * Valida una giocata senza modificare lo stato.
 * captureIds: id delle carte del tavolo che si vogliono prendere ([] = cala).
 */
function validatePlay(state, seat, cardId, captureIds) {
  if (state.phase !== 'playing') return { ok: false, error: 'La partita non è in corso.' };
  if (state.turn !== seat) return { ok: false, error: 'Non è il tuo turno.' };
  const player = state.seats[seat];
  if (!player) return { ok: false, error: 'Posto vuoto.' };
  const card = player.hand.find((c) => c.id === cardId);
  if (!card) return { ok: false, error: 'Non hai quella carta in mano.' };
  if (!Array.isArray(captureIds) || captureIds.some((x) => typeof x !== 'string')) {
    return { ok: false, error: 'Presa non valida.' };
  }
  if (new Set(captureIds).size !== captureIds.length) return { ok: false, error: 'Presa non valida.' };
  const options = captureOptions(card, state.table);
  if (options.length === 0) {
    if (captureIds.length !== 0) return { ok: false, error: 'Con quella carta non puoi prendere.' };
    return { ok: true, card, captured: [] };
  }
  // Presa obbligatoria: se si può prendere, bisogna prendere.
  if (captureIds.length === 0) return { ok: false, error: 'La presa è obbligatoria: devi prendere.' };
  const match = options.find((opt) => sameIdSet(opt.map((c) => c.id), captureIds));
  if (!match) {
    const hasEqual = state.table.some((c) => c.value === card.value);
    return {
      ok: false,
      error: hasEqual
        ? 'C\'è una carta uguale sul tavolo: devi prendere quella.'
        : 'La somma delle carte scelte non fa il valore della carta giocata.',
    };
  }
  return { ok: true, card, captured: match };
}

/*
 * Applica una giocata già validata (la valida di nuovo per sicurezza).
 * La scopa vale anche all'ultima giocata della mano (regola di Pasquale):
 * qui non c'è nessuna eccezione per l'ultima carta.
 */
function applyPlay(state, seat, cardId, captureIds) {
  const v = validatePlay(state, seat, cardId, captureIds);
  if (!v.ok) return v;
  const player = state.seats[seat];
  const team = teamOfSeat(seat);
  player.hand = player.hand.filter((c) => c.id !== cardId);
  state.seen.push(v.card.id);
  let scopa = false;
  if (v.captured.length > 0) {
    const capturedIds = new Set(v.captured.map((c) => c.id));
    state.table = state.table.filter((c) => !capturedIds.has(c.id));
    state.piles[team].push(v.card, ...v.captured);
    for (const c of v.captured) state.seen.push(c.id);
    state.lastCaptureTeam = team;
    if (state.table.length === 0) {
      scopa = true;
      state.scope[team] += 1;
      if (!Array.isArray(state.scopaCards)) state.scopaCards = [[], []];
      state.scopaCards[team].push(v.card);
    }
  } else {
    // Origine della carta sul tavolo (solo grafica PC: sfalsata verso chi l'ha calata).
    state.table.push({ ...v.card, playedBy: seat });
  }
  state.playSeq += 1;
  const event = {
    seq: state.playSeq,
    seat,
    team,
    card: v.card,
    captured: v.captured,
    scopa,
    playerName: player.name,
  };
  state.lastPlay = event;
  const cardsLeft = state.seats.reduce((n, s) => n + (s ? s.hand.length : 0), 0);
  state.turn = cardsLeft > 0 ? (seat + 1) % 4 : null;
  const what = v.captured.length
    ? `prende ${v.captured.map((c) => c.name).join(' + ')} con ${v.card.name}${scopa ? ' — SCOPA!' : ''}`
    : `cala ${v.card.name}`;
  // Fumetto ultima azione per posto (stile Stoppa): resta finché quel
  // giocatore non fa la prossima mossa.
  if (!Array.isArray(state.lastActions)) state.lastActions = [null, null, null, null];
  state.lastActions[seat] = {
    seq: state.playSeq,
    text: scopa ? `SCOPA! ${what}` : what,
    scopa,
    captured: v.captured.length > 0,
  };
  pushLog(state, `${player.name} ${what}.`);
  return { ok: true, event, handEnded: cardsLeft === 0 };
}

function primiera(cards) {
  const best = {};
  for (const suit of SUITS) {
    const ofSuit = cards.filter((c) => c.suit === suit);
    if (ofSuit.length === 0) return { value: null, best: null }; // manca un seme
    best[suit] = ofSuit.reduce((a, b) => (PRIMIERA_VALUES[b.rank] > PRIMIERA_VALUES[a.rank] ? b : a));
  }
  const value = SUITS.reduce((sum, suit) => sum + PRIMIERA_VALUES[best[suit].rank], 0);
  return { value, best };
}

/*
 * Conteggio di fine mano. piles: [carteCoppia0, carteCoppia1] (già incluso
 * il residuo del tavolo), scope: [nScope0, nScope1].
 * Parità = nessun punto. Primiera incompleta (manca un seme) perde contro
 * una completa; se entrambe incomplete, nessun punto.
 */
function scoreHand(piles, scope) {
  const teams = piles.map((cards, t) => {
    const prim = primiera(cards);
    return {
      cards: cards.length,
      denari: cards.filter((c) => c.suit === 'denari').length,
      settebello: cards.some((c) => c.rank === 7 && c.suit === 'denari'),
      primiera: prim.value,
      primieraCards: prim.best
        ? SUITS.map((suit) => ({ suit, name: prim.best[suit].name, value: PRIMIERA_VALUES[prim.best[suit].rank] }))
        : null,
      scope: scope[t],
      breakdown: { carte: 0, denari: 0, settebello: 0, primiera: 0, scope: scope[t] },
      points: 0,
    };
  });
  const [a, b] = teams;
  if (a.cards > 20) a.breakdown.carte = 1; else if (b.cards > 20) b.breakdown.carte = 1;
  if (a.denari > 5) a.breakdown.denari = 1; else if (b.denari > 5) b.breakdown.denari = 1;
  if (a.settebello) a.breakdown.settebello = 1; else if (b.settebello) b.breakdown.settebello = 1;
  if (a.primiera !== null && (b.primiera === null || a.primiera > b.primiera)) a.breakdown.primiera = 1;
  else if (b.primiera !== null && (a.primiera === null || b.primiera > a.primiera)) b.breakdown.primiera = 1;
  for (const t of teams) {
    t.points = t.breakdown.carte + t.breakdown.denari + t.breakdown.settebello
      + t.breakdown.primiera + t.breakdown.scope;
  }
  return { teams };
}

/* Vince chi raggiunge/supera il target ed è avanti; pari sopra target = si continua. */
function matchWinner(scores, target) {
  const [a, b] = scores;
  if (a >= target && a > b) return 0;
  if (b >= target && b > a) return 1;
  return null;
}

function createInitialState() {
  return {
    phase: 'lobby', // lobby | playing | handEnd | matchEnd
    target: 11,
    seats: [null, null, null, null],
    dealer: 0,
    turn: null,
    table: [],
    piles: [[], []],
    scope: [0, 0],
    scopaCards: [[], []], // carte con cui ogni coppia ha fatto scopa (segnaposto sotto la pila)
    scores: [0, 0],
    lastCaptureTeam: null,
    handNumber: 0,
    summary: null,
    winnerTeam: null,
    celebrationId: 0, // cresce a ogni partita vinta: celebrazione una sola volta
    lastPlay: null,
    lastActions: [null, null, null, null], // fumetto ultima azione per posto
    playSeq: 0,
    handStartedAt: 0, // per non far giocare il Bot durante la distribuzione animata
    seen: [], // carte uscite/pubbliche (per i Bot leali)
    log: [],
    chat: [],
    joinCounter: 0,
  };
}

function pushLog(state, text) {
  state.log.push(text);
  if (state.log.length > 80) state.log.splice(0, state.log.length - 80);
}

function dealHand(state, deck = shuffle(createDeck())) {
  for (const s of state.seats) if (s) s.hand = [];
  // Distribuzione una a una partendo dal giocatore dopo il mazziere.
  for (let i = 0; i < 40; i++) {
    const seat = (state.dealer + 1 + i) % 4;
    state.seats[seat].hand.push(deck[i]);
  }
  state.table = [];
  state.piles = [[], []];
  state.scope = [0, 0];
  state.scopaCards = [[], []];
  state.lastCaptureTeam = null;
  state.summary = null;
  state.winnerTeam = null;
  state.seen = [];
  state.lastPlay = null;
  state.lastActions = [null, null, null, null];
  state.turn = (state.dealer + 1) % 4;
  state.phase = 'playing';
  state.handStartedAt = Date.now();
  pushLog(state, `Mano ${state.handNumber}: mazziere ${state.seats[state.dealer].name}, `
    + `inizia ${state.seats[state.turn].name}. Tavolo vuoto, 10 carte a testa.`);
}

/* Chiude la mano: residuo all'ultima presa (senza scopa), conteggio, totale. */
function finalizeHand(state) {
  let residual = [];
  if (state.table.length > 0 && state.lastCaptureTeam !== null) {
    residual = state.table.slice();
    state.piles[state.lastCaptureTeam].push(...residual);
    pushLog(state, `Le carte rimaste sul tavolo (${residual.map((c) => c.name).join(', ')}) `
      + 'vanno alla coppia dell\'ultima presa.');
  }
  state.table = [];
  const summary = scoreHand(state.piles, state.scope);
  summary.residualTeam = residual.length ? state.lastCaptureTeam : null;
  summary.residualCards = residual.map((c) => c.name);
  state.scores = [state.scores[0] + summary.teams[0].points, state.scores[1] + summary.teams[1].points];
  summary.totalScores = state.scores.slice();
  summary.target = state.target;
  state.summary = summary;
  state.winnerTeam = matchWinner(state.scores, state.target);
  state.phase = state.winnerTeam !== null ? 'matchEnd' : 'handEnd';
  // Nuovo id a ogni partita vinta: i client celebrano (banner, coriandoli
  // e pernacchia) una sola volta per id, mai al rientro a partita finita.
  if (state.winnerTeam !== null) state.celebrationId += 1;
  state.turn = null;
  pushLog(state, `Fine mano ${state.handNumber}: ${summary.teams[0].points}–${summary.teams[1].points}. `
    + `Totale partita ${state.scores[0]}–${state.scores[1]} (obiettivo ${state.target}).`);
  return summary;
}

/* ---------------- Bot (leale: solo mano propria + carte pubbliche) ---------------- */

function cardKeepValue(card) {
  // Quanto "dispiace" perdere/cedere questa carta.
  let v = PRIMIERA_VALUES[card.rank] / 4;
  if (card.suit === 'denari') v += 7;
  if (card.rank === 7 && card.suit === 'denari') v += 55; // settebello
  else if (card.rank === 7) v += 13;
  else if (card.rank === 6) v += 7;
  else if (card.rank === 1) v += 4;
  return v;
}

function botChooseMove(state, seat, rng = Math.random) {
  const me = state.seats[seat];
  const seenIds = new Set([...state.seen, ...state.table.map((c) => c.id), ...me.hand.map((c) => c.id)]);
  const unseen = createDeck().filter((c) => !seenIds.has(c.id));
  const unseenByValue = {};
  for (const c of unseen) unseenByValue[c.value] = (unseenByValue[c.value] || 0) + 1;

  // Rischio di lasciare un tavolo scopabile: somma totale <= 10 (o carta singola).
  function tableRisk(tableAfter) {
    if (tableAfter.length === 0) return 0;
    const sum = tableAfter.reduce((n, c) => n + c.value, 0);
    if (sum > 10) return -4; // tavolo "sicuro": piccolo bonus
    const needed = unseenByValue[sum] || 0;
    const p = unseen.length ? needed / unseen.length : 0;
    let risk = 18 + 70 * p;
    // Se sul tavolo c'è roba preziosa, la scopa avversaria fa ancora più male.
    risk += tableAfter.reduce((n, c) => n + cardKeepValue(c), 0) * 0.35;
    return risk;
  }

  let best = null;
  for (const card of me.hand) {
    const options = captureOptions(card, state.table);
    if (options.length > 0) {
      for (const opt of options) {
        const capturedIds = new Set(opt.map((c) => c.id));
        const tableAfter = state.table.filter((c) => !capturedIds.has(c.id));
        let score = 10 + opt.length * 3 + cardKeepValue(card) * 0.6
          + opt.reduce((n, c) => n + cardKeepValue(c), 0);
        if (tableAfter.length === 0) score += 95; // SCOPA (anche all'ultima giocata)
        score -= tableRisk(tableAfter);
        // Non sprecare il settebello per una presa povera se ci sono alternative:
        // il suo valore in cardKeepValue già lo rende una scelta costosa da calare,
        // ma usarlo per prendere lo mette al sicuro nel mazzetto: piccolo bonus.
        if (card.rank === 7 && card.suit === 'denari') score += 20;
        score += rng() * 1.5;
        if (!best || score > best.score) best = { cardId: card.id, captureIds: opt.map((c) => c.id), score };
      }
    } else {
      const tableAfter = [...state.table, card];
      let score = -cardKeepValue(card) * 1.6 - tableRisk(tableAfter);
      // Calare una figura alta è di solito indolore; calare un 7 è quasi sempre male.
      if (card.value >= 8) score += 4;
      // Aiuto basilare al compagno: se sul tavolo c'è già una carta preziosa e
      // calando rendo la somma > 10, la proteggo dalla scopa avversaria.
      const sumBefore = state.table.reduce((n, c) => n + c.value, 0);
      if (sumBefore <= 10 && sumBefore + card.value > 10
        && state.table.some((c) => cardKeepValue(c) > 12)) score += 8;
      score += rng() * 1.5;
      if (!best || score > best.score) best = { cardId: card.id, captureIds: [], score };
    }
  }
  return best ? { cardId: best.cardId, captureIds: best.captureIds } : null;
}

/* ---------------- Server Socket.IO ---------------- */

function sanitizeName(raw) {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().replace(/\s+/g, ' ').slice(0, 20);
  return name.length >= 1 ? name : null;
}

function sanitizeChat(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
  return text.length >= 1 ? text : null;
}

const TABLE_KEEP_ALIVE_MS = 2 * 60 * 60 * 1000; // 2 ore, come la Stoppa

function createGameServer(options = {}) {
  const botDelayMs = Number.isFinite(options.botDelayMs)
    ? options.botDelayMs
    : (Number(process.env.BOT_DELAY_MS) >= 0 && process.env.BOT_DELAY_MS !== undefined
      ? Number(process.env.BOT_DELAY_MS) : 900);
  // Quanto il tavolo resta vivo senza nessun umano connesso (tutti in
  // background): 2 ore di default, accorciabile nei test.
  const keepAliveMs = Number.isFinite(options.keepAliveMs)
    ? options.keepAliveMs
    : (Number(process.env.TABLE_KEEP_ALIVE_MS) > 0
      ? Number(process.env.TABLE_KEEP_ALIVE_MS) : TABLE_KEEP_ALIVE_MS);

  const app = express();
  app.use(express.static(path.join(__dirname, 'public')));
  app.get('/healthz', (req, res) => res.json({ ok: true, game: 'scopone-scientifico' }));
  const httpServer = http.createServer(app);
  const io = new Server(httpServer);

  const state = createInitialState();
  const waiters = new Map(); // socketId -> { name, joinSeq }
  let pendingBotKey = null;
  let pendingBotTimer = null;
  let cleanupTimer = null;
  let closed = false;
  const replyOf = (payload, ack) => {
    const cb = typeof ack === 'function' ? ack : (typeof payload === 'function' ? payload : null);
    return (obj) => { if (cb) cb(obj); };
  };

  const seatOfSocket = (socketId) => state.seats.findIndex((s) => s && s.socketId === socketId);
  function hostSeat() {
    // Primo umano (per ordine di arrivo) ancora connesso.
    let best = null;
    state.seats.forEach((s, i) => {
      if (s && !s.isBot && s.connected && (best === null || s.joinSeq < state.seats[best].joinSeq)) best = i;
    });
    return best;
  }

  function anyHumanConnected() {
    return waiters.size > 0
      || state.seats.some((s) => s && !s.isBot && s.connected);
  }

  function cancelTableCleanup() {
    if (cleanupTimer) { clearTimeout(cleanupTimer); cleanupTimer = null; }
  }

  // Il tavolo NON si cancella appena tutti vanno in background (WhatsApp,
  // altra app, pagina chiusa): resta vivo keepAliveMs (2 ore), così chiunque
  // rientri riprende posto, carte, coppia, punteggi e turno. Solo dopo quel
  // tempo senza nessun umano connesso il tavolo si azzera per il prossimo gruppo.
  function scheduleTableCleanup() {
    cancelTableCleanup();
    if (closed || anyHumanConnected()) return;
    cleanupTimer = setTimeout(() => {
      cleanupTimer = null;
      if (closed || anyHumanConnected()) return;
      if (pendingBotTimer) clearTimeout(pendingBotTimer);
      pendingBotTimer = null;
      pendingBotKey = null;
      waiters.clear();
      Object.assign(state, createInitialState());
      broadcast();
    }, keepAliveMs);
    if (cleanupTimer.unref) cleanupTimer.unref();
  }

  function viewFor(socketId) {
    const yourSeat = seatOfSocket(socketId);
    const host = hostSeat();
    return {
      phase: state.phase,
      target: state.target,
      dealer: state.dealer,
      turn: state.turn,
      handNumber: state.handNumber,
      scores: state.scores,
      scope: state.scope,
      pileCounts: [state.piles[0].length, state.piles[1].length],
      scopaCards: state.scopaCards || [[], []],
      table: state.table,
      seats: state.seats.map((s, i) => (s ? {
        seat: i, name: s.name, isBot: s.isBot, connected: s.connected,
        handCount: s.hand.length, team: teamOfSeat(i), isHost: i === host,
      } : null)),
      yourSeat: yourSeat >= 0 ? yourSeat : null,
      yourHand: yourSeat >= 0 ? state.seats[yourSeat].hand : [],
      hostSeat: host,
      // Chi è in attesa sta scegliendo il posto: può prendere un posto
      // libero (in lobby) o quello di un Bot (anche a partita iniziata),
      // mai quello di un altro umano. tableFull = tutti umani.
      waiting: waiters.has(socketId)
        ? {
          name: waiters.get(socketId).name,
          choosingSeat: true,
          botSeats: state.seats.map((s, i) => (s && s.isBot ? i : null)).filter((x) => x !== null),
          selectableSeats: state.seats.map((s, i) => (!s || s.isBot ? i : null)).filter((x) => x !== null),
          tableFull: state.seats.every((s) => s && !s.isBot),
        }
        : null,
      summary: state.summary,
      winnerTeam: state.winnerTeam,
      celebrationId: state.celebrationId,
      lastPlay: state.lastPlay,
      lastActions: state.lastActions,
      log: state.log.slice(-30),
      chat: state.chat.slice(-50),
    };
  }

  function broadcast() {
    for (const socket of io.sockets.sockets.values()) socket.emit('state', viewFor(socket.id));
  }

  function afterPlay(result) {
    if (result && result.handEnded) finalizeHand(state);
    broadcast();
    scheduleBot();
  }

  function scheduleBot() {
    if (state.phase !== 'playing' || state.turn === null) return;
    const seat = state.turn;
    const player = state.seats[seat];
    if (!player || !player.isBot) return;
    const key = `${seat}:${player.generation}:${state.playSeq}:${state.handNumber}`;
    if (pendingBotKey === key || closed) return;
    pendingBotKey = key;
    // Prima giocata della mano: aspetta che finisca la distribuzione
    // animata lato client (~1,8 s), così non si sovrappongono.
    let delay = botDelayMs;
    if (!state.lastPlay && state.handStartedAt) {
      const elapsed = Date.now() - state.handStartedAt;
      delay = Math.max(delay, 1950 - elapsed);
    }
    pendingBotTimer = setTimeout(() => {
      if (pendingBotKey === key) pendingBotKey = null;
      // Protezione: se il Bot è stato sostituito o il turno è cambiato, non agire.
      const current = state.seats[seat];
      if (state.phase !== 'playing' || state.turn !== seat || !current || !current.isBot
        || current.generation !== player.generation) return;
      const move = botChooseMove(state, seat);
      if (!move) return;
      const result = applyPlay(state, seat, move.cardId, move.captureIds);
      if (result.ok) afterPlay(result);
    }, delay);
  }

  function isHost(socketId) {
    const seat = seatOfSocket(socketId);
    return seat >= 0 && seat === hostSeat();
  }

  io.on('connection', (socket) => {
    socket.emit('state', viewFor(socket.id));

    socket.on('join', (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const alreadySeat = seatOfSocket(socket.id);
      if (alreadySeat >= 0) return reply({ ok: true, seat: alreadySeat });
      if (waiters.has(socket.id)) return reply({ ok: true, waiting: true, choosingSeat: true });
      const name = sanitizeName(payload && payload.name);
      if (!name) return reply({ ok: false, error: 'Inserisci un nome (max 20 caratteri).' });
      cancelTableCleanup(); // qualcuno è tornato: il tavolo resta vivo
      // Rientro automatico dopo background/WhatsApp/pagina ricaricata: se lo
      // stesso nome risulta disconnesso (lobby o partita), il nuovo socket
      // riprende quel posto con carte, coppia, punteggi e turno intatti.
      const backSeat = state.seats.findIndex(
        (s) => s && !s.isBot && !s.connected && s.name.toLowerCase() === name.toLowerCase(),
      );
      if (backSeat >= 0) {
        const s = state.seats[backSeat];
        s.connected = true;
        s.socketId = socket.id;
        s.generation += 1;
        pushLog(state, `${s.name} è rientrato al tavolo.`);
        broadcast();
        return reply({ ok: true, seat: backSeat });
      }
      // Nuovo umano (anche da invito WhatsApp): NON viene seduto in
      // automatico. Resta in attesa e sceglie lui il posto con
      // 'chooseSeat': un posto libero in lobby oppure il posto di un Bot
      // (anche a partita iniziata). Il posto di un altro umano non si
      // può prendere; se sono tutti umani il tavolo è completo.
      waiters.set(socket.id, { name, joinSeq: ++state.joinCounter });
      broadcast();
      return reply({ ok: true, waiting: true, choosingSeat: true });
    });

    // Scelta del posto da parte di un nuovo umano in attesa.
    function chooseSeat(payload, ack) {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const waiter = waiters.get(socket.id);
      if (!waiter) return reply({ ok: false, error: 'Non stai scegliendo un posto.' });
      const seat = payload && Number.isInteger(payload.seat) ? payload.seat : -1;
      if (seat < 0 || seat > 3) return reply({ ok: false, error: 'Posto non valido.' });
      const target = state.seats[seat];
      if (target && !target.isBot) {
        return reply({ ok: false, error: `Il posto ${seat + 1} è di ${target.name}: scegli un posto libero o di un Bot.` });
      }
      if (!target && state.phase !== 'lobby') {
        return reply({ ok: false, error: 'A partita iniziata puoi prendere solo il posto di un Bot.' });
      }
      if (target && target.isBot) {
        // Prende il posto del Bot: conserva mano, posto, coppia,
        // punteggi e turno; invalida azioni pendenti del Bot.
        state.seats[seat] = {
          name: waiter.name, isBot: false, connected: true, socketId: socket.id,
          hand: target.hand, joinSeq: waiter.joinSeq, generation: target.generation + 1,
        };
        state.lastActions[seat] = null;
        pushLog(state, `${waiter.name} ha preso il posto del Bot al posto ${seat + 1}.`);
      } else {
        state.seats[seat] = {
          name: waiter.name, isBot: false, connected: true, socketId: socket.id,
          hand: [], joinSeq: waiter.joinSeq, generation: 0,
        };
        pushLog(state, `${waiter.name} si è seduto al posto ${seat + 1}.`);
      }
      waiters.delete(socket.id);
      broadcast();
      scheduleBot();
      return reply({ ok: true, seat });
    }
    socket.on('chooseSeat', chooseSeat);
    socket.on('takeBotSeat', chooseSeat); // compatibilità col vecchio nome

    socket.on('changeSeat', (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const from = seatOfSocket(socket.id);
      const to = payload && Number.isInteger(payload.seat) ? payload.seat : -1;
      if (state.phase !== 'lobby') return reply({ ok: false, error: 'Il posto si cambia solo in lobby.' });
      if (from < 0 || to < 0 || to > 3 || to === from) {
        return reply({ ok: false, error: 'Posto non valido.' });
      }
      const target = state.seats[to];
      if (target && !target.isBot) {
        return reply({ ok: false, error: `Il posto ${to + 1} è di ${target.name}.` });
      }
      // Posto libero: si sposta. Posto di un Bot: si scambia col Bot,
      // che prende il suo vecchio posto (rinominato col nuovo numero).
      state.seats[to] = state.seats[from];
      state.seats[from] = target;
      if (target) {
        target.name = `Bot ${from + 1}`;
        target.generation += 1;
        pushLog(state, `${state.seats[to].name} si è scambiato col Bot e ora è al posto ${to + 1}.`);
      } else {
        pushLog(state, `${state.seats[to].name} si è spostato al posto ${to + 1}.`);
      }
      broadcast();
      return reply({ ok: true });
    });

    socket.on('setTarget', (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      if (!isHost(socket.id)) return reply({ ok: false, error: 'Solo il primo umano può scegliere i punti.' });
      if (state.phase !== 'lobby') return reply({ ok: false, error: 'I punti si scelgono prima dell\'avvio.' });
      const target = payload && payload.target;
      if (target !== 11 && target !== 21) return reply({ ok: false, error: 'Scegli 11 o 21 punti.' });
      state.target = target;
      pushLog(state, `Partita a ${target} punti.`);
      broadcast();
      return reply({ ok: true });
    });

    socket.on('addBot', (payload, ack) => {
      const reply = replyOf(payload, ack);
      if (!isHost(socket.id)) return reply({ ok: false, error: 'Solo il primo umano può aggiungere Bot.' });
      if (state.phase !== 'lobby') return reply({ ok: false, error: 'I Bot si aggiungono in lobby.' });
      const freeSeat = state.seats.findIndex((s) => s === null);
      if (freeSeat < 0) return reply({ ok: false, error: 'Tavolo pieno.' });
      state.seats[freeSeat] = {
        name: `Bot ${freeSeat + 1}`, isBot: true, connected: true, socketId: null,
        hand: [], joinSeq: ++state.joinCounter, generation: 0,
      };
      pushLog(state, `Bot ${freeSeat + 1} si è seduto al posto ${freeSeat + 1}.`);
      broadcast();
      return reply({ ok: true });
    });

    socket.on('removeBot', (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      if (!isHost(socket.id)) return reply({ ok: false, error: 'Solo il primo umano può rimuovere Bot.' });
      if (state.phase !== 'lobby') return reply({ ok: false, error: 'I Bot si rimuovono in lobby.' });
      const seat = payload && Number.isInteger(payload.seat) ? payload.seat : -1;
      if (!state.seats[seat] || !state.seats[seat].isBot) return reply({ ok: false, error: 'Nessun Bot lì.' });
      pushLog(state, `${state.seats[seat].name} ha lasciato il tavolo.`);
      state.seats[seat] = null;
      broadcast();
      return reply({ ok: true });
    });

    socket.on('startMatch', (payload, ack) => {
      const reply = replyOf(payload, ack);
      if (!isHost(socket.id)) return reply({ ok: false, error: 'Solo il primo umano può avviare la partita.' });
      if (state.phase !== 'lobby') return reply({ ok: false, error: 'Partita già avviata.' });
      if (state.seats.some((s) => s === null)) return reply({ ok: false, error: 'Servono 4 giocatori: aggiungi Bot o invita amici.' });
      const away = state.seats.find((s) => s && !s.isBot && !s.connected);
      if (away) {
        return reply({ ok: false, error: `${away.name} è in background: aspetta che rientri o sostituiscilo con un Bot.` });
      }
      state.scores = [0, 0];
      state.handNumber = 1;
      state.dealer = hostSeat();
      pushLog(state, `Partita a ${state.target} punti: si comincia!`);
      dealHand(state);
      broadcast();
      scheduleBot();
      return reply({ ok: true });
    });

    socket.on('playCard', (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const seat = seatOfSocket(socket.id);
      if (seat < 0) return reply({ ok: false, error: 'Non sei seduto al tavolo.' });
      const cardId = payload && typeof payload.cardId === 'string' ? payload.cardId : '';
      const captureIds = payload && Array.isArray(payload.captureIds) ? payload.captureIds : null;
      if (!cardById(cardId) || captureIds === null) return reply({ ok: false, error: 'Giocata non valida.' });
      const result = applyPlay(state, seat, cardId, captureIds);
      if (!result.ok) return reply({ ok: false, error: result.error });
      afterPlay(result);
      return reply({ ok: true });
    });

    socket.on('replaceDisconnected', (payload, ack) => {
      const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
      const requester = seatOfSocket(socket.id);
      if (requester < 0) return reply({ ok: false, error: 'Non sei seduto al tavolo.' });
      // Consentita anche in lobby: il posto del disconnesso resta occupato
      // per il rientro automatico, ma gli altri possono liberarlo con un Bot.
      const seat = payload && Number.isInteger(payload.seat) ? payload.seat : -1;
      const target = state.seats[seat];
      if (!target || target.isBot || target.connected) {
        return reply({ ok: false, error: 'Quel giocatore non è disconnesso.' });
      }
      const oldName = target.name;
      target.name = `Bot ${seat + 1}`;
      target.isBot = true;
      target.connected = true;
      target.socketId = null;
      target.generation += 1; // invalida eventuali azioni pendenti
      state.lastActions[seat] = null;
      pushLog(state, `${oldName} è stato sostituito da un Bot (posto ${seat + 1}); carte e coppia restano.`);
      broadcast();
      scheduleBot();
      return reply({ ok: true });
    });

    socket.on('nextHand', (payload, ack) => {
      const reply = replyOf(payload, ack);
      if (!isHost(socket.id)) return reply({ ok: false, error: 'Solo il primo umano può far partire la prossima mano.' });
      if (state.phase !== 'handEnd') return reply({ ok: false, error: 'La mano non è finita.' });
      state.dealer = (state.dealer + 1) % 4;
      state.handNumber += 1;
      dealHand(state);
      broadcast();
      scheduleBot();
      return reply({ ok: true });
    });

    // Rivincita immediata dal riepilogo finale: stessi posti/Bot e stesso
    // target (11 o 21), punteggi azzerati e distribuzione subito, senza
    // passare dalla lobby. Il mazziere continua la rotazione dalla mano
    // appena finita (come tra una mano e l'altra).
    socket.on('rematch', (payload, ack) => {
      const reply = replyOf(payload, ack);
      if (!isHost(socket.id)) return reply({ ok: false, error: 'Solo il primo umano può chiedere la rivincita.' });
      if (state.phase !== 'matchEnd') return reply({ ok: false, error: 'La rivincita si chiede a partita finita.' });
      if (state.seats.some((s) => s === null)) {
        return reply({ ok: false, error: 'Servono 4 giocatori: torna in lobby e completa il tavolo.' });
      }
      const away = state.seats.find((s) => s && !s.isBot && !s.connected);
      if (away) {
        return reply({ ok: false, error: `${away.name} è in background: aspetta che rientri o sostituiscilo con un Bot.` });
      }
      state.scores = [0, 0];
      state.handNumber = 1;
      state.dealer = (state.dealer + 1) % 4;
      pushLog(state, `Rivincita subito: stessa partita a ${state.target} punti, stessi posti. Si riparte!`);
      dealHand(state);
      broadcast();
      scheduleBot();
      return reply({ ok: true });
    });

    socket.on('newMatch', (payload, ack) => {
      const reply = replyOf(payload, ack);
      if (!isHost(socket.id)) return reply({ ok: false, error: 'Solo il primo umano può aprire una nuova partita.' });
      if (state.phase !== 'matchEnd' && state.phase !== 'handEnd') {
        return reply({ ok: false, error: 'La partita è ancora in corso.' });
      }
      state.phase = 'lobby';
      state.scores = [0, 0];
      state.table = [];
      state.piles = [[], []];
      state.scope = [0, 0];
      state.scopaCards = [[], []];
      state.summary = null;
      state.winnerTeam = null;
      state.turn = null;
      state.handNumber = 0;
      state.lastPlay = null;
      state.lastActions = [null, null, null, null];
      for (const s of state.seats) if (s) s.hand = [];
      pushLog(state, 'Nuova partita: si torna in lobby (potete cambiare punti e posti).');
      broadcast();
      return reply({ ok: true });
    });

    let lastChatAt = 0;
    socket.on('chat', (payload) => {
      const text = sanitizeChat(payload && payload.text);
      if (!text) return;
      const now = Date.now();
      if (now - lastChatAt < 400) return;
      lastChatAt = now;
      const seat = seatOfSocket(socket.id);
      const name = seat >= 0 ? state.seats[seat].name
        : (waiters.has(socket.id) ? waiters.get(socket.id).name : null);
      if (!name) return;
      state.chat.push({ name, text, at: now });
      if (state.chat.length > 50) state.chat.splice(0, state.chat.length - 50);
      broadcast();
    });

    socket.on('disconnect', () => {
      waiters.delete(socket.id);
      const seat = seatOfSocket(socket.id);
      if (seat >= 0) {
        const player = state.seats[seat];
        // Il posto resta SEMPRE occupato, in lobby e a partita iniziata:
        // carte, coppia, punteggi, turno e mazziere vengono conservati per
        // il rientro automatico (background/WhatsApp/pagina chiusa). Gli
        // altri possono comunque sostituirlo con un Bot se non torna.
        player.connected = false;
        player.socketId = null;
        player.generation += 1;
        pushLog(state, `${player.name} si è disconnesso (background). `
          + 'Può rientrare e riprendere il suo posto.');
      }
      // Se non resta nessun umano connesso, il tavolo resta vivo 2 ore.
      if (!anyHumanConnected()) scheduleTableCleanup();
      broadcast();
    });
  });

  function close() {
    closed = true;
    if (pendingBotTimer) clearTimeout(pendingBotTimer);
    pendingBotKey = null;
    cancelTableCleanup();
    io.close();
    return new Promise((resolve) => httpServer.close(() => resolve()));
  }
  return { app, httpServer, io, state, close };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const { httpServer } = createGameServer();
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Scopone Scientifico in ascolto su http://localhost:${port}`);
    console.log('Da telefono sulla stessa rete Wi-Fi: http://<IP-del-computer>:' + port);
  });
}

module.exports = {
  SUITS, RANK_NAMES, RANK_LABELS, PRIMIERA_VALUES,
  makeCard, createDeck, shuffle, cardById, teamOfSeat,
  captureOptions, validatePlay, applyPlay,
  primiera, scoreHand, matchWinner,
  createInitialState, dealHand, finalizeHand, botChooseMove,
  sanitizeName, sanitizeChat, createGameServer, TABLE_KEEP_ALIVE_MS,
};
