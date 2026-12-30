'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  makeCard, createDeck, captureOptions, validatePlay, applyPlay,
  primiera, scoreHand, matchWinner, createInitialState, dealHand,
  finalizeHand, botChooseMove,
} = require('../server.js');

const C = (rank, suit) => makeCard(rank, suit);
const ids = (options) => options.map((o) => o.map((c) => c.id).sort().join('+')).sort();

function playingState({ table = [], hands = [[], [], [], []], turn = 0 } = {}) {
  const s = createInitialState();
  s.phase = 'playing';
  s.table = table;
  s.turn = turn;
  s.seats = hands.map((hand, i) => ({
    name: 'P' + (i + 1), isBot: false, connected: true, socketId: 's' + i,
    hand, joinSeq: i + 1, generation: 0,
  }));
  return s;
}

test('mazzo: 40 carte uniche, valori corretti', () => {
  const deck = createDeck();
  assert.equal(deck.length, 40);
  assert.equal(new Set(deck.map((c) => c.id)).size, 40);
  assert.equal(C(1, 'denari').value, 1);
  assert.equal(C(7, 'coppe').value, 7);
  assert.equal(C(8, 'spade').value, 8); // Fante
  assert.equal(C(9, 'bastoni').value, 9); // Cavallo
  assert.equal(C(10, 'denari').value, 10); // Re
});

test('presa per somma e scelte multiple', () => {
  const table = [C(2, 'coppe'), C(3, 'spade'), C(5, 'bastoni'), C(1, 'denari'), C(4, 'coppe')];
  // Giocando un 5: opzioni 2+3, 1+4 (niente uguale? c'è il 5 di bastoni: uguale!)
  assert.deepEqual(ids(captureOptions(C(5, 'denari'), table)), ['5-bastoni']);
  const table2 = [C(2, 'coppe'), C(3, 'spade'), C(1, 'denari'), C(4, 'coppe'), C(6, 'spade')];
  assert.deepEqual(
    ids(captureOptions(C(5, 'denari'), table2)),
    ['1-denari+4-coppe', '2-coppe+3-spade'],
  );
  // Somma con tre carte
  assert.deepEqual(
    ids(captureOptions(C(6, 'denari'), [C(1, 'coppe'), C(2, 'spade'), C(3, 'bastoni')])),
    ['1-coppe+2-spade+3-bastoni'],
  );
  // Nessuna presa possibile
  assert.deepEqual(captureOptions(C(2, 'denari'), [C(9, 'coppe'), C(10, 'spade')]), []);
});

test('carta uguale ha precedenza sulla somma', () => {
  const table = [C(7, 'coppe'), C(3, 'spade'), C(4, 'bastoni')];
  assert.deepEqual(ids(captureOptions(C(7, 'denari'), table)), ['7-coppe']);
  const s = playingState({ table, hands: [[C(7, 'denari')], [], [], []] });
  const bad = validatePlay(s, 0, '7-denari', ['3-spade', '4-bastoni']);
  assert.equal(bad.ok, false);
  assert.match(bad.error, /uguale/);
  assert.equal(validatePlay(s, 0, '7-denari', ['7-coppe']).ok, true);
});

test('presa obbligatoria e validazioni', () => {
  const s = playingState({
    table: [C(3, 'spade'), C(4, 'bastoni')],
    hands: [[C(7, 'denari'), C(2, 'coppe')], [], [], []],
  });
  assert.equal(validatePlay(s, 0, '7-denari', []).ok, false); // deve prendere 3+4
  assert.equal(validatePlay(s, 0, '7-denari', ['3-spade']).ok, false); // somma sbagliata
  assert.equal(validatePlay(s, 0, '7-denari', ['3-spade', '4-bastoni']).ok, true);
  assert.equal(validatePlay(s, 0, '2-coppe', []).ok, true); // il 2 non può prendere: cala
  assert.equal(validatePlay(s, 0, '2-coppe', ['3-spade']).ok, false);
  assert.equal(validatePlay(s, 1, '7-denari', []).ok, false); // non è il suo turno
  assert.equal(validatePlay(s, 0, '9-denari', []).ok, false); // carta non in mano
});

