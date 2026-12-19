// captureEngine.js — transforma frames do jogo em resultados.
// Não mexe em DOM nem em rede: recebe o frame, devolve eventos. Quem envia pro
// backend é o CapturePanel. Isso deixa o motor testável no Node.

import {
  detectLattice, extendRight, readGridAt, totalsBoxes, totalsPresent, countDice, prepareForOcr,
} from "./gridReader";

const OVERLAP = 24;           // quantas bolinhas finais comparamos pra achar o que é novo
const MAX_NEW = 3;            // mais que isso = perdemos frames; recarrega o histórico
const TOTALS_GONE_MS = 600;   // some por esse tempo = fim da rodada
const MIN_READS = 2;          // leituras iguais seguidas pra confiar no total
const CELL_WAIT_MS = 3500;    // bolinha nova sem total: espera isso e usa o número da bolinha
const VOID_GRID_MS = 6000;    // apostas reabriram e a grade não ganhou a bolinha = rodada anulada
const VOID_GRID_READS = 5;
const HOLD_SAMPLES = 3;       // rodadas pra aprender quanto o resultado costuma ficar na tela
const CONFIDENT_MARGIN = 1; // folga mínima pra confiar no número da bolinha
const MIN_CELLS = 3;
const MAX_HISTORY = 150;      // limite do servidor
const MIN_DETECT_CELLS = 12;
const RESYNC_FRAMES = 7;      // leituras iguais seguidas pra aceitar que a grade mudou mesmo
const COVERED_FRAMES = 8;     // frames sem grade até avisar

function impliedWinner(p, b) {
  if (p > b) return "Player";
  if (b > p) return "Banker";
  return "Tie";
}

// Células devem ser contíguas na ordem coluna a coluna (sem buracos);
// buraco = frame no meio de animação ou grade parcialmente coberta.
function isContiguous(seq, rows) {
  for (let i = 1; i < seq.length; i++) {
    if (seq[i].c * rows + seq[i].r !== seq[i - 1].c * rows + seq[i - 1].r + 1) return false;
  }
  return true;
}

function findNew(prevWinners, curWinners) {
  const M = Math.min(OVERLAP, prevWinners.length);
  if (M < 6) return null;
  const tail = prevWinners.slice(prevWinners.length - M);
  for (let o = curWinners.length - M; o >= 0; o--) {
    let ok = true;
    for (let i = 0; i < M; i++) {
      if (curWinners[o + i] !== tail[i]) { ok = false; break; }
    }
    if (ok) return curWinners.slice(o + M);
  }
  return null;
}

// Assinatura dos pixels brancos da caixa: se não mudou, não precisa de OCR de novo.
function boxSignature(img, box) {
  let h = 0;
  for (let y = box.y; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) {
      const i = (y * img.width + x) * 4;
      const on = Math.min(img.data[i], img.data[i + 1], img.data[i + 2]) > 150 ? 1 : 0;
      h = (h * 31 + on) | 0;
    }
  }
  return h;
}

function fitsFrame(img, boxes) {
  return [boxes.player, boxes.banker].every(
    (b) => b.x >= 0 && b.y >= 0 && b.x + b.w <= img.width && b.y + b.h <= img.height,
  );
}

const confident = (cell) => (cell && cell.number != null && cell.margin >= CONFIDENT_MARGIN ? cell.number : 0);

