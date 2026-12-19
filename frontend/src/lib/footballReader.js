// footballReader.js — lê a grade de resultados do Football Studio num frame.
// A grade tem 3 linhas x 9 colunas de etiquetas com C (vermelho), V (azul) ou
// E (dourado). O resultado mais NOVO fica em cima à esquerda e a leitura segue
// linha a linha. Só a cor importa, então não precisa de OCR.

export const ROWS = 3;
export const COLS = 9;
const ROW_RATIO = 0.7207;      // distância entre linhas / distância entre colunas
const MIN_PITCH = 13;          // em pixels; menor que isso a letra vira um borrão
const MAX_PITCH = 120;
const MIN_FOUND = 12;          // etiquetas lidas pra aceitar que é mesmo a grade

// 1 = Visitante (azul), 2 = Casa (vermelho), 3 = Empate (dourado), 0 = nada
// "soft" aceita cor mais fraca: em janela pequena a letra apagada perde contraste.
function classify(r, g, b, soft) {
  if (soft) {
    if (b - r > 42 && b - g > 30) return 1;
    if (r - g > 38 && r - b > 34) return 2;
    if (r > 115 && r - b > 25 && g - b > 14 && r - g >= 2 && r - g < 60) return 3;
    return 0;
  }
  if (b - r > 55 && b - g > 40) return 1;
  if (r - g > 55 && r - b > 55) return 2;
  if (r > 125 && r - b > 32 && g - b > 18 && r - g >= 4 && r - g < 60) return 3;
  return 0;
}

const WINNERS = [null, "Player", "Banker", "Tie"]; // nomes internos do servidor

// Vencedor da etiqueta centrada em (cx, cy), ou null se não dá pra afirmar.
function readCell(img, cx, cy, p, soft = false) {
  const { data, width: W, height: H } = img;
  const hx = 0.15 * p, hy = 0.17 * p;
  const x0 = Math.round(cx - hx), x1 = Math.round(cx + hx);
  const y0 = Math.round(cy - hy), y1 = Math.round(cy + hy);
  if (x0 < 0 || y0 < 0 || x1 >= W || y1 >= H) return null;
  const n = [0, 0, 0, 0];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * W + x) * 4;
      n[classify(data[i], data[i + 1], data[i + 2], soft)]++;
    }
  }
  const total = n[0] + n[1] + n[2] + n[3];
  const colored = total - n[0];
  const best = n[1] >= n[2] && n[1] >= n[3] ? 1 : n[2] >= n[3] ? 2 : 3;
  if (n[best] < 0.07 * total || n[best] < 0.75 * colored) {
    return soft || colored > 0.07 * total ? null : readCell(img, cx, cy, p, true);
  }
  return WINNERS[best];
}

// Entre as linhas (e acima e abaixo da grade) não há cor. O cenário do estúdio tem
// pontos azuis e vermelhos alinhados que, sem isto, passariam por uma grade.
function gapsAreClean(img, lat) {
  const { data, width: W, height: H } = img;
  let colored = 0, total = 0;
  for (let r = -1; r < ROWS; r++) {
    const cy = cellY(lat, r + 0.5), hy = 0.05 * lat.p;
    for (let y = Math.round(cy - hy); y <= Math.round(cy + hy); y++) {
      if (y < 0 || y >= H) continue;
      for (let x = Math.max(0, Math.round(lat.x0 - 0.3 * lat.p)); x < Math.min(W, lat.x0 + (COLS - 0.7) * lat.p); x++) {
        const i = (y * W + x) * 4, c = classify(data[i], data[i + 1], data[i + 2]);
        total++;
        if (c === 1 || c === 2) colored++;
      }
    }
  }
  return total > 0 && colored < 0.04 * total;
}

// Manchas azuis e vermelhas do tamanho de uma letra ou etiqueta.
function findBlobs(img) {
  const { data, width: W, height: H } = img;
  const mask = new Uint8Array(W * H);
  for (let i = 0, j = 0; i < mask.length; i++, j += 4) {
    const c = classify(data[j], data[j + 1], data[j + 2]);
    if (c === 1 || c === 2) mask[i] = c;
  }
  const blobs = [];
  const stack = [];
  for (let s = 0; s < mask.length; s++) {
    const color = mask[s];
    if (!color) continue;
    let x0 = W, x1 = 0, y0 = H, y1 = 0, area = 0;
    mask[s] = 0;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop();
      const x = i % W, y = (i - x) / W;
      area++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const k = ny * W + nx;
          if (mask[k] === color) { mask[k] = 0; stack.push(k); }
        }
      }
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (area >= 4 && h >= 3 && h <= 0.6 * MAX_PITCH && w >= 2 && w <= MAX_PITCH) {
      blobs.push({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, w, h });
    }
  }
  return blobs;
}

