'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  animationDecision, celebrationDecision, residualCards, playSpeed, pileVisual, pileAnchor,
  scopaMarkerLayout, pileHolderSeat, PILE_SOURCE_POINTS,
  PILE_SOURCE_WIDTH, PILE_HOLDER_SEATS, SCOPA_MARKER_WIDTH_RATIO,
} = require('../public/animation-logic.js');

const seats = (counts) => counts.map((handCount) => ({ handCount }));
const card = (id) => ({ id, name: id, captured: undefined });

function playing(overrides = {}) {
  return {
    phase: 'playing', handNumber: 1, lastPlay: null,
    seats: seats([10, 10, 10, 10]), table: [], summary: null,
    ...overrides,
  };
}

test('animazioni: primo stato e rientro senza animazioni retroattive', () => {
  const s = playing({ lastPlay: { seq: 7, captured: [] } });
  assert.equal(animationDecision(null, s).deal, false);
  assert.equal(animationDecision(null, s).play, false);
  const prev = playing();
  assert.equal(animationDecision(prev, s, { baselineReset: true }).play, false);
  assert.equal(animationDecision(prev, s, { hidden: true }).play, false);
});

test('animazioni: distribuzione solo a nuova mano con 40 carte', () => {
  const lobby = { phase: 'lobby', handNumber: 0, lastPlay: null, seats: seats([0, 0, 0, 0]) };
  assert.equal(animationDecision(lobby, playing()).deal, true);
  const handEnd = { phase: 'handEnd', handNumber: 1, lastPlay: { seq: 40, captured: [] }, seats: seats([0, 0, 0, 0]) };
  assert.equal(animationDecision(handEnd, playing({ handNumber: 2 })).deal, true);
  // Entrata a mano già in corso (stessa mano): nessuna distribuzione.
  assert.equal(animationDecision(playing(), playing()).deal, false);
  // Mano già iniziata (lastPlay presente): nessuna distribuzione.
  assert.equal(
    animationDecision(lobby, playing({ lastPlay: { seq: 1, captured: [] } })).deal,
    false,
  );
});

test('animazioni: giocata solo quando seq avanza nella stessa mano', () => {
  const prev = playing({ lastPlay: { seq: 3, captured: [] } });
  const next = playing({ lastPlay: { seq: 4, captured: [] } });
  const d = animationDecision(prev, next);
  assert.equal(d.play, true);
  assert.equal(d.missedPlays, 0);
  assert.equal(animationDecision(next, next).play, false);
  const jumped = animationDecision(prev, playing({ lastPlay: { seq: 6, captured: [] } }));
  assert.equal(jumped.play, true);
  assert.equal(jumped.missedPlays, 2);
  // Cambio mano: lastPlay azzerato, nessuna giocata fantasma.
  assert.equal(animationDecision(prev, playing({ handNumber: 2 })).play, false);
});

test('animazioni: residuo ricavato da tavolo precedente e ultima giocata', () => {
  const a = card('a'); const b = card('b'); const c = card('c'); const played = card('d');
  const prev = playing({ table: [a, b, c], lastPlay: { seq: 39, captured: [] } });
  const next = {
    phase: 'handEnd', handNumber: 1, seats: seats([0, 0, 0, 0]),
    lastPlay: { seq: 40, card: played, captured: [a] },
    summary: { residualCards: ['b', 'c'], residualTeam: 0 },
  };
  assert.equal(animationDecision(prev, next).residual, true);
  assert.deepEqual(residualCards(prev, next).map((x) => x.id), ['b', 'c']);

  // Ultima calata senza presa: anche la carta calata è residuo.
  const next2 = {
    ...next,
    lastPlay: { seq: 40, card: played, captured: [] },
    summary: { residualCards: ['a', 'b', 'c', 'd'], residualTeam: 1 },
  };
  assert.deepEqual(residualCards(prev, next2).map((x) => x.id), ['a', 'b', 'c', 'd']);

  // Conti incoerenti con il riepilogo: niente animazione residuo.
  const incoherent = { ...next, summary: { residualCards: ['b'], residualTeam: 0 } };
  assert.deepEqual(residualCards(prev, incoherent), []);
});

