'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { io: ioClient } = require('socket.io-client');
const { createGameServer, captureOptions } = require('../server.js');

async function startServer(botDelayMs = 5) {
  const game = createGameServer({ botDelayMs });
  await new Promise((resolve) => game.httpServer.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${game.httpServer.address().port}`;
  return { ...game, url };
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(url, { transports: ['websocket'], reconnection: false });
    socket.on('state', (s) => { socket._latestState = s; });
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
}

function emitAck(socket, event, payload) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

function waitForState(socket, predicate, timeoutMs = 15000) {
  if (socket._latestState && predicate(socket._latestState)) {
    return Promise.resolve(socket._latestState);
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('state', onState);
      reject(new Error('Timeout in attesa dello stato'));
    }, timeoutMs);
    function onState(s) {
      if (predicate(s)) {
        clearTimeout(timer);
        socket.off('state', onState);
        resolve(s);
      }
    }
    socket.on('state', onState);
  });
}

// Nuovo umano: entra in attesa e SCEGLIE il posto (mai seduto in automatico).
async function joinAndChoose(socket, name, seat) {
  const join = await emitAck(socket, 'join', { name });
  assert.equal(join.ok, true);
  assert.equal(join.waiting, true);
  assert.equal(join.choosingSeat, true);
  assert.equal(join.seat, undefined);
  const choose = await emitAck(socket, 'chooseSeat', { seat });
  assert.equal(choose.ok, true, choose.error);
  assert.equal(choose.seat, seat);
  return choose;
}

async function closeAll(clients, server) {
  for (const c of clients) c.disconnect();
  await server.close();
}

test('integrazione: umano + 3 Bot, target 21, mano intera', async () => {
  const server = await startServer(5);
  const clients = [];
  try {
    const human = await connect(server.url);
    clients.push(human);
    let latest = null;
    let lastActedKey = null;
    human.on('state', (s) => {
      latest = s;
      if (s.phase === 'playing' && s.turn === s.yourSeat && s.yourHand.length) {
        const key = s.handNumber + ':' + (s.lastPlay ? s.lastPlay.seq : 0) + ':' + s.yourHand.length;
        if (key === lastActedKey) return;
        lastActedKey = key;
        // Gioca la prima carta che può prendere, altrimenti la prima in mano.
        let chosen = null;
        for (const card of s.yourHand) {
          const opts = captureOptions(card, s.table);
          if (opts.length) { chosen = { cardId: card.id, captureIds: opts[0].map((c) => c.id) }; break; }
        }
        if (!chosen) chosen = { cardId: s.yourHand[0].id, captureIds: [] };
        human.emit('playCard', chosen, (res) => {
          assert.equal(res.ok, true, res.error);
        });
      }
    });

    // Entra e sceglie lui il posto 1 (nessuna assegnazione automatica).
    await joinAndChoose(human, 'Pasquale', 0);

    // Scelta target 21 in lobby
    assert.equal((await emitAck(human, 'setTarget', { target: 21 })).ok, true);
    assert.equal((await emitAck(human, 'setTarget', { target: 15 })).ok, false);
    for (let i = 0; i < 3; i++) assert.equal((await emitAck(human, 'addBot', null)).ok, true);
    assert.equal((await emitAck(human, 'startMatch', null)).ok, true);

    // Target bloccato durante la partita
    const locked = await emitAck(human, 'setTarget', { target: 11 });
    assert.equal(locked.ok, false);

    const end = await waitForState(human, (s) => s.phase === 'handEnd' || s.phase === 'matchEnd');
    assert.equal(end.target, 21);
    assert.equal(end.pileCounts[0] + end.pileCounts[1], 40);
    assert.equal(end.summary.teams[0].cards + end.summary.teams[1].cards, 40);
    assert.equal(end.scores[0], end.summary.teams[0].points);
    assert.equal(end.scores[1], end.summary.teams[1].points);
    assert.equal(end.table.length, 0);
    assert.ok(end.seats.every((s) => s.handCount === 0));
    // Nessuna carta altrui esposta: solo la propria mano (vuota a fine mano)
    assert.equal(end.yourHand.length, 0);
    assert.ok(latest);
  } finally {
    await closeAll(clients, server);
  }
});

test('integrazione: scelta posto Bot a partita iniziata (invito), posto umano non prendibile, sostituzione', async () => {
  const server = await startServer(250);
  const clients = [];
  try {
    const a = await connect(server.url); clients.push(a);
    await joinAndChoose(a, 'Anna', 0);
    for (let i = 0; i < 3; i++) await emitAck(a, 'addBot', null);
    await emitAck(a, 'startMatch', null);
    const started = await waitForState(a, (s) => s.phase === 'playing');
    assert.equal(started.seats.filter((s) => s.isBot).length, 3);

    // Bruno arriva a partita in corso: attesa con posti Bot disponibili
    const b = await connect(server.url); clients.push(b);
    const joinB = await emitAck(b, 'join', { name: 'Bruno' });
    assert.equal(joinB.waiting, true);
    const waitingB = await waitForState(b, (s) => s.waiting && s.waiting.botSeats.length === 3);
    assert.equal(waitingB.waiting.choosingSeat, true);
    assert.deepEqual(waitingB.waiting.selectableSeats, [1, 2, 3]);
    assert.equal(waitingB.waiting.tableFull, false);
    assert.equal(waitingB.yourSeat, null);
    assert.equal(waitingB.yourHand.length, 0); // non vede carte altrui

    // Il posto di Anna (umana) non si può prendere.
    const steal = await emitAck(b, 'chooseSeat', { seat: 0 });
    assert.equal(steal.ok, false);
    assert.match(steal.error, /Anna/);

    // Sceglie il posto del Bot compagno di Anna (posto 3, indice 2):
    // eredita mano e coppia di quel posto.
    const take = await emitAck(b, 'chooseSeat', { seat: 2 });
    assert.equal(take.ok, true);
    const seatedB = await waitForState(b, (s) => s.yourSeat === 2);
    assert.equal(seatedB.seats[2].name, 'Bruno');
    assert.equal(seatedB.seats[2].isBot, false);
    const totalCards = seatedB.seats.reduce((n, s) => n + s.handCount, 0)
      + seatedB.table.length + seatedB.pileCounts[0] + seatedB.pileCounts[1];
    assert.equal(totalCards, 40);

    // Bruno si disconnette: posto conservato, Anna lo sostituisce con un Bot
    b.disconnect();
    const disc = await waitForState(a, (s) => s.seats[2] && !s.seats[2].connected && !s.seats[2].isBot);
    assert.ok(disc.seats[2].handCount >= 0);
    const replaced = await emitAck(a, 'replaceDisconnected', { seat: 2 });
    assert.equal(replaced.ok, true);
    const afterReplace = await waitForState(a, (s) => s.seats[2] && s.seats[2].isBot);
    assert.equal(afterReplace.seats[2].name, 'Bot 3');
  } finally {
    await closeAll(clients, server);
  }
});

test('integrazione: scelta posto in lobby e avvio solo con 4 posti pieni', async () => {
  const server = await startServer(5);
  const clients = [];
  try {
    const a = await connect(server.url); clients.push(a);
    const b = await connect(server.url); clients.push(b);
    await joinAndChoose(a, 'Anna', 0);
    await joinAndChoose(b, 'Bruno', 1); // sceglie il posto 2, avversario di Anna
    // Bruno si sposta al posto 2 per fare coppia con Anna
    assert.equal((await emitAck(b, 'changeSeat', { seat: 2 })).ok, true);
    const s = await waitForState(b, (x) => x.yourSeat === 2);
    assert.equal(s.seats[2].name, 'Bruno');
    assert.equal(s.seats[1], null);
    // Avvio rifiutato con posti vuoti; non-host non può avviare né scegliere punti
    assert.equal((await emitAck(a, 'startMatch', null)).ok, false);
    assert.equal((await emitAck(b, 'setTarget', { target: 21 })).ok, false);
    assert.equal((await emitAck(b, 'addBot', null)).ok, false);
    // Target 11 di default confermabile
    assert.equal((await emitAck(a, 'setTarget', { target: 11 })).ok, true);
  } finally {
    await closeAll(clients, server);
  }
});

test('integrazione: rientro automatico in partita (stesso nome, posto e carte)', async () => {
  const server = await startServer(60000); // Bot fermi: la mano non deve cambiare
  const clients = [];
  try {
    const a = await connect(server.url); clients.push(a);
    await joinAndChoose(a, 'Pasquale', 0);
    await emitAck(a, 'setTarget', { target: 21 });
    for (let i = 0; i < 3; i++) await emitAck(a, 'addBot', null);
    await emitAck(a, 'startMatch', null);
    const started = await waitForState(a, (s) => s.phase === 'playing' && s.yourHand.length === 10);
    const seatBefore = started.yourSeat;
    const handBefore = started.yourHand.map((c) => c.id).sort();
    const scoresBefore = started.scores.slice();
    const turnBefore = started.turn;

    // Telefono in background / pagina chiusa: disconnessione totale.
    a.disconnect();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(server.state.seats[seatBefore].connected, false);
    assert.equal(server.state.seats[seatBefore].hand.length, 10); // posto e carte conservati

    // Ritorno con lo stesso nome (nuovo socket): rientro automatico.
    const back = await connect(server.url); clients.push(back);
    const rejoin = await emitAck(back, 'join', { name: 'Pasquale' });
    assert.equal(rejoin.ok, true);
    assert.equal(rejoin.seat, seatBefore);
    const restored = await waitForState(back, (s) => s.yourSeat === seatBefore && s.phase === 'playing');
    assert.equal(restored.waiting, null); // rientro: nessuna nuova scelta del posto
    assert.deepEqual(restored.yourHand.map((c) => c.id).sort(), handBefore);
    assert.deepEqual(restored.scores, scoresBefore);
    assert.equal(restored.turn, turnBefore);
    assert.equal(restored.target, 21);
    assert.equal(restored.seats[seatBefore].connected, true);
    // Carte WebP leggere con fallback JPG
    assert.match(restored.yourHand[0].img, /^\/carte-webp\/.+\.webp$/);
    assert.match(restored.yourHand[0].imgFallback, /^\/carte\/.+\.jpg$/);
  } finally {
    await closeAll(clients, server);
  }
});

test('integrazione: rientro in lobby e tavolo tenuto vivo, poi azzerato', async () => {
  const game = createGameServer({ botDelayMs: 5, keepAliveMs: 400 });
  await new Promise((resolve) => game.httpServer.listen(0, '127.0.0.1', resolve));
  const server = { ...game, url: `http://127.0.0.1:${game.httpServer.address().port}` };
  const clients = [];
  try {
    const a = await connect(server.url); clients.push(a);
    await joinAndChoose(a, 'Anna', 0);
    await emitAck(a, 'setTarget', { target: 21 });
    await emitAck(a, 'addBot', null);
    // Anna va in background in lobby: il posto resta occupato.
    a.disconnect();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(server.state.seats[0].name, 'Anna');
    assert.equal(server.state.seats[0].connected, false);
    assert.equal(server.state.seats[1].isBot, true);

    // Rientra prima dello scadere del keep-alive: ritrova lobby e Bot.
    const back = await connect(server.url); clients.push(back);
    const rejoin = await emitAck(back, 'join', { name: 'Anna' });
    assert.equal(rejoin.seat, 0);
    const lobby = await waitForState(back, (s) => s.phase === 'lobby' && s.yourSeat === 0);
    assert.equal(lobby.waiting, null); // rientro in lobby senza riscegliere il posto
    assert.equal(lobby.target, 21);
    assert.equal(lobby.seats[1].isBot, true);

    // Tutti in background oltre il keep-alive: il tavolo si azzera.
    back.disconnect();
    await new Promise((r) => setTimeout(r, 700));
    assert.equal(server.state.seats[0], null);
    assert.equal(server.state.phase, 'lobby');
    const c = await connect(server.url); clients.push(c);
    // Tavolo azzerato: Bruno è un nuovo umano e sceglie il posto 3.
    await joinAndChoose(c, 'Bruno', 2);
    const fresh = await waitForState(c, (s) => s.yourSeat === 2);
    assert.equal(fresh.seats[0], null);
    assert.equal(fresh.seats[1], null);
    assert.equal(fresh.target, 11);
  } finally {
    await closeAll(clients, server);
  }
});

