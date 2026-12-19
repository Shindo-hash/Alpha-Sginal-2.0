// footballEngine.js — transforma frames do Football Studio em resultados.
// A grade da mesa já mostra o resultado assim que as cartas viram, então ela dá
// tanto o histórico quanto os resultados novos. Mesmo contrato do captureEngine.

import { detectFootballGrid, readFootballGrid } from "./footballReader";

const MIN_READS = 2;        // leituras iguais seguidas = não é animação
const CHANGE_READS = 3;     // pra aceitar que a mesa corrigiu ou anulou um resultado
const RESYNC_READS = 7;     // pra aceitar que a grade mudou por completo
const MIN_OVERLAP = 12;     // resultados em comum pra saber quantos são novos
const MIN_HISTORY = 12;     // menos que isso no começo = grade meio coberta
const HIDDEN_FRAMES = 8;    // frames sem grade até avisar
const FEW = 3;

const startsWith = (list, head) => head.length <= list.length && head.every((w, i) => w === list[i]);

// Quantos resultados novos entraram na frente de `prev`; -1 se não dá pra saber.
function countNew(prev, cur) {
  for (let k = 0; k < cur.length; k++) {
    const rest = cur.slice(k);
    const n = Math.min(rest.length, prev.length);
    if (n < Math.min(MIN_OVERLAP, prev.length)) return -1;
    // sem novidade, a leitura menor é só um pedaço coberto: continua valendo
    if (startsWith(prev, rest.slice(0, n))) return k;
  }
  return -1;
}

export function createFootballEngine() {
  let lat = null;
  let base = null;        // o que a grade já mostrou, do mais novo pro mais antigo
  let lastKey = null;
  let same = 0;
  let hidden = 0;
  let announced = false;

  function read(img) {
    if (lat) {
      const w = readFootballGrid(img, lat);
      if (w) return w;
      lat = null;
    } else if (hidden > HIDDEN_FRAMES && hidden % 3 !== 0) {
      return null; // coberta: procurar em todo frame só gasta processador
    }
    lat = detectFootballGrid(img);
    return lat && readFootballGrid(img, lat);
  }

  // Do mais antigo pro mais novo. `more` = ainda vem outro logo atrás (atrasados).
  function results(winners) {
    return winners.slice().reverse().map((winner, i, all) => ({
      type: "result", winner, player: 0, banker: 0, doubtful: false, more: i < all.length - 1,
    }));
  }

  function loadHistory(cur) {
    base = cur;
    return [{ type: "history", resultados: cur.slice().reverse().map((winner) => ({ winner, player: 0, banker: 0 })) }];
  }

  const undo = (reason) => ({ type: "undo", winner: base[0], player: 0, banker: 0, reason });

  function compare(cur) {
    if (!base) return same >= MIN_READS && cur.length >= MIN_HISTORY ? loadHistory(cur) : [];
    if (same < MIN_READS) return [];

    const k = countNew(base, cur);
    if (k === 0) return [];
    if (k > 0) {
      base = cur;
      return results(cur.slice(0, k));
    }
    if (same < CHANGE_READS) return [];
    const old = base.slice(1);
    if (old.length >= MIN_OVERLAP && cur.length >= MIN_OVERLAP) {
      if (startsWith(cur, old.slice(0, cur.length))) {
        const ev = [undo("a mesa tirou da grade")];
        base = cur;
        return ev;
      }
      if (startsWith(old, cur.slice(1, base.length))) {
        const ev = [undo("a mesa corrigiu o resultado"), ...results(cur.slice(0, 1))];
        base = cur;
        return ev;
      }
    }
    if (startsWith(base, cur) || same < RESYNC_READS) return [];
    // Grade recomeçada do zero: só os primeiros são novos, o histórico continua.
    if (cur.length <= FEW) {
      base = cur;
      return results(cur);
    }
    return cur.length >= MIN_HISTORY || base.length < MIN_HISTORY ? loadHistory(cur) : [];
  }

  async function step(img) {
    const cur = read(img);
    if (!cur) {
      hidden++;
      same = 0;
      lastKey = null;
      if (hidden < HIDDEN_FRAMES || announced) return [];
      announced = true;
      return [{ type: "status", status: "lost" }];
    }
    const events = announced ? [{ type: "status", status: "found" }] : [];
    hidden = 0;
    announced = false;
    const key = cur.join();
    same = key === lastKey ? same + 1 : 1;
    lastKey = key;
    return events.concat(compare(cur));
  }

  return { step, getLattice: () => lat };
}