const cellX = (lat, c) => lat.x0 + c * lat.p;
const cellY = (lat, r) => lat.y0 + r * lat.q;

function countRead(img, lat, col) {
  let n = 0;
  for (let r = 0; r < ROWS; r++) if (readCell(img, cellX(lat, col), cellY(lat, r), lat.p)) n++;
  return n;
}

// Ajuste fino: reta por mínimos quadrados passando pelas letras encontradas.
function refine(lat, blobs) {
  const fit = (pts, a, b) => {
    const n = pts.length;
    const mk = pts.reduce((s, t) => s + t[0], 0) / n, mv = pts.reduce((s, t) => s + t[1], 0) / n;
    const d = pts.reduce((s, t) => s + (t[0] - mk) ** 2, 0);
    if (!d) return [a, b];
    const slope = pts.reduce((s, t) => s + (t[0] - mk) * (t[1] - mv), 0) / d;
    return [mv - slope * mk, slope];
  };
  let cur = lat;
  for (let k = 0; k < 2; k++) {
    const xs = [], ys = [];
    for (const b of blobs) {
      const c = Math.round((b.x - cur.x0) / cur.p), r = Math.round((b.y - cur.y0) / cur.q);
      if (c < 0 || c >= COLS || r < 0 || r >= ROWS) continue;
      if (Math.abs(b.x - cellX(cur, c)) > 0.14 * cur.p || Math.abs(b.y - cellY(cur, r)) > 0.14 * cur.p) continue;
      xs.push([c, b.x]);
      ys.push([r, b.y]);
    }
    if (xs.length < 4) return cur;
    const [x0, p] = fit(xs, cur.x0, cur.p);
    // são só 3 linhas: a distância entre elas vem da distância entre colunas
    const q = p * ROW_RATIO;
    const y0 = ys.map(([r, y]) => y - r * q).sort((m, n) => m - n)[ys.length >> 1];
    if (Math.abs(p / lat.p - 1) > 0.1) return cur;
    cur = { x0, p, y0, q };
  }
  return cur;
}

// Acha a grade no frame: { x0, y0, p, q } (centro da 1ª etiqueta e distâncias) ou null.
export function detectFootballGrid(img) {
  const blobs = findBlobs(img);
  const letters = blobs.filter((b) => b.w <= 1.6 * b.h + 2 && b.h <= 1.8 * b.w + 2);
  let best = null;
  const tried = new Set();
  for (const a of letters) {
    for (const b of letters) {
      const p = b.x - a.x;
      if (p < MIN_PITCH || p > MAX_PITCH || Math.abs(a.y - b.y) > 1 + 0.03 * p) continue;
      if (a.h < 0.13 * p || a.h > 0.36 * p || b.h < 0.13 * p || b.h > 0.36 * p) continue;
      const q = p * ROW_RATIO;
      const near = letters.filter((t) => {
        const c = (t.x - a.x) / p, r = (t.y - a.y) / q;
        return Math.abs(c) < COLS && Math.abs(r) < ROWS - 0.5
          && Math.abs(c - Math.round(c)) < 0.16 && Math.abs(r - Math.round(r)) < 0.16;
      });
      if (near.length < 4) continue;
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS - 1; c++) {
          const key = `${Math.round((a.x - c * p) / 3)}:${Math.round((a.y - r * q) / 3)}:${Math.round(p * 2)}`;
          if (tried.has(key)) continue;
          tried.add(key);
          const lat = refine({ x0: a.x - c * p, y0: a.y - r * q, p, q }, blobs);
          let n = 0;
          for (let k = 0; k < COLS; k++) n += countRead(img, lat, k);
          if (n < MIN_FOUND || (best && n <= best.n)) continue;
          if (countRead(img, lat, -1) >= 2 || countRead(img, lat, COLS) >= 2) continue; // deslocada
          if (!gapsAreClean(img, lat)) continue;
          best = { ...lat, n };
          if (n === ROWS * COLS) return best;
        }
      }
    }
  }
  return best;
}

// Vencedores do mais novo pro mais antigo. Devolve null se houver buraco no meio
// (animação, ou algo na frente da grade).
export function readFootballGrid(img, lat) {
  const cells = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) cells.push(readCell(img, cellX(lat, c), cellY(lat, r), lat.p));
  }
  let n = cells.length;
  while (n && !cells[n - 1]) n--;
  const winners = cells.slice(0, n);
  return n && winners.every(Boolean) ? winners : null;
}