test('scopa normale e SCOPA ALL\'ULTIMA GIOCATA (regola di Pasquale)', () => {
  // Ultima carta della mano in assoluto: svuota il tavolo e vale scopa.
  const s = playingState({
    table: [C(5, 'coppe')],
    hands: [[C(5, 'denari')], [], [], []],
  });
  const r = applyPlay(s, 0, '5-denari', ['5-coppe']);
  assert.equal(r.ok, true);
  assert.equal(r.event.scopa, true);
  assert.equal(r.handEnded, true);
  assert.equal(s.scope[0], 1);
  assert.equal(s.piles[0].length, 2);
  // Carta-scopa registrata per il segnaposto semi-nascosto sotto la pila.
  assert.deepEqual(s.scopaCards[0].map((c) => c.id), ['5-denari']);
  assert.deepEqual(s.scopaCards[1], []);

  // Scopa a metà mano
  const s2 = playingState({
    table: [C(2, 'coppe'), C(3, 'spade')],
    hands: [[C(5, 'denari'), C(9, 'coppe')], [C(1, 'coppe')], [], []],
  });
  const r2 = applyPlay(s2, 0, '5-denari', ['2-coppe', '3-spade']);
  assert.equal(r2.event.scopa, true);
  assert.equal(s2.scope[0], 1);
  assert.equal(s2.turn, 1);
  assert.deepEqual(s2.scopaCards[0].map((c) => c.id), ['5-denari']);
});

test('residuo finale all\'ultima presa, senza scopa', () => {
  const s = playingState({
    table: [C(9, 'coppe'), C(10, 'spade')],
    hands: [[], [], [], []],
  });
  s.piles = [[C(1, 'denari')], []];
  s.lastCaptureTeam = 0;
  s.scope = [1, 0];
  const summary = finalizeHand(s);
  assert.equal(s.piles[0].length, 3);
  assert.equal(s.table.length, 0);
  assert.equal(summary.teams[0].scope, 1); // il residuo non aggiunge scope
  assert.deepEqual(summary.residualCards.sort(), ['Cavallo di coppe', 'Re di spade']);
});

test('primiera: valori, parità, seme mancante', () => {
  const full = [C(7, 'denari'), C(6, 'coppe'), C(1, 'spade'), C(5, 'bastoni')];
  assert.equal(primiera(full).value, 21 + 18 + 16 + 15);
  assert.equal(primiera([C(7, 'denari'), C(7, 'coppe'), C(7, 'spade')]).value, null);
  // Migliore carta per seme
  const p = primiera([C(2, 'denari'), C(7, 'denari'), C(10, 'coppe'), C(3, 'spade'), C(4, 'bastoni')]);
  assert.equal(p.value, 21 + 10 + 13 + 14);
});

test('conteggio mano: carte, denari, settebello, primiera, scope', () => {
  const deck = createDeck();
  // Coppia 0: tutti i denari (10) + 11 altre = 21 carte; coppia 1: 19.
  const denari = deck.filter((c) => c.suit === 'denari');
  const others = deck.filter((c) => c.suit !== 'denari');
  const pile0 = [...denari, ...others.slice(0, 11)];
  const pile1 = others.slice(11);
  const { teams } = scoreHand([pile0, pile1], [2, 1]);
  assert.equal(teams[0].cards, 21);
  assert.equal(teams[0].breakdown.carte, 1);
  assert.equal(teams[0].breakdown.denari, 1);
  assert.equal(teams[0].breakdown.settebello, 1);
  assert.equal(teams[0].points, 1 + 1 + 1 + teams[0].breakdown.primiera + 2);
  assert.equal(teams[1].points, teams[1].breakdown.primiera + 1);
});

test('conteggio: parità 20-20 e 5-5 denari, primiera pari = nessun punto', () => {
  // Costruzione simmetrica: ogni coppia ha 20 carte, 5 denari, primiera uguale,
  // settebello alla coppia 0.
  const pile0 = [
    C(7, 'denari'), C(6, 'denari'), C(5, 'denari'), C(4, 'denari'), C(3, 'denari'),
    C(7, 'coppe'), C(6, 'coppe'), C(5, 'coppe'), C(4, 'coppe'), C(3, 'coppe'),
    C(7, 'spade'), C(6, 'spade'), C(5, 'spade'), C(4, 'spade'), C(3, 'spade'),
    C(7, 'bastoni'), C(6, 'bastoni'), C(5, 'bastoni'), C(4, 'bastoni'), C(3, 'bastoni'),
  ];
  const pile1 = createDeck().filter((c) => !pile0.some((p) => p.id === c.id));
  assert.equal(pile1.length, 20);
  const { teams } = scoreHand([pile0, pile1], [0, 0]);
  assert.equal(teams[0].breakdown.carte, 0);
  assert.equal(teams[1].breakdown.carte, 0);
  assert.equal(teams[0].denari, 5);
  assert.equal(teams[0].breakdown.denari, 0);
  assert.equal(teams[1].breakdown.denari, 0);
  assert.equal(teams[0].breakdown.settebello, 1);
  // Primiera 0: 21*4=84; primiera 1: migliore per seme = 2(12) ovunque? denari max rimasto 2, ecc.
  assert.equal(teams[0].primiera, 84);
  assert.equal(teams[0].breakdown.primiera, 1);
});