test('animazioni: coda giocate senza accumulo di ritardo', () => {
  assert.equal(playSpeed(0), 1);
  assert.equal(playSpeed(1), 0.55);
  assert.equal(playSpeed(2), 0);
  assert.equal(playSpeed(5), 0);
});

test('celebrazione fine partita: una sola volta, mai retroattiva al rientro', () => {
  const before = playing({ celebrationId: 0 });
  const end = {
    phase: 'matchEnd', handNumber: 3, winnerTeam: 0, celebrationId: 1,
    seats: seats([0, 0, 0, 0]), table: [], summary: { residualCards: [] },
  };
  // Transizione vera a partita finita: celebra (banner+coriandoli+pernacchia).
  assert.equal(celebrationDecision(before, end), true);
  // Stati successivi a partita già finita: non riparte a ogni render.
  assert.equal(celebrationDecision(end, end), false);
  assert.equal(celebrationDecision(end, { ...end }), false);
  // Primo stato / rientro automatico a partita già finita: niente suono.
  assert.equal(celebrationDecision(null, end), false);
  assert.equal(celebrationDecision(null, end, { firstState: true }), false);
  assert.equal(celebrationDecision(before, end, { baselineReset: true }), false);
  assert.equal(celebrationDecision(before, end, { hidden: true }), false);
  // Fine mano senza vincitore: nessuna celebrazione.
  assert.equal(celebrationDecision(before, { ...end, phase: 'handEnd', winnerTeam: null }), false);
  // Rivincita vinta: nuovo celebrationId, celebra di nuovo una volta.
  const end2 = { ...end, celebrationId: 2, winnerTeam: 1 };
  assert.equal(celebrationDecision(playing({ celebrationId: 1 }), end2), true);
  assert.equal(celebrationDecision(end2, end2), false);
});

test('pila prese: spessore proporzionale, nessun numero da scrivere', () => {
  assert.deepEqual(pileVisual(0), { count: 0, layers: 0, offsetX: 0, offsetY: 0, thickness: 0 });
  const small = pileVisual(2);
  const mid = pileVisual(14);
  const big = pileVisual(30);
  assert.ok(small.layers >= 1);
  assert.ok(mid.layers > small.layers && big.layers > mid.layers);
  assert.ok(mid.offsetY > small.offsetY && big.offsetY > mid.offsetY);
  assert.ok(big.thickness > mid.thickness && mid.thickness > small.thickness);
  // Crescita continua carta dopo carta e tetto a pila piena.
  assert.ok(pileVisual(15).thickness > pileVisual(14).thickness);
  assert.equal(pileVisual(99).count, 40);
  assert.ok(pileVisual(40).layers <= 14);
});