// Quem faz o quê:
//  - a GRADE carrega o histórico e depois só confere (confirma, corrige ou anula);
//  - o CENTRO (campos azul e vermelho) dá o resultado, assim que os 4 dados caíram.
export function createEngine({ templates, readNumber } = {}) {
  let lat = null;
  let anchor = null;          // última posição boa da grade em que o centro cabe na tela
  let base = null;            // vencedores que a grade já mostrou
  let open = [];              // resultados do centro que a grade ainda não mostrou
  let lastKey = null;         // última leitura da grade e quantas vezes seguidas se repetiu
  let sameCount = 0;
  let missing = 0;            // leituras seguidas da grade sem a bolinha de open[0]
  let hidden = 0;             // frames seguidos sem grade confiável
  let announced = false;
  let episode = null;         // totais na tela agora (do 1º dado até sumirem)
  let goneSince = null;
  let pendingCell = null;     // bolinha nova que o centro ainda não leu
  let holds = [];             // quanto tempo cada resultado ficou na tela
  let sent = 0;               // tamanho do histórico no servidor
  let sentBefore = 0;

  let events = [];

  function readOk(img) {
    if (lat) {
      // A grade só conhece as colunas de quando foi achada; o resultado que abre
      // uma coluna nova à direita nunca seria lido sem isto.
      lat = extendRight(img, lat);
      const g = readGridAt(img, lat);
      if (g.sequence.length >= MIN_CELLS && isContiguous(g.sequence, lat.rows)) return g;
      lat = null;
    } else if (hidden > COVERED_FRAMES && hidden % 5 !== 0) {
      return null; // grade coberta: procurar em todo frame só gasta processador
    }
    lat = detectLattice(img);
    if (!lat) return null;
    const g = readGridAt(img, lat);
    // detectLattice exige 12+ bolinhas: se a leitura acha menos que isso, o que foi
    // detectado era enfeite da tela, não a grade.
    if (g.sequence.length < MIN_DETECT_CELLS || !isContiguous(g.sequence, lat.rows)) { lat = null; return null; }
    return g;
  }

  function emit(winner, totals, number) {
    sentBefore = sent;
    sent = Math.min(MAX_HISTORY, sent + 1);
    if (totals) {
      events.push({ type: "result", winner, player: totals.player, banker: totals.banker, doubtful: false });
    } else {
      const n = number || 0; // só sabemos o número do lado vencedor (o da bolinha)
      events.push({
        type: "result", winner, player: winner === "Banker" ? 0 : n, banker: winner === "Player" ? 0 : n,
        doubtful: !n, reason: "total não lido",
      });
    }
  }

  function flushCell() {
    if (pendingCell) emit(pendingCell.winner, null, pendingCell.number);
    pendingCell = null;
  }

  function loadHistory(img, winners) {
    const { sequence } = readGridAt(img, lat, templates);
    events.push({ type: "history", resultados: buildHistory(sequence, templates) });
    sent = Math.min(MAX_HISTORY, sequence.length);
    base = winners;
    open = [];
    missing = 0;
    pendingCell = null;
    if (episode) episode.blocked = true; // pode já estar no histórico: não conta de novo
  }

  // Desfaz o último resultado do centro. Se ele era válido e a bolinha aparecer
  // depois, entra de novo pela grade.
  function voidLast(reason) {
    const last = open.pop();
    sent = sentBefore;
    events.push({ type: "undo", winner: last.winner, player: last.player, banker: last.banker, reason });
    missing = 0;
    if (episode && episode.shown === last) { episode.shown = null; episode.blocked = true; }
  }

  // Resultado fechado no centro.
  function commit(totals) {
    const winner = impliedWinner(totals.player, totals.banker);
    const r = { winner, player: totals.player, banker: totals.banker, goneAt: null };
    if (pendingCell && pendingCell.winner !== winner) flushCell(); // era de uma rodada anterior
    emit(winner, totals);
    if (pendingCell) pendingCell = null; // a grade já mostrou essa
    else open.push(r);
    return r;
  }

  // Confere a grade. Devolve true se ela está visível e bate com o que já foi lido.
  function stepGrid(img, now) {
    const g = readOk(img);
    if (!g) return false;
    const winners = g.sequence.map((s) => s.winner);
    const key = winners.join();
    sameCount = key === lastKey ? sameCount + 1 : 1;
    lastKey = key;

    if (!base) { loadHistory(img, winners); return true; }

    const fresh = findNew(base, winners);
    if (fresh === null || fresh.length > open.length + MAX_NEW) {
      // Não bate com o já lido. Pode ser só um frame ruim (a grade troca de lugar e
      // tamanho na rodada), então só acredita se a leitura se repetir; aí recarrega
      // o histórico inteiro em vez de perder resultados calado.
      const big = winners.length >= Math.min(40, base.length / 2);
      // Só o começo do que já temos = algo (o mouse, um aviso) tapando o fim da grade.
      const cut = winners.length < base.length && winners.every((w, i) => w === base[i]);
      if (!big || cut) { lat = null; return false; }
      if (sameCount >= RESYNC_FRAMES) { loadHistory(img, winners); return true; }
      return false;
    }
    if (fresh.length === 0) {
      missing = open.length ? missing + 1 : 0;
      // A mesa tira as colunas antigas quando a grade enche: o histórico acompanha.
      if (!open.length && !pendingCell && sameCount >= RESYNC_FRAMES && sent !== Math.min(MAX_HISTORY, winners.length)) {
        const { sequence } = readGridAt(img, lat, templates);
        events.push({ type: "mirror", resultados: buildHistory(sequence, templates) });
        sent = Math.min(MAX_HISTORY, sequence.length);
        base = winners;
      }
      return true;
    }
    if (sameCount < 2) return true; // 2 leituras iguais = não é animação

    const n = Math.min(fresh.length, open.length);
    if (fresh.slice(0, n).some((w, i) => w !== open[i].winner)) {
      // A grade é o resultado oficial: se a cor não bate, vale a dela.
      if (open.length > 1) { loadHistory(img, winners); return true; }
      voidLast("a grade mostrou outra cor");
      const c = readGridAt(img, lat, templates).sequence.slice(-fresh.length);
      c.forEach((cell) => emit(cell.winner, null, confident(cell)));
      base = winners;
      return true;
    }
    open.splice(0, n);
    missing = 0;
    base = winners;
    const extra = fresh.length - n; // bolinhas que o centro não leu
    if (extra > 0) {
      const cells = readGridAt(img, lat, templates).sequence.slice(-extra);
      flushCell();
      cells.slice(0, -1).forEach((c) => emit(c.winner, null, confident(c)));
      const last = cells[cells.length - 1];
      pendingCell = { winner: last.winner, number: confident(last), t: now };
    }
    return true;
  }

  // Acompanha os totais do centro. Eles somam dado por dado (6x4 vira 7x10), então
  // só valem com as 4 casinhas de dado cheias.
  async function stepTotals(img, now, firstFrame) {
    const boxes = anchor && totalsBoxes(anchor);
    const present = boxes && fitsFrame(img, boxes) && totalsPresent(img, boxes).present;
    if (!present) {
      if (!episode) return;
      if (goneSince === null) goneSince = now;
      if (now - goneSince < TOTALS_GONE_MS) return;
      // Não enxergamos os dados neste tamanho de tela: vale o último total antes de sumir.
      // Se enxergamos e nunca fecharam 4, a rodada não terminou: não conta.
      if (!episode.diceSeen && !episode.shown && !episode.blocked && episode.reads >= MIN_READS) {
        episode.shown = commit(episode.cur);
      }
      if (episode.shown) {
        episode.shown.goneAt = goneSince;
        if (episode.finalAt) holds = [...holds, goneSince - episode.finalAt].slice(-10);
      }
      missing = 0;
      episode = null;
      goneSince = null;
      return;
    }

    goneSince = null;
    const dice = countDice(img, anchor);
    if (!episode) {
      episode = { sig: null, cur: null, reads: 0, diceSeen: false, finalAt: null, shown: null, blocked: firstFrame && (dice === 4 || dice === 0) };
    }
    if (dice > 0) episode.diceSeen = true;
    if (!readNumber) return;
    if (episode.diceSeen && dice < 4) { // faltam dados (ou um foi jogado de novo)
      episode.sig = null;
      episode.cur = null;
      episode.reads = 0;
      episode.blocked = false;
      return;
    }

    const sig = `${boxSignature(img, boxes.player)}:${boxSignature(img, boxes.banker)}`;
    if (sig === episode.sig && episode.cur) episode.reads++;
    else {
      const player = await readNumber(prepareForOcr(img, boxes.player));
      const banker = await readNumber(prepareForOcr(img, boxes.banker));
      const c = episode.cur;
      episode.sig = sig;
      if (!player || !banker) { episode.cur = null; episode.reads = 0; }
      else if (c && c.player === player && c.banker === banker) episode.reads++;
      else { episode.cur = { player, banker }; episode.reads = 1; }
    }
    if (dice < 4 || episode.reads < MIN_READS || episode.blocked) return;

    const { cur, shown } = episode;
    if (shown && shown.player === cur.player && shown.banker === cur.banker) return;
    if (shown) { // o total mudou depois de fechado: dado jogado de novo
      if (!open.includes(shown)) return; // a grade já confirmou
      voidLast("o dado foi jogado de novo");
    }
    episode.blocked = false;
    episode.finalAt = now;
    episode.shown = commit(cur);
  }

  function settle(img, now, visible) {
    if (pendingCell) {
      const live = episode && !episode.shown && episode.reads >= MIN_READS ? episode.cur : null;
      const totals = live && impliedWinner(live.player, live.banker) === pendingCell.winner ? live : null;
      if (totals || now - pendingCell.t >= CELL_WAIT_MS) {
        emit(pendingCell.winner, totals, pendingCell.number);
        pendingCell = null;
        if (episode) episode.blocked = true;
      }
    }
    if (!open.length) return;

    // Anulada, pela grade: as apostas reabriram e a bolinha não entrou.
    const last = open[open.length - 1];
    if (visible && missing >= VOID_GRID_READS && last.goneAt !== null && now - last.goneAt >= VOID_GRID_MS) {
      if (open.length === 1) voidLast("não entrou na grade");
      else loadHistory(img, base);
      return;
    }
    // Anulada, pela demora: o resultado ficou parado muito além do normal da mesa.
    if (episode && episode.shown === last && holds.length >= HOLD_SAMPLES) {
      const typical = [...holds].sort((a, b) => a - b)[holds.length >> 1];
      const limit = Math.max(typical * 2.5, typical + 10000);
      if (now - episode.finalAt > limit) voidLast("a próxima rodada demorou demais");
    }
  }

  // Processa um frame. Devolve a lista de eventos gerados nele.
  async function step(img, now) {
    events = [];
    const firstFrame = !base;
    const visible = stepGrid(img, now);

    if (visible) {
      if (fitsFrame(img, totalsBoxes(lat))) anchor = lat;
      if (announced) events.push({ type: "status", status: "found" });
      hidden = 0;
      announced = false;
    } else {
      hidden++;
      missing = 0;
      if (hidden >= COVERED_FRAMES && !announced) {
        announced = true;
        events.push({ type: "status", status: anchor && base ? "covered" : "lost" });
      }
    }

    await stepTotals(img, now, firstFrame);
    settle(img, now, visible);
    return events;
  }

  return { step, getLattice: () => lat };
}

// Monta o histórico inicial (até 150). Cor sempre; número só quando o template
// tem folga (senão 0, que é "não sei" e não polui as estratégias de número).
function buildHistory(cells, templates) {
  return cells.slice(-MAX_HISTORY).map((s) => {
    const n = templates ? confident(s) : 0;
    // o backend só usa o número do lado vencedor; no Tie usa o do player
    return { winner: s.winner, player: s.winner === "Banker" ? 0 : n, banker: s.winner === "Banker" ? n : 0 };
  });
}
