// edge.js — guarda os resultados reais capturados (neste navegador) e diz se eles
// provam alguma vantagem pra um lado. Numa mesa justa a resposta é sempre "não".

const LETTER = { Player: "P", Banker: "B", Tie: "T" };
const BREAK = "|";              // captura recomeçou: as rodadas não são seguidas
const MAX_SAVED = 60000;

// No Football Studio o empate devolve só metade da aposta, então o lado precisa
// acertar mais de 52% (sem contar empates) só pra não perder.
export const BREAK_EVEN = 0.52;
export const MIN_SAMPLE = 300;  // menos que isso não prova nada
const Z = 4;                    // folga contra sorte: é conferido a cada rodada
const MAX_CONTEXT = 3;          // olha até os 3 últimos resultados

const keyFor = (game) => `alphasignal_rounds_${game}`;

export function loadRounds(game) {
  try { return localStorage.getItem(keyFor(game)) || ""; } catch (e) { return ""; }
}

function save(game, rounds) {
  try { localStorage.setItem(keyFor(game), rounds.slice(-MAX_SAVED)); } catch (e) { /* sem espaço: segue sem gravar */ }
}

// Só entram rodadas vistas ao vivo; o histórico inicial repetiria as já gravadas.
export function applyEvent(rounds, ev) {
  if (ev.type === "history") return !rounds || rounds.endsWith(BREAK) ? rounds : rounds + BREAK;
  if (ev.type === "result") return rounds + (LETTER[ev.winner] || "");
  if (ev.type === "undo" && rounds.endsWith(LETTER[ev.winner])) return rounds.slice(0, -1);
  return rounds;
}

export function recordEvent(game, ev) {
  if (ev.type !== "history" && ev.type !== "result" && ev.type !== "undo") return;
  const before = loadRounds(game);
  const after = applyEvent(before, ev);
  if (after !== before) save(game, after);
}

export const countRounds = (rounds) => rounds.length - rounds.split(BREAK).length + 1;

// Melhor prova a favor de um lado, pra próxima rodada. Procura no gravado todas as
// vezes em que os últimos 0, 1, 2 e 3 resultados (sem empate) foram como agora.
export function findEdge(rounds) {
  const parts = rounds.split(BREAK).map((s) => s.replace(/T/g, ""));
  const now = parts[parts.length - 1];
  let best = null;
  for (let k = 0; k <= Math.min(MAX_CONTEXT, now.length); k++) {
    const context = now.slice(now.length - k);
    let p = 0, b = 0;
    for (const s of parts) {
      for (let i = k; i < s.length; i++) {
        if (k && s.slice(i - k, i) !== context) continue;
        if (s[i] === "P") p++; else b++;
      }
    }
    const n = p + b;
    if (n < MIN_SAMPLE) continue;
    const rate = Math.max(p, b) / n;
    const sure = rate - Z * Math.sqrt(0.25 / n); // pior caso razoável
    if (!best || sure > best.sure) best = { side: p > b ? "Player" : "Banker", rate, sure, n, context };
  }
  return best && best.sure > BREAK_EVEN ? best : null;
}
