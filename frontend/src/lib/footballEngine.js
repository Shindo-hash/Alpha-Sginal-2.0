// footballEngine.js — transforma frames do Football Studio em resultados.
// A grade da mesa já mostra o resultado assim que as cartas viram, então ela dá
// tanto o histórico quanto os resultados novos. Mesmo contrato do captureEngine.

import { ROWS, COLS, detectFootballGrid, readFootballGrid } from "./footballReader";

const MIN_READS = 2;        // leituras iguais seguidas = não é animação
const CHANGE_READS = 3;     // pra aceitar que a mesa corrigiu ou anulou um resultado
const RESYNC_READS = 7;     // pra aceitar que a grade mudou por completo
const MIN_OVERLAP = 12;     // resultados em comum pra saber quantos são novos
const MIN_HISTORY = 12;     // menos que isso no começo = grade meio coberta
const HIDDEN_FRAMES = 8;    // frames sem grade até avisar
const FEW = 3;
const FULL = ROWS * COLS;

const startsWith = (list, head) => head.length <= list.length && head.every((w, i) => w === list[i]);

// Quantos resultados novos entraram na frente de `prev`; -1 se não dá pra saber.
function countNew(prev, cur) {
  // Grade ainda enchendo (baralho novo): o que ela cresceu é o que entrou.
  const grew = cur.length - prev.length;
  if (grew > 0 && grew <= FEW && startsWith(cur.slice(grew), prev)) return grew;
  for (let k = 0; k < cur.length; k++) {
    const rest = cur.slice(k);
    const n = Math.min(rest.length, prev.length);
    if (n < Math.min(MIN_OVERLAP, prev.length)) return -1;
    // sem novidade, a leitura menor é só um pedaço coberto: continua valendo
    if (startsWith(prev, rest.slice(0, n))) return k;
  }
  return -1;
}

// Só as primeiras linhas à vista (um aviso cobre o resto), já com resultado novo:
// parece grade recomeçada, mas não é. Espera ela aparecer inteira.
function isPartOf(base, cur) {
  for (let k = 1; k <= FEW; k++) {
    const rest = cur.slice(k);
    if (rest.length >= 5 && startsWith(base, rest)) return true;
  }
  return false;
}

export function createFootballEngine() {
  let lat = null;
  let place = null;       // última posição boa e o tamanho do frame em que valia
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
    const w = lat && readFootballGrid(img, lat);
    if (w) {
      place = { lat, width: img.width, height: img.height };
      return w;
    }
    // Baralho novo: com poucas etiquetas não dá pra achar a grade, mas ela
    // continua no mesmo lugar de antes.
    if (!base || !place || place.width !== img.width || place.height !== img.height) return null;
    const few = readFootballGrid(img, place.lat);
    return few && few.length < MIN_HISTORY ? few : null;
  }

  // Do mais antigo pro mais novo. `more` = ainda vem outro logo atrás (atrasados);
  // `size` = quantos a grade mostra, pro histórico do app ficar igual a ela.
  function results(winners) {
    return winners.slice().reverse().map((winner, i, all) => ({
      type: "result", winner, player: 0, banker: 0, doubtful: false, more: i < all.length - 1, size: base.length,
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
    if (k === 0) return cur.length > base.length ? loadHistory(cur) : [];
    if (k > 0) {
      base = [...cur.slice(0, k), ...base].slice(0, FULL);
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
        const ev = undo("a mesa corrigiu o resultado");
        base = [cur[0], ...old];
        return [ev, ...results(cur.slice(0, 1))];
      }
    }
    if (startsWith(base, cur) || isPartOf(base, cur) || same < RESYNC_READS) return [];
    return loadHistory(cur); // baralho novo: a mesa zerou a grade, o histórico zera junto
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
