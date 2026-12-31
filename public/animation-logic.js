/*
 * Logica pura per decidere quali animazioni mostrare a ogni nuovo stato.
 * Usata dal client (window.ScoponeAnimation) e dai test Node (module.exports).
 * Regole chiave:
 * - primo stato ricevuto / rientro: nessuna animazione retroattiva;
 * - distribuzione solo quando inizia davvero una nuova mano;
 * - giocata solo quando lastPlay.seq avanza;
 * - residuo solo nella transizione playing -> handEnd/matchEnd.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ScoponeAnimation = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  function totalHandCards(state) {
    if (!state || !Array.isArray(state.seats)) return 0;
    return state.seats.reduce((n, s) => n + (s ? (s.handCount || 0) : 0), 0);
  }

  function animationDecision(prev, next, options) {
    const opts = options || {};
    const none = {
      deal: false, play: false, residual: false,
      missedPlays: 0, reason: 'none',
    };
    if (!prev || !next || opts.firstState || opts.baselineReset) {
      return { ...none, reason: 'first-state' };
    }
    if (opts.hidden) return { ...none, reason: 'hidden' };

    const newHand = next.phase === 'playing'
      && next.handNumber > 0
      && !next.lastPlay
      && totalHandCards(next) === 40
      && (prev.phase !== 'playing' || prev.handNumber !== next.handNumber);

    const prevSeq = prev.lastPlay ? prev.lastPlay.seq : 0;
    const nextSeq = next.lastPlay ? next.lastPlay.seq : 0;
    // Una giocata è nuova solo nella stessa mano: al cambio mano lastPlay
    // viene azzerato dal server, quindi niente falsi positivi.
    const sameHand = prev.handNumber === next.handNumber && next.handNumber > 0;
    const play = Boolean(next.lastPlay && sameHand && nextSeq > prevSeq);

    const residual = Boolean(
      prev.phase === 'playing'
      && (next.phase === 'handEnd' || next.phase === 'matchEnd')
      && next.summary
      && Array.isArray(next.summary.residualCards)
      && next.summary.residualCards.length > 0
      && next.summary.residualTeam !== null
      && next.summary.residualTeam !== undefined,
    );

    return {
      deal: newHand,
      play,
      residual,
      missedPlays: play ? Math.max(0, nextSeq - prevSeq - 1) : 0,
      reason: newHand ? 'new-hand' : play ? 'play' : residual ? 'residual' : 'none',
    };
  }

  /*
   * Celebrazione di fine partita (banner + coriandoli + pernacchia):
   * parte UNA sola volta, nella transizione verso matchEnd con un nuovo
   * celebrationId assegnato dal server. Primo stato ricevuto, rientro
   * automatico (baselineReset) o pagina nascosta: nessuna celebrazione
   * retroattiva, come per le animazioni delle carte. Gli stati successivi
   * a partita già finita (stesso celebrationId) non la fanno ripartire;
   * una rivincita vinta ha un celebrationId nuovo e celebra di nuovo.
   */
  function celebrationDecision(prev, next, options) {
    const opts = options || {};
    if (!prev || !next || opts.firstState || opts.baselineReset || opts.hidden) return false;
    if (next.phase !== 'matchEnd' || prev.phase === 'matchEnd') return false;
    if (next.winnerTeam !== 0 && next.winnerTeam !== 1) return false;
    const id = next.celebrationId || 0;
    return id > 0 && id !== (prev.celebrationId || 0);
  }

  /*
   * Carte residue a fine mano, ricavate dallo stato precedente:
   * tavolo precedente meno le carte prese dall'ultima giocata, più la carta
   * calata se l'ultima giocata non ha preso. Restituisce oggetti carta
   * completi (id/nome/immagine) pronti da animare.
   */
  function residualCards(prev, next) {
    if (!prev || !next || !next.summary || !next.summary.residualCards) return [];
    const capturedIds = new Set(
      next.lastPlay ? next.lastPlay.captured.map((c) => c.id) : [],
    );
    const cards = (prev.table || []).filter((c) => !capturedIds.has(c.id));
    if (next.lastPlay && next.lastPlay.captured.length === 0) {
      cards.push(next.lastPlay.card);
    }
    // Coerenza con il riepilogo del server: se i conti non tornano
    // (stato precedente non allineato), meglio non animare il residuo.
    if (cards.length !== next.summary.residualCards.length) return [];
    return cards;
  }

  /*
   * Se arrivano giocate ravvicinate non si accumula ritardo: con una giocata
   * già in coda la successiva va veloce, con due o più si salta il volo
   * (resta solo l'aggiornamento di stato, già renderizzato).
   */
  function playSpeed(queuedPlays) {
    if (queuedPlays >= 2) return 0; // salta
    if (queuedPlays === 1) return 0.55; // veloce
    return 1;
  }

  /*
   * Spessore visivo della pila delle carte prese: cresce in modo
   * proporzionale alle carte prese, senza mai scrivere il numero.
   * 0 carte = nessuna pila; poi strati e offset aumentano con continuità
   * (una carta in più si nota, una mano avanzata è chiaramente più alta),
   * con un tetto per non ingombrare il tavolo a pila piena.
   */
  function pileVisual(count) {
    const n = Math.max(0, Math.min(40, Math.floor(count) || 0));
    if (n === 0) return { count: 0, layers: 0, offsetX: 0, offsetY: 0, thickness: 0 };
    const layers = Math.min(14, 1 + Math.floor((n - 1) / 3));
    return {
      count: n,
      layers,
      offsetX: Math.min(10, n * 0.34),
      offsetY: Math.min(24, n * 0.68),
      thickness: Math.min(24, 2 + n * 0.62),
    };
  }

  /*
   * Posizione delle pile sul tavolino Peroni dello sfondo.
   * Lo sfondo (1600x894) è mostrato a tutto schermo con background-size: cover e centrato:
   * ancorando le pile a coordinate dell'immagine sorgente restano sempre
   * sul piano bianco (x 425-1175, y 75-825 nell'immagine), mai sul
   * pavimento a graniglia, a qualsiasi dimensione della finestra.
   * Le coordinate sono scelte lontano dalle quattro birre dello sfondo
   * (alto-sinistra, destra, basso-sinistra, basso-destra) e dai riquadri,
   * Il mazzetto di ciascuna coppia sta alla destra di un giocatore
   * designato della coppia, vicino al margine del tavolino: posto 3
   * (Bot 3 nell'anteprima) per la coppia dei posti 1+3, posto 2 (Bot 2)
   * per la coppia dei posti 2+4. A schermo la posizione ruota con il
   * punto di vista, seguendo il giocatore designato:
   * - seatRight (Bot 2 nell'anteprima): il giocatore a est guarda verso
   *   il centro, quindi la sua destra è verso l'alto dello schermo: pila
   *   in alto vicino al margine destro, sopra la birra di destra senza
   *   coprirla, non più davanti a lui verso il centro;
   * - seatTop (Bot 3 nell'anteprima): il giocatore a nord guarda verso
   *   il basso, la sua destra è a ovest: angolo alto-sinistra del piano,
   *   a sinistra della birra in alto senza coprirla;
   * - seatLeft: il giocatore a ovest guarda verso il centro, la sua
   *   destra è verso il basso: bordo sinistro, sopra la birra
   *   basso-sinistra senza coprirla;
   * - seatSelf: eccezione necessaria, resta basso-sinistra a destra
   *   della birra e sopra la mano da 10 carte (alla destra del giocatore
   *   in basso finirebbe sulla mano o sulla birra basso-destra); la sua
   *   altezza a schermo è gestita dal CSS, qui conta la x.
   * La larghezza a schermo segue la scala dello sfondo (ingombro sorgente
   * circa 80px, con tetto desktop), così la pila resta sul piano e lontana
   * dalle birre anche su telefono piccolo.
   */
  const PILE_SOURCE_POINTS = {
    seatSelf: { x: 510, y: null },
    seatTop: { x: 435, y: 115 },
    seatLeft: { x: 445, y: 360 },
    seatRight: { x: 1104, y: 145 },
  };
  const PILE_SOURCE_WIDTH = 56;
  // Giocatore designato che tiene il mazzetto di ciascuna coppia:
  // coppia posti 1+3 -> posto 3 (Bot 3); coppia posti 2+4 -> posto 2
  // (Bot 2). Indici 0-based dei posti.
  const PILE_HOLDER_SEATS = [2, 1];
  function pileHolderSeat(team) {
    return PILE_HOLDER_SEATS[team === 1 ? 1 : 0];
  }

  /*
   * Disposizione delle carte-scopa semi-nascoste sotto la pila.
   * Le carte-scopa sono rivolte verso il giocatore opposto rispetto a
   * chi tiene il mazzetto (il compagno dall'altra parte del tavolino):
   * mazzetto in alto (Bot 3) -> scope rivolte in basso, verso Pasquale;
   * mazzetto a destra (Bot 2) -> scope rivolte a sinistra, verso Bot 4;
   * e così via per gli altri lati. Una sola carta sta nella posizione
   * base e sporge verso l'opposto.
   * Le carte-scopa sono GRANDI (112% della larghezza della pila, prima
   * 76%) e sporgono parecchio da sotto il mazzetto, restando però
   * semi-nascoste: la parte sotto la pila resta coperta, quella scoperta
   * è abbastanza ampia da distinguere valore e seme. Con più scope le
   * carte si aprono a ventaglio lungo il lato della pila (asse
   * perpendicolare alla direzione in cui sporgono), con passo e
   * rotazione generosi, così ognuna resta distinguibile e in parte
   * leggibile invece di essere coperta dalla successiva. L'apertura
   * totale è limitata (e la rotazione si riduce oltre le 3 scope):
   * anche con molte scope il ventaglio resta sul piano bianco e
   * lontano dalle birre, senza spostare la pila approvata. Gli offset
   * base sono spostati dal lato libero del tavolino (es. in alto verso
   * destra, lontano dal margine sinistro ma senza toccare la birra).
   */
  const SCOPA_MARKER_WIDTH_RATIO = 0.95;
  function scopaMarkerLayout(pos, index, count) {
    const base = {
      // In basso: opposto in alto, carta rivolta in alto (rot 0);
      // spostata a destra per non toccare la birra basso-sinistra.
      seatSelf: { x: 46, y: -66, rot: 0, outX: 0, outY: -1, fanX: 1, fanY: 0, fanStep: 24, rotStep: 16 },
      // In alto (Bot 3): opposto in basso (Pasquale), carta rivolta in
      // basso (rot 180), sporge molto sotto la pila verso di lui.
      seatTop: { x: 35, y: 72, rot: 180, outX: 0, outY: 1, fanX: 1, fanY: 0, fanStep: 24, rotStep: -16 },
      // A sinistra: opposto a destra, carta di traverso rivolta a destra.
      seatLeft: { x: 52, y: -4, rot: 84, outX: 1, outY: 0, fanX: 0, fanY: 1, fanStep: 24, rotStep: -16 },
      // A destra (Bot 2): opposto a sinistra (Bot 4), carta rivolta a
      // sinistra, ventaglio spostato in alto lontano dalla birra destra.
      seatRight: { x: -58, y: -24, rot: -84, outX: -1, outY: 0, fanX: 0, fanY: 1, fanStep: 24, rotStep: 16 },
    }[pos] || { x: 46, y: -66, rot: 0, outX: 0, outY: -1, fanX: 1, fanY: 0, fanStep: 24, rotStep: 16 };
    const n = Math.max(1, Math.floor(count) || 1);
    const i = Math.max(0, Math.min(n - 1, Math.floor(index) || 0));
    const t = i - (n - 1) / 2;
    const step = n === 1 ? 0 : Math.min(base.fanStep, 48 / (n - 1));
    const rotStep = n === 1 ? 0
      : base.rotStep * Math.min(1, 2 / (n - 1));
    return {
      x: base.x + base.fanX * t * step + base.outX * Math.abs(t) * 7,
      y: base.y + base.fanY * t * step + base.outY * Math.abs(t) * 7,
      rot: base.rot + rotStep * t,
    };
  }

  function pileAnchor(pos, wrapWidth, wrapHeight) {
    const point = PILE_SOURCE_POINTS[pos] || PILE_SOURCE_POINTS.seatSelf;
    const scale = Math.max(wrapWidth / 1600, wrapHeight / 894);
    const offsetX = (wrapWidth - 1600 * scale) / 2;
    const offsetY = (wrapHeight - 894 * scale) / 2;
    return {
      left: offsetX + point.x * scale,
      top: point.y === null ? null : offsetY + point.y * scale,
      // Tetto telefono 30; su schermi alti tipo PC mazzetto in misura anteprima.
      width: Math.min(wrapHeight >= 700 ? 64 : 30, Math.max(19, PILE_SOURCE_WIDTH * scale)),
      scale,
    };
  }

  return {
    animationDecision, celebrationDecision, residualCards, playSpeed, totalHandCards,
    pileVisual, pileAnchor, scopaMarkerLayout, pileHolderSeat,
    PILE_SOURCE_POINTS, PILE_SOURCE_WIDTH, PILE_HOLDER_SEATS,
    SCOPA_MARKER_WIDTH_RATIO,
  };
});