test('UI: niente applausi alla scopa, niente barra centrale né conteggio prese', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  // Banner SCOPA senza applausi (richiesta di Pasquale).
  assert.ok(!html.includes('applausi.mp3'));
  assert.ok(!html.includes("playSound('applausi')"));
  assert.ok(html.includes('showScopaBanner'));
  // Niente riepilogo al centro del tavolo.
  assert.ok(!html.includes('tableInfo'));
  assert.ok(!html.includes('Mazzetti:'));
  // Nessun numero scritto delle carte prese durante la mano:
  // niente "maz. N" nei riquadri e pileCounts mai mostrato come testo.
  assert.ok(!html.includes("' · maz. '"));
  for (const line of html.split('\n')) {
    if (line.includes('pileCounts')) {
      assert.ok(!line.includes('textContent'), 'pileCounts mostrato in UI: ' + line.trim());
    }
  }
  // Le pile fisiche e le carte-scopa semi-nascoste ci sono.
  assert.ok(html.includes('capturePile'));
  assert.ok(html.includes('scopaMarker'));
  assert.ok(html.includes('width: 112%'),
    'carte-scopa devono restare grandi e ben visibili');
  assert.ok(html.includes('scopaCards'));
  assert.ok(html.includes('pileHolderSeat'));
  // Celebrazione fine partita: pernacchia una volta, banner, coriandoli,
  // rivincita immediata accanto alla nuova partita in lobby.
  assert.ok(html.includes("pernacchia: new Audio('/pernacchia.mp3')"));
  assert.ok(html.includes("playSound('pernacchia')"));
  assert.ok(html.includes('celebrationOverlay'));
  assert.ok(html.includes('confettiPiece'));
  assert.ok(html.includes('Rivincita subito'));
  assert.ok(html.includes("emitAck('rematch', null)"));
  assert.ok(html.includes('Nuova partita (lobby)'));
  // Il file della pernacchia è nel progetto (e quindi nello ZIP).
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', 'pernacchia.mp3')));
});