test('integrazione: scelta posto libero e posto Bot in lobby, scambio col Bot', async () => {
  const server = await startServer(5);
  const clients = [];
  try {
    const a = await connect(server.url); clients.push(a);
    // Anna sceglie il posto 3 (indice 2): il compagno sarà chi si siede al posto 1.
    await joinAndChoose(a, 'Anna', 2);
    await emitAck(a, 'addBot', null); // Bot al posto 1
    await emitAck(a, 'addBot', null); // Bot al posto 2
    // Bruno entra da invito e sceglie il posto del Bot compagno di Anna.
    const b = await connect(server.url); clients.push(b);
    const joinB = await emitAck(b, 'join', { name: 'Bruno' });
    assert.equal(joinB.choosingSeat, true);
    const waitingB = await waitForState(b, (s) => s.waiting && s.waiting.selectableSeats.length === 3);
    assert.deepEqual(waitingB.waiting.selectableSeats, [0, 1, 3]); // non il posto di Anna
    assert.equal((await emitAck(b, 'chooseSeat', { seat: 0 })).ok, true);
    const seated = await waitForState(b, (s) => s.yourSeat === 0 && s.seats[2].name === 'Anna');
    assert.equal(seated.seats[0].isBot, false);
    // In lobby Bruno può anche scambiarsi col Bot al posto 2.
    assert.equal((await emitAck(b, 'changeSeat', { seat: 1 })).ok, true);
    const swapped = await waitForState(b, (s) => s.yourSeat === 1);
    assert.equal(swapped.seats[0].isBot, true);
    assert.equal(swapped.seats[0].name, 'Bot 1');
    // Ma non può prendere il posto di Anna.
    assert.equal((await emitAck(b, 'changeSeat', { seat: 2 })).ok, false);
  } finally {
    await closeAll(clients, server);
  }
});