test('primiera incompleta perde contro completa; entrambe incomplete = 0', () => {
  const complete = [C(2, 'denari'), C(2, 'coppe'), C(2, 'spade'), C(2, 'bastoni')];
  const incomplete = [C(7, 'denari'), C(7, 'coppe'), C(7, 'spade')];
  let { teams } = scoreHand([complete, incomplete], [0, 0]);
  assert.equal(teams[0].breakdown.primiera, 1);
  assert.equal(teams[1].breakdown.primiera, 0);
  ({ teams } = scoreHand([incomplete, [C(7, 'bastoni')]], [0, 0]));
  assert.equal(teams[0].breakdown.primiera, 0);
  assert.equal(teams[1].breakdown.primiera, 0);
});

test('fine partita: target 11 e 21, pari sopra target si continua', () => {
  assert.equal(matchWinner([11, 9], 11), 0);
  assert.equal(matchWinner([10, 11], 11), 1);
  assert.equal(matchWinner([11, 11], 11), null);
  assert.equal(matchWinner([12, 12], 11), null);
  assert.equal(matchWinner([13, 12], 11), 0);
  assert.equal(matchWinner([20, 19], 21), null);
  assert.equal(matchWinner([21, 21], 21), null);
  assert.equal(matchWinner([22, 21], 21), 0);
});

test('distribuzione: 10 a testa, tavolo vuoto, inizia dopo il mazziere', () => {
  const s = createInitialState();
  s.seats = [0, 1, 2, 3].map((i) => ({
    name: 'P' + i, isBot: true, connected: true, socketId: null, hand: [], joinSeq: i, generation: 0,
  }));
  s.dealer = 2;
  s.handNumber = 1;
  dealHand(s, createDeck());
  assert.deepEqual(s.seats.map((x) => x.hand.length), [10, 10, 10, 10]);
  assert.equal(s.table.length, 0);
  assert.equal(s.turn, 3);
  assert.deepEqual(s.scopaCards, [[], []]); // pile e segnaposti azzerati
  const all = s.seats.flatMap((x) => x.hand.map((c) => c.id));
  assert.equal(new Set(all).size, 40);
});

test('bot: fa scopa e prende il settebello quando può', () => {
  const s = playingState({
    table: [C(7, 'denari')],
    hands: [[C(7, 'coppe'), C(2, 'spade')], [], [], []],
  });
  const move = botChooseMove(s, 0, () => 0);
  assert.equal(move.cardId, '7-coppe');
  assert.deepEqual(move.captureIds, ['7-denari']);

  // Non cala il settebello se ha un'alternativa indolore
  const s2 = playingState({
    table: [C(10, 'coppe')],
    hands: [[C(7, 'denari'), C(9, 'spade')], [], [], []],
  });
  const move2 = botChooseMove(s2, 0, () => 0);
  assert.equal(move2.cardId, '9-spade');
});

test('mano intera simulata tra 4 bot: 40 carte conteggiate', () => {
  const s = createInitialState();
  s.seats = [0, 1, 2, 3].map((i) => ({
    name: 'Bot ' + i, isBot: true, connected: true, socketId: null, hand: [], joinSeq: i, generation: 0,
  }));
  s.target = 21;
  s.handNumber = 1;
  dealHand(s);
  let guard = 0;
  while (s.phase === 'playing' && guard++ < 100) {
    const move = botChooseMove(s, s.turn);
    const r = applyPlay(s, s.turn, move.cardId, move.captureIds);
    assert.equal(r.ok, true, r.error);
    if (r.handEnded) finalizeHand(s);
  }
  assert.equal(guard, 40);
  assert.equal(s.piles[0].length + s.piles[1].length, 40);
  assert.equal(s.summary.teams[0].cards + s.summary.teams[1].cards, 40);
  assert.equal(s.scores[0], s.summary.teams[0].points);
  assert.equal(s.scores[1], s.summary.teams[1].points);
});