test('pile: sempre sul tavolino Peroni e mai sulle birre, in ogni lato', () => {
  // Rettangoli nell'immagine sorgente 1600x894: piano bianco e birre.
  const table = { x1: 425, y1: 75, x2: 1175, y2: 825 };
  const beers = [
    { x1: 585, y1: 50, x2: 665, y2: 210 },   // alto-sinistra
    { x1: 1115, y1: 280, x2: 1215, y2: 375 }, // destra
    { x1: 410, y1: 540, x2: 510, y2: 615 },   // basso-sinistra
    { x1: 940, y1: 750, x2: 1020, y2: 850 },  // basso-destra
  ];
  const layerSign = {
    seatSelf: { x: 1, y: 1 }, seatTop: { x: 1, y: -1 },
    seatLeft: { x: 1, y: 1 }, seatRight: { x: -1, y: -1 },
  };
  const overlaps = (a, b) => a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
  // Dimensioni reali dell'area tavolo: desktop, telefono con/senza chat,
  // telefono piccolo con chat aperta.
  const viewports = [
    { w: 1356, h: 860, bottomRatio: 0.18 },
    { w: 697, h: 377, bottomRatio: 0.325 },
    { w: 915, h: 377, bottomRatio: 0.325 },
    { w: 522, h: 325, bottomRatio: 0.325 },
  ];
  // Mazzetto alla destra del giocatore designato di ciascuna coppia:
  // coppia posti 1+3 -> posto 3 (Bot 3), coppia posti 2+4 -> posto 2
  // (Bot 2); il designato appartiene sempre alla sua coppia e a schermo
  // la pila lo segue in ogni punto di vista.
  assert.deepEqual(PILE_HOLDER_SEATS, [2, 1]);
  assert.equal(pileHolderSeat(0), 2);
  assert.equal(pileHolderSeat(1), 1);
  for (let team = 0; team < 2; team++) {
    assert.equal(pileHolderSeat(team) % 2, team);
  }
  const posOf = (seat, base) =>
    ['seatSelf', 'seatRight', 'seatTop', 'seatLeft'][((seat - base) % 4 + 4) % 4];
  // Punto di vista di Pasquale (posto 1): mazzetto suo+Bot 3 in alto
  // (alla destra di Bot 3), mazzetto Bot 2+Bot 4 a destra (Bot 2).
  assert.equal(posOf(pileHolderSeat(0), 0), 'seatTop');
  assert.equal(posOf(pileHolderSeat(1), 0), 'seatRight');
  for (let base = 0; base < 4; base++) {
    assert.notEqual(posOf(pileHolderSeat(0), base), posOf(pileHolderSeat(1), base),
      'le due pile non devono mai sovrapporsi');
  }
  // Carte-scopa rivolte verso il giocatore opposto rispetto al
  // designato: in alto sporgono in basso (verso Pasquale), a destra
  // sporgono a sinistra (verso Bot 4), e così via.
  const topMarker = scopaMarkerLayout('seatTop', 0, 1);
  assert.ok(topMarker.y > 0 && topMarker.rot === 180,
    'scope di Bot 3 rivolte in basso verso Pasquale');
  const rightMarker = scopaMarkerLayout('seatRight', 0, 1);
  assert.ok(rightMarker.x < 0, 'scope di Bot 2 rivolte a sinistra verso Bot 4');
  const leftMarker = scopaMarkerLayout('seatLeft', 0, 1);
  assert.ok(leftMarker.x > 0, 'scope a sinistra rivolte a destra');
  const selfMarker = scopaMarkerLayout('seatSelf', 0, 1);
  assert.ok(selfMarker.y < 0 && selfMarker.rot === 0,
    'scope in basso rivolte in alto verso l\'opposto');
  // Ventaglio ben visibile (richiesta Pasquale): carte-scopa grandi,
  // sporgenti parecchio da sotto il mazzetto e, con 3 scope, ben
  // separate e ruotate una rispetto all'altra.
  assert.ok(SCOPA_MARKER_WIDTH_RATIO >= 1.1,
    'carte-scopa troppo piccole rispetto alla pila');
  assert.ok(topMarker.y >= 68, 'scope di Bot 3 sporgono poco verso Pasquale');
  assert.ok(rightMarker.x <= -50, 'scope di Bot 2 sporgono poco verso Bot 4');
  assert.ok(leftMarker.x >= 48, 'scope a sinistra sporgono poco');
  assert.ok(selfMarker.y <= -62, 'scope in basso sporgono poco');
  for (const pos of ['seatSelf', 'seatTop', 'seatLeft', 'seatRight']) {
    const fan = [0, 1, 2].map((i) => scopaMarkerLayout(pos, i, 3));
    for (let i = 1; i < 3; i++) {
      const dist = Math.hypot(fan[i].x - fan[i - 1].x, fan[i].y - fan[i - 1].y);
      assert.ok(dist >= 24,
        `${pos}: ventaglio 3 scope troppo chiuso (${dist.toFixed(1)})`);
      assert.ok(Math.abs(fan[i].rot - fan[i - 1].rot) >= 15,
        `${pos}: rotazione ventaglio troppo piccola`);
    }
  }
  // Bot 3 (seatTop): pila alla sua destra, angolo alto-sinistra vicino
  // al margine sinistro, a sinistra della birra in alto senza coprirla.
  const top = PILE_SOURCE_POINTS.seatTop;
  assert.ok(top.x <= table.x1 + 20, 'pila Bot 3 non vicino al margine sinistro');
  assert.ok(top.x + PILE_SOURCE_WIDTH < beers[0].x1,
    'pila Bot 3 deve stare a sinistra della birra in alto, senza coprirla');
  // Bot 2 (seatRight): pila alla sua destra, cioè in alto vicino al
  // margine destro del tavolino, sopra la birra di destra senza coprirla.
  const right = PILE_SOURCE_POINTS.seatRight;
  assert.ok(right.x + PILE_SOURCE_WIDTH >= table.x2 - 20,
    'pila Bot 2 non abbastanza vicino al margine destro');
  assert.ok(right.x + PILE_SOURCE_WIDTH <= table.x2,
    'pila Bot 2 fuori dal margine destro');
  assert.ok(right.y + PILE_SOURCE_WIDTH * 727 / 440 <= beers[1].y1,
    'pila Bot 2 deve stare sopra la birra di destra, senza coprirla');
  for (const vp of viewports) {
    const scale = Math.max(vp.w / 1600, vp.h / 894);
    const ox = (vp.w - 1600 * scale) / 2;
    const oy = (vp.h - 894 * scale) / 2;
    const toScreen = (r) => ({
      x1: ox + r.x1 * scale, y1: oy + r.y1 * scale,
      x2: ox + r.x2 * scale, y2: oy + r.y2 * scale,
    });
    const tableScreen = toScreen(table);
    const beersScreen = beers.map(toScreen);
    for (const pos of ['seatSelf', 'seatTop', 'seatLeft', 'seatRight']) {
      const anchor = pileAnchor(pos, vp.w, vp.h);
      const pileW = anchor.width;
      const pileH = pileW * 727 / 440;
      const pileScale = pileW / 54;
      const top = anchor.top !== null
        ? anchor.top
        : vp.h - vp.bottomRatio * vp.h - pileH;
      const pile = {
        x1: anchor.left, y1: top,
        x2: anchor.left + pileW, y2: top + pileH,
      };
      const sign = layerSign[pos];
      // Strato più sfalsato della pila (lo strato superiore è il box pila);
      // offset scalati con la larghezza pila, come nel client.
      const layers = {
        x1: pile.x1 + sign.x * 10 * pileScale,
        y1: pile.y1 + sign.y * 24 * pileScale,
        x2: pile.x2 + sign.x * 10 * pileScale,
        y2: pile.y2 + sign.y * 24 * pileScale,
      };
      // Carte-scopa grandi (112% della pila) e ben sporgenti: con più
      // scope si aprono a ventaglio e ognuna deve restare sul tavolino,
      // lontana dalle birre e separata dalle altre (distinguibile),
      // anche con 5 scope.
      const rects = [['pila', pile], ['strati', layers]];
      for (const count of [1, 3, 5]) {
        const centers = [];
        for (let i = 0; i < count; i++) {
          const layout = scopaMarkerLayout(pos, i, count);
          const mcx = pile.x1 + pileW / 2 + layout.x * pileScale;
          const mcy = pile.y1 + pileH / 2 + layout.y * pileScale;
          centers.push([mcx, mcy]);
          const rad = layout.rot * Math.PI / 180;
          const hw = (pileW * SCOPA_MARKER_WIDTH_RATIO / 2)
              * Math.abs(Math.cos(rad))
            + (pileH * SCOPA_MARKER_WIDTH_RATIO / 2)
              * Math.abs(Math.sin(rad));
          const hh = (pileW * SCOPA_MARKER_WIDTH_RATIO / 2)
              * Math.abs(Math.sin(rad))
            + (pileH * SCOPA_MARKER_WIDTH_RATIO / 2)
              * Math.abs(Math.cos(rad));
          rects.push([`carta-scopa ${i + 1}/${count}`, {
            x1: mcx - hw, y1: mcy - hh, x2: mcx + hw, y2: mcy + hh,
          }]);
        }
        for (let i = 1; i < centers.length; i++) {
          const dist = Math.hypot(
            centers[i][0] - centers[i - 1][0],
            centers[i][1] - centers[i - 1][1]);
          const minDist = (count === 3 ? 24 : 12) * pileScale;
          assert.ok(dist >= minDist,
            `${pos}: carte-scopa troppo sovrapposte a ${vp.w}x${vp.h}`);
        }
      }
      for (const [name, rect] of rects) {
        const label = `${pos}/${name} a ${vp.w}x${vp.h}`;
        assert.ok(rect.x1 >= tableScreen.x1 - 1, label + ' fuori dal tavolino a sinistra');
        assert.ok(rect.x2 <= tableScreen.x2 + 1, label + ' fuori dal tavolino a destra');
        assert.ok(rect.y1 >= tableScreen.y1 - 1, label + ' fuori dal tavolino in alto');
        assert.ok(rect.y2 <= tableScreen.y2 + 1, label + ' fuori dal tavolino in basso');
        for (const beer of beersScreen) {
          assert.ok(!overlaps(rect, beer), label + ' copre una birra');
        }
      }
    }
  }
});