test('integrazione: tavolo pieno di umani, nessun posto assegnato', async () => {
  const server = await startServer(5);
  const clients = [];
  try {
    const names = ['Anna', 'Bruno', 'Carla', 'Dario'];
    for (let i = 0; i < 4; i++) {
      const c = await connect(server.url); clients.push(c);
      await joinAndChoose(c, names[i], i);
    }
    const e = await connect(server.url); clients.push(e);
    const joinE = await emitAck(e, 'join', { name: 'Elisa' });
    assert.equal(joinE.ok, true);
    assert.equal(joinE.waiting, true);
    const waitingE = await waitForState(e, (s) => s.waiting && s.waiting.tableFull);
    assert.deepEqual(waitingE.waiting.selectableSeats, []);
    assert.equal(waitingE.yourSeat, null);
    // Nessun posto umano è prendibile.
    for (let seat = 0; seat < 4; seat++) {
      assert.equal((await emitAck(e, 'chooseSeat', { seat })).ok, false);
    }
    const still = await waitForState(e, (s) => s.waiting && s.yourSeat === null);
    assert.ok(still.seats.every((s) => s && !s.isBot));
  } finally {
    await closeAll(clients, server);
  }
});

test('integrazione: fine partita, rientro senza celebrazione retroattiva, rivincita e lobby', async () => {
  const server = await startServer(5);
  const clients = [];
  // Umano automatico: gioca appena tocca a lui, per tutta la partita.
  function attachAutoPlay(socket) {
    let lastActedKey = null;
    socket.on('state', (s) => {
      if (s.phase === 'playing' && s.turn === s.yourSeat && s.yourHand.length) {
        const key = s.handNumber + ':' + (s.lastPlay ? s.lastPlay.seq : 0)
          + ':' + s.yourHand.length + ':' + s.scores.join('-');
        if (key === lastActedKey) return;
        lastActedKey = key;
        let chosen = null;
        for (const card of s.yourHand) {
          const opts = captureOptions(card, s.table);
          if (opts.length) { chosen = { cardId: card.id, captureIds: opts[0].map((c) => c.id) }; break; }
        }
        if (!chosen) chosen = { cardId: s.yourHand[0].id, captureIds: [] };
        socket.emit('playCard', chosen, () => {});
      }
    });
  }
  try {
    const human = await connect(server.url); clients.push(human);
    attachAutoPlay(human);
    await joinAndChoose(human, 'Pasquale', 0);
    await emitAck(human, 'setTarget', { target: 21 });
    for (let i = 0; i < 3; i++) await emitAck(human, 'addBot', null);
    // Rivincita rifiutata prima della fine partita.
    assert.equal((await emitAck(human, 'rematch', null)).ok, false);
    assert.equal((await emitAck(human, 'startMatch', null)).ok, true);
    await waitForState(human, (s) => s.phase === 'playing' && s.yourHand.length === 10);
    const seatsBefore = server.state.seats.map((s) => s.name);
    const dealerBefore = server.state.dealer;
    // Punteggio già oltre target: a fine mano la partita è vinta dalla
    // coppia di Pasquale qualunque siano i punti della mano.
    server.state.scores = [30, 0];
    const end = await waitForState(human, (s) => s.phase === 'matchEnd');
    assert.equal(end.winnerTeam, 0);
    assert.equal(end.target, 21);
    assert.equal(end.celebrationId, 1);
    assert.ok(end.scores[0] >= 30 && end.scores[0] > end.scores[1]);

    // Rientro a partita già finita: stesso posto, stesso celebrationId
    // (il client non fa ripartire banner/pernacchia: vedi animation.test).
    human.disconnect();
    await new Promise((r) => setTimeout(r, 60));
    const back = await connect(server.url); clients.push(back);
    attachAutoPlay(back);
    const rejoin = await emitAck(back, 'join', { name: 'Pasquale' });
    assert.equal(rejoin.ok, true);
    assert.equal(rejoin.seat, 0);
    const restored = await waitForState(back, (s) => s.phase === 'matchEnd' && s.yourSeat === 0);
    assert.equal(restored.waiting, null);
    assert.equal(restored.celebrationId, 1);
    assert.equal(restored.winnerTeam, 0);

    // Rivincita subito: stessi posti/Bot e target, punteggi azzerati,
    // mano distribuita senza passare dalla lobby, mazziere ruotato.
    assert.equal((await emitAck(back, 'rematch', null)).ok, true);
    const rematch = await waitForState(back,
      (s) => s.phase === 'playing' && s.handNumber === 1 && s.yourHand.length === 10);
    assert.equal(rematch.target, 21);
    assert.deepEqual(rematch.scores, [0, 0]);
    assert.deepEqual(rematch.seats.map((s) => s.name), seatsBefore);
    assert.equal(rematch.dealer, (dealerBefore + 1) % 4);
    assert.equal(rematch.summary, null);
    assert.equal(rematch.winnerTeam, null);

    // Seconda partita vinta (dagli avversari): nuovo celebrationId.
    server.state.scores = [0, 30];
    const end2 = await waitForState(back, (s) => s.phase === 'matchEnd');
    assert.equal(end2.winnerTeam, 1);
    assert.equal(end2.celebrationId, 2);

    // Nuova partita in lobby invariata: punteggi azzerati, posti conservati.
    assert.equal((await emitAck(back, 'newMatch', null)).ok, true);
    const lobby = await waitForState(back, (s) => s.phase === 'lobby');
    assert.deepEqual(lobby.scores, [0, 0]);
    assert.equal(lobby.handNumber, 0);
    assert.deepEqual(lobby.seats.map((s) => s.name), seatsBefore);
    assert.equal(lobby.summary, null);
    assert.equal(lobby.winnerTeam, null);
  } finally {
    await closeAll(clients, server);
  }
});
