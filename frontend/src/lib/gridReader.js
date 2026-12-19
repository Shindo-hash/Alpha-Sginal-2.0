// gridReader.js
// Lê a grade de resultados do Bac Bo (Evolution) a partir de um frame de imagem.
// Cada bolinha = 1 rodada. A cor diz quem ganhou (azul = Player, vermelho = Banker,
// dourado = Tie) e o número é o total dos dados do lado vencedor (2 a 12).
//
// Sem dependência de DOM: recebe {data, width, height} (RGBA, igual ao ImageData
// do canvas), então roda no navegador e no Node (testes).
//
// A grade preenche por COLUNA: de cima pra baixo, depois próxima coluna à direita.
// O resultado mais novo é a última célula preenchida nessa ordem.
//
// A grade também serve de RÉGUA: o painel do meio (com os dois totais grandes,
// "Jogador 5 / Banca 9") fica sempre na mesma posição em relação a ela, em
// qualquer tamanho de janela. Dá pra achar os números grandes a partir daqui.

const FEATURE_N = 12; // lado da miniatura usada pra reconhecer o número
const WINNER_BY_CLASS = { 1: 'Player', 2: 'Banker', 3: 'Tie' };

// Passo da grade na tela cheia 1366x768 (medido nos prints). Usado só pra
// converter distâncias medidas nesse tamanho para o tamanho atual.
const REF_PITCH = 15.27;

// Posição dos totais grandes em relação ao centro da 1ª bolinha da grade
// (x0, y0), medidas na tela cheia 1366x768 e escaladas por pitch / REF_PITCH.
const TOTALS_BOX_REF = {
  player: { x: 505, y: 2, w: 51, h: 34 },
  banker: { x: 776, y: 2, w: 57, h: 34 },
};

// 0 = nada, 1 = azul, 2 = vermelho, 3 = dourado
export function classifyPixel(r, g, b, minSat = 0.5) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max < 110) return 0;
  const d = max - min;
  const sat = d / max;
  if (sat < minSat) return 0; // branco, cinza e dígitos ficam de fora
  let h;
  if (max === r) h = 60 * (((g - b) / d) % 6);
  else if (max === g) h = 60 * ((b - r) / d + 2);
  else h = 60 * ((r - g) / d + 4);
  if (h < 0) h += 360;
  if (h >= 195 && h <= 260) return 1;
  if (h <= 14 || h >= 340) return 2;
  if (h >= 28 && h <= 58 && sat >= minSat + 0.15) return 3; // a mesa bege também cai no dourado, então exige mais cor
  return 0;
}

// ---------------------------------------------------------------------------
// 1) Acha as bolinhas (componentes conectados de cor, em formato de círculo)
// ---------------------------------------------------------------------------
function findCircles(img, minSat) {
  const { data, width: W, height: H } = img;
  const cls = new Uint8Array(W * H);
  for (let i = 0, p = 0; i < W * H; i++, p += 4) {
    cls[i] = classifyPixel(data[p], data[p + 1], data[p + 2], minSat);
  }

  const seen = new Uint8Array(W * H);
  const stack = new Int32Array(W * H);
  const circles = [];

  for (let start = 0; start < W * H; start++) {
    const c = cls[start];
    if (!c || seen[start]) continue;

    let sp = 0;
    stack[sp++] = start;
    seen[start] = 1;
    let area = 0, minx = W, maxx = 0, miny = H, maxy = 0;

    while (sp > 0) {
      const idx = stack[--sp];
      const x = idx % W;
      const y = (idx - x) / W;
      area++;
      if (x < minx) minx = x;
      if (x > maxx) maxx = x;
      if (y < miny) miny = y;
      if (y > maxy) maxy = y;
      if (x > 0 && !seen[idx - 1] && cls[idx - 1] === c) { seen[idx - 1] = 1; stack[sp++] = idx - 1; }
      if (x < W - 1 && !seen[idx + 1] && cls[idx + 1] === c) { seen[idx + 1] = 1; stack[sp++] = idx + 1; }
      if (y > 0 && !seen[idx - W] && cls[idx - W] === c) { seen[idx - W] = 1; stack[sp++] = idx - W; }
      if (y < H - 1 && !seen[idx + W] && cls[idx + W] === c) { seen[idx + W] = 1; stack[sp++] = idx + W; }
    }

    const w = maxx - minx + 1;
    const h = maxy - miny + 1;
    const s = Math.max(w, h);
    if (s < 5 || s > 40) continue;
    if (Math.abs(w - h) > 0.2 * s + 1) continue;
    const fill = area / (w * h);
    if (fill < 0.3 || fill > 0.95) continue; // blocos grandes ficam de fora; aros vazios são tratados no agrupamento

    circles.push({ cx: (minx + maxx) / 2, cy: (miny + maxy) / 2, size: s, fill });
  }
  return circles;
}

// ---------------------------------------------------------------------------
// 2) Encaixa as bolinhas numa grade regular (passo, origem, nº de colunas/linhas)
// ---------------------------------------------------------------------------
function modeDistance(sorted) {
  // moda das distâncias (bins de 0.5px) e média dentro de ±1px dela
  const bins = new Map();
  sorted.forEach((d) => {
    const k = Math.round(d * 2);
    bins.set(k, (bins.get(k) || 0) + 1);
  });
  let bestK = 0, bestN = 0;
  bins.forEach((n, k) => { if (n > bestN) { bestN = n; bestK = k; } });
  const center = bestK / 2;
  const near = sorted.filter((d) => Math.abs(d - center) <= 1);
  return near.reduce((a, b) => a + b, 0) / near.length;
}

function pruneRows(circles, p) {
  const sorted = [...circles].sort((a, b) => a.cy - b.cy);
  const clusters = [];
  sorted.forEach((c) => {
    const last = clusters[clusters.length - 1];
    if (last && c.cy - last[last.length - 1].cy <= 0.5 * p) last.push(c);
    else clusters.push([c]);
  });
  const maxN = Math.max(...clusters.map((g) => g.length));
  return clusters.filter((g) => g.length >= 0.25 * maxN).flat();
}

// Tenta encaixar uma grade usando só as bolinhas de um tamanho (discos da grade).
function fitLatticeSubset(circles) {
  if (circles.length < 12) return null;

  // passo = distância mais comum até o vizinho mais próximo
  const nn = circles.map((a, i) => {
    let best = Infinity;
    for (let j = 0; j < circles.length; j++) {
      if (i === j) continue;
      const d = Math.hypot(a.cx - circles[j].cx, a.cy - circles[j].cy);
      if (d < best) best = d;
    }
    return best;
  }).sort((a, b) => a - b);
  let p = modeDistance(nn);

  // agrupa por vizinhança (distância <= 1.25 passo) e fica com o melhor grupo
  const parent = circles.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < circles.length; i++) {
    for (let j = i + 1; j < circles.length; j++) {
      if (Math.hypot(circles[i].cx - circles[j].cx, circles[i].cy - circles[j].cy) <= p * 1.25) {
        parent[find(i)] = find(j);
      }
    }
  }
  const groups = new Map();
  circles.forEach((c, i) => {
    const g = find(i);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(c);
  });
  let main = [];
  let bestScore = 0;
  groups.forEach((g) => {
    const fills = g.map((c) => c.fill).sort((a, b) => a - b);
    const score = g.length * fills[Math.floor(fills.length / 2)]; // discos cheios ganham de aros vazios
    if (score > bestScore) { bestScore = score; main = g; }
  });
  if (main.length < 12) return null;

  // tira linhas isoladas (ruído acima/abaixo da grade): linha com poucas bolinhas
  main = pruneRows(main, p);
  if (main.length < 12) return null;

  let xmin = Infinity, ymin = Infinity;
  main.forEach((c) => { xmin = Math.min(xmin, c.cx); ymin = Math.min(ymin, c.cy); });

  let x0 = xmin, y0 = ymin;
  let cols = 0, rows = 0;
  // 3 rodadas: atribui índices, reajusta passo e origem por mínimos quadrados
  for (let it = 0; it < 3; it++) {
    const ci = main.map((c) => Math.round((c.cx - x0) / p));
    const ri = main.map((c) => Math.round((c.cy - y0) / p));
    const fit = (idx, pos) => {
      const n = idx.length;
      let si = 0, sp = 0, sii = 0, sip = 0;
      for (let k = 0; k < n; k++) { si += idx[k]; sp += pos[k]; sii += idx[k] * idx[k]; sip += idx[k] * pos[k]; }
      const den = n * sii - si * si;
      if (Math.abs(den) < 1e-9) return null;
      const slope = (n * sip - si * sp) / den;
      return { slope, icpt: (sp - slope * si) / n };
    };
    const fx = fit(ci, main.map((c) => c.cx));
    const fy = fit(ri, main.map((c) => c.cy));
    if (!fx || !fy) break;
    p = (fx.slope + fy.slope) / 2;
    x0 = fx.icpt;
    y0 = fy.icpt;
    cols = Math.max(...ci) + 1;
    rows = Math.max(...ri) + 1;
  }
  if (rows > 8 || cols < 3) return null; // a grade do Bac Bo tem 6 linhas; mais que isso é ruído

  // quantas bolinhas realmente caem em cima da grade encaixada
  const inliers = main.filter((c) => {
    const ci = Math.round((c.cx - x0) / p);
    const ri = Math.round((c.cy - y0) / p);
    return Math.hypot(c.cx - (x0 + ci * p), c.cy - (y0 + ri * p)) <= 0.2 * p;
  }).length;
  const fills = main.map((c) => c.fill).sort((a, b) => a - b);
  const score = inliers * fills[Math.floor(fills.length / 2)];
  return { p, x0, y0, cols, rows, inliers, score };
}

// Testa cada tamanho de bolinha presente na imagem e fica com a grade mais regular.
// (Cenas movimentadas, com vestido vermelho e enfeites dourados, geram muitas
// manchinhas pequenas — por isso não dá pra confiar só no tamanho mais comum.)
function fitLattice(allCircles) {
  const count = new Map();
  allCircles.forEach((c) => {
    const k = Math.round(c.size);
    count.set(k, (count.get(k) || 0) + 1);
  });
  let best = null;
  [...count.keys()].sort((a, b) => a - b).forEach((k) => {
    const near = (count.get(k - 1) || 0) + (count.get(k) || 0) + (count.get(k + 1) || 0);
    if (near < 12) return;
    const tol = Math.max(1.5, 0.2 * k);
    const subset = allCircles.filter((c) => Math.abs(c.size - k) <= tol);
    const lat = fitLatticeSubset(subset);
    if (lat && (!best || lat.score > best.score)) best = lat;
  });
  return best;
}

const CONVINCING_CELLS = 40;

// Bolinhas em sequência a partir da primeira (grade de verdade não tem buraco).
function filledCells(img, lat) {
  let n = 0;
  for (let c = 0; c < lat.cols; c++) {
    for (let r = 0; r < lat.rows; r++) {
      if (!isBead(img, lat.x0 + c * lat.p, lat.y0 + r * lat.p, lat.p)) return n;
      n++;
    }
  }
  return n;
}

// Acha a grade no frame. Devolve { p, x0, y0, cols, rows } ou null.
export function detectLattice(img) {
  let best = null, bestN = 0;
  // Bolinha pequena tem a borda misturada com o branco: se com cor viva não aparecer
  // uma grade convincente, tenta de novo aceitando cor mais lavada.
  for (const minSat of [0.5, 0.4, 0.3]) {
    const lat = fitLattice(findCircles(img, minSat));
    if (!lat) continue;
    const fixed = refineGrid(img, completeGrid(img, refineGrid(img, lat)));
    const full = refineGrid(img, extendRight(img, fixed));
    const n = filledCells(img, full);
    if (n > bestN) { best = full; bestN = n; }
    if (n >= CONVINCING_CELLS) break;
  }
  return best;
}

// ---------------------------------------------------------------------------
// 3) Lê cada célula: está preenchida? cor? número?
// ---------------------------------------------------------------------------
function sampleMin(img, x, y) {
  // canal mínimo (RGB) com interpolação bilinear: dígito branco = alto, fundo colorido = baixo
  const { data, width: W, height: H } = img;
  const fx = Math.min(Math.max(x, 0), W - 1.001); // coordenadas em índice de pixel (centro do pixel i = i)
  const fy = Math.min(Math.max(y, 0), H - 1.001);
  const x1 = Math.floor(fx), y1 = Math.floor(fy);
  const ax = fx - x1, ay = fy - y1;
  const m = (xx, yy) => {
    const p = (yy * W + xx) * 4;
    return Math.min(data[p], data[p + 1], data[p + 2]);
  };
  return (
    m(x1, y1) * (1 - ax) * (1 - ay) +
    m(x1 + 1, y1) * ax * (1 - ay) +
    m(x1, y1 + 1) * (1 - ax) * ay +
    m(x1 + 1, y1 + 1) * ax * ay
  );
}

// Desenho do número: FEATURE_N x FEATURE_N pontos do miolo da bolinha, com brilho e contraste
// normalizados (assim a cor da bolinha não interfere).
export function cellFeature(img, cx, cy, p) {
  const { data, width: W, height: H } = img;
  const hw = 0.35 * p, n = FEATURE_N * FEATURE_N;
  const v = new Float64Array(n);
  const at = (x, y) => {
    const i = (Math.min(Math.max(y, 0), H - 1) * W + Math.min(Math.max(x, 0), W - 1)) * 4;
    return (data[i] + data[i + 1] + data[i + 2]) / 3;
  };
  let mean = 0;
  for (let j = 0; j < FEATURE_N; j++) {
    for (let i = 0; i < FEATURE_N; i++) {
      const x = cx - hw + ((i + 0.5) * 2 * hw) / FEATURE_N;
      const y = cy - hw + ((j + 0.5) * 2 * hw) / FEATURE_N;
      const x0 = Math.floor(x), y0 = Math.floor(y), ax = x - x0, ay = y - y0;
      const s = at(x0, y0) * (1 - ax) * (1 - ay) + at(x0 + 1, y0) * ax * (1 - ay)
        + at(x0, y0 + 1) * (1 - ax) * ay + at(x0 + 1, y0 + 1) * ax * ay;
      v[j * FEATURE_N + i] = s;
      mean += s / n;
    }
  }
  let dev = 0;
  for (let k = 0; k < n; k++) dev += (v[k] - mean) ** 2;
  dev = Math.sqrt(dev) || 1;
  for (let k = 0; k < n; k++) v[k] = (v[k] - mean) / dev;
  return v;
}

// Cor de um pixel DENTRO de uma célula da grade. Mais tolerante que classifyPixel:
// com a janela pequena a bolinha tem ~10px, o número branco cobre quase tudo e a
// cor que sobra vem misturada com branco. Aqui já sabemos que é a grade (fundo
// branco/cinza), então basta o pixel ter alguma cor; o matiz decide qual.
function classifyCellPixel(r, g, b) {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (max < 70 || d / max < 0.22) return 0;
  let h;
  if (max === r) h = 60 * (((g - b) / d) % 6);
  else if (max === g) h = 60 * ((b - r) / d + 2);
  else h = 60 * ((r - g) / d + 4);
  if (h < 0) h += 360;
  if (h >= 190 && h <= 265) return 1;
  if (h <= 20 || h >= 335) return 2;
  if (h >= 26 && h <= 62) return 3;
  return 0;
}

// Lê só a cor de uma célula (classifica na hora, sem precisar da imagem inteira).
function readCell(img, cx, cy, p) {
  const { data, width: W, height: H } = img;
  const hw = Math.max(2, Math.round(0.4 * p));
  const counts = [0, 0, 0, 0];
  let total = 0;
  for (let y = Math.round(cy) - hw; y <= Math.round(cy) + hw; y++) {
    if (y < 0 || y >= H) continue;
    for (let x = Math.round(cx) - hw; x <= Math.round(cx) + hw; x++) {
      if (x < 0 || x >= W) continue;
      const i = (y * W + x) * 4;
      counts[classifyCellPixel(data[i], data[i + 1], data[i + 2])]++;
      total++;
    }
  }
  if (!total) return null;
  // O jogo muda a grade de lugar entre as fases da rodada; na posição antiga pode
  // sobrar mesa ou vídeo colorido, que não pode passar por bolinha.
  if (!isBead(img, cx, cy, p)) return null;
  const colored = counts[1] + counts[2] + counts[3];
  if (colored / total < 0.25) return null; // célula vazia
  let best = 1;
  for (let c = 2; c <= 3; c++) if (counts[c] > counts[best]) best = c;
  return { winner: WINNER_BY_CLASS[best], colorShare: counts[best] / colored };
}

// Tem uma bolinha nesta posição? Cor no miolo e quase nenhuma cor nos cantos da
// casa — separa bolinha de mesa, enfeite ou faixa colorida ao lado da grade.
function isBead(img, cx, cy, p) {
  const { data, width: W, height: H } = img;
  const half = Math.floor(0.5 * p);
  let inC = 0, inN = 0, outC = 0, outN = 0;
  for (let y = Math.round(cy) - half; y <= Math.round(cy) + half; y++) {
    for (let x = Math.round(cx) - half; x <= Math.round(cx) + half; x++) {
      if (x < 0 || x >= W || y < 0 || y >= H) return false;
      const d = Math.hypot(x - cx, y - cy);
      const inside = d <= 0.4 * p;
      if (!inside && d < 0.56 * p) continue; // borda suavizada: não conta
      const i = (y * W + x) * 4;
      const colored = classifyCellPixel(data[i], data[i + 1], data[i + 2]) ? 1 : 0;
      if (inside) { inC += colored; inN++; } else { outC += colored; outN++; }
    }
  }
  return inN > 0 && inC / inN >= 0.35 && (outN === 0 || outC / outN <= 0.2);
}

// A grade do Bac Bo tem sempre 6 linhas e começa cheia pela esquerda. Com bolinha
// pequena a detecção às vezes perde linhas ou colunas das pontas, o que embaralharia
// a ordem do histórico. Aqui acha as 6 linhas certas e completa as colunas à esquerda.
const GRID_ROWS = 6;
function completeGrid(img, lat) {
  const beadAt = (c, r) => isBead(img, lat.x0 + c * lat.p, lat.y0 + r * lat.p, lat.p);
  const perRow = new Map();
  const countRow = (r) => {
    if (!perRow.has(r)) {
      let n = 0;
      for (let c = 0; c < lat.cols; c++) if (beadAt(c, r)) n++;
      perRow.set(r, n);
    }
    return perRow.get(r);
  };
  let top = 0, best = -1;
  for (let start = Math.min(0, lat.rows - GRID_ROWS); start <= Math.max(0, lat.rows - GRID_ROWS); start++) {
    let n = 0;
    for (let r = start; r < start + GRID_ROWS; r++) n += countRow(r);
    if (n > best) { best = n; top = start; }
  }
  let left = 0;
  for (;;) {
    let n = 0;
    for (let r = top; r < top + GRID_ROWS; r++) if (beadAt(left - 1, r)) n++;
    if (n < GRID_ROWS - 1) break;
    left--;
  }
  return {
    ...lat, x0: lat.x0 + left * lat.p, y0: lat.y0 + top * lat.p, cols: lat.cols - left, rows: GRID_ROWS,
  };
}

// Ajuste fino: um erro de 0,1 px no espaçamento vira 2-3 px na última coluna e
// corta o número. Mede o centro real de cada bolinha e refaz a conta (mínimos
// quadrados), começando pelas primeiras colunas, onde o desvio ainda é pequeno.
export function refineGrid(img, lat) {
  const { data, width: W, height: H } = img;
  let { p, x0, y0 } = lat;
  const steps = [...[3, 5, 8, 12, 17].filter((n) => n < lat.cols), lat.cols, lat.cols];
  for (const cols of steps) {
    let n = 0, sc = 0, sr = 0, sx = 0, sy = 0, scc = 0, srr = 0, scx = 0, sry = 0;
    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < lat.rows; r++) {
        const cx = x0 + c * p, cy = y0 + r * p;
        if (!isBead(img, cx, cy, p)) continue;
        let m = 0, mx = 0, my = 0;
        const R = p * 0.5;
        for (let y = Math.ceil(cy - R); y <= cy + R; y++) {
          for (let x = Math.ceil(cx - R); x <= cx + R; x++) {
            if (x < 0 || y < 0 || x >= W || y >= H) continue;
            const i = (y * W + x) * 4;
            if (!classifyCellPixel(data[i], data[i + 1], data[i + 2])) continue;
            m++; mx += x; my += y;
          }
        }
        if (!m) continue;
        mx /= m; my /= m;
        n++; sc += c; sr += r; sx += mx; sy += my; scc += c * c; srr += r * r; scx += c * mx; sry += r * my;
      }
    }
    if (n < 8) continue;
    const den = scc - (sc * sc) / n + srr - (sr * sr) / n;
    if (den <= 0) continue;
    const np = (scx - (sc * sx) / n + sry - (sr * sy) / n) / den;
    if (Math.abs(np - p) > p * 0.06) continue; // ajuste fino, não uma grade nova
    p = np;
    x0 = (sx - p * sc) / n;
    y0 = (sy - p * sr) / n;
  }
  return { ...lat, p, x0, y0 };
}

// Estende a grade pra direita enquanto a última coluna estiver cheia e houver
// bolinha no topo da próxima. É na coluna nova que entram os resultados, e com
// só 1 ou 2 bolinhas a detecção geral costuma deixá-la de fora.
export function extendRight(img, lat) {
  let { cols } = lat;
  for (;;) {
    const x = (c) => lat.x0 + c * lat.p;
    if (!isBead(img, x(cols - 1), lat.y0 + (lat.rows - 1) * lat.p, lat.p)) break;
    if (!isBead(img, x(cols), lat.y0, lat.p)) break;
    cols++;
  }
  return cols === lat.cols ? lat : { ...lat, cols };
}

// Quanto o melhor número ganhou do segundo: 0 = empate. Medido em 347 bolinhas de
// 3 telas reais, lendo telas que o modelo não viu: 338 de 338 certas com folga >= 2.
//
// model = gridTemplates.json: { labels, weights, bias }. É um classificador linear
// (LDA): cada ponto do desenho tem um peso, maior onde 5, 6, 8 e 9 se diferenciam.
function matchNumber(img, cx, cy, p, model) {
  const f = cellFeature(img, cx, cy, p);
  let best = -Infinity, second = -Infinity, number = null;
  for (let c = 0; c < model.labels.length; c++) {
    const w = model.weights[c];
    let v = model.bias[c];
    for (let k = 0; k < f.length; k++) v += w[k] * f[k];
    if (v > best) { second = best; best = v; number = model.labels[c]; }
    else if (v > second) second = v;
  }
  return { number, margin: best - second };
}

// Lê a grade numa posição já conhecida (calibrada antes ou vinda do frame anterior).
// lat = { p, x0, y0, cols, rows }
// templates (opcional): reconhece também o número de cada bolinha.
// sequence vem em ordem cronológica (coluna a coluna, de cima pra baixo).
export function readGridAt(img, lat, templates) {
  const sequence = [];
  for (let c = 0; c < lat.cols; c++) {
    for (let r = 0; r < lat.rows; r++) {
      const cx = lat.x0 + c * lat.p;
      const cy = lat.y0 + r * lat.p;
      const cell = readCell(img, cx, cy, lat.p);
      if (!cell) continue;
      const item = { c, r, winner: cell.winner, colorShare: cell.colorShare, number: null, margin: 0 };
      if (templates) {
        const m = matchNumber(img, cx, cy, lat.p, templates);
        item.number = m.number;
        item.margin = m.margin;
        item.second = m.second;
      }
      sequence.push(item);
    }
  }
  return { ok: true, pitch: lat.p, cols: lat.cols, rows: lat.rows, x0: lat.x0, y0: lat.y0, sequence };
}

// Detecta a grade e já lê. Sem `templates`, só cor/vencedor é lido.
export function readGrid(img, templates) {
  const lat = detectLattice(img);
  if (!lat) return { ok: false, reason: 'grade não encontrada', sequence: [] };
  return readGridAt(img, lat, templates);
}

// ---------------------------------------------------------------------------
// 4) Totais grandes do meio ("Jogador 5 / Banca 9") — achados pela régua da grade
// ---------------------------------------------------------------------------
// Devolve as duas caixas em pixels do frame: { player: {x,y,w,h}, banker: {...} }
export function totalsBoxes(lat) {
  const s = lat.p / REF_PITCH;
  const box = (b) => ({
    x: Math.round(lat.x0 + b.x * s),
    y: Math.round(lat.y0 + b.y * s),
    w: Math.round(b.w * s),
    h: Math.round(b.h * s),
  });
  return { player: box(TOTALS_BOX_REF.player), banker: box(TOTALS_BOX_REF.banker) };
}

// Fração de pixels bem brancos dentro da caixa (o dígito grande é branco puro).
function whiteShare(img, box) {
  const { data, width: W, height: H } = img;
  let white = 0, total = 0;
  for (let y = box.y; y < box.y + box.h; y++) {
    if (y < 0 || y >= H) continue;
    for (let x = box.x; x < box.x + box.w; x++) {
      if (x < 0 || x >= W) continue;
      const i = (y * W + x) * 4;
      if (Math.min(data[i], data[i + 1], data[i + 2]) >= 200) white++;
      total++;
    }
  }
  return total ? white / total : 0;
}

// Os dois totais estão aparecendo agora? (só aparecem no fim da rodada)
export function totalsPresent(img, boxes) {
  const a = whiteShare(img, boxes.player);
  const b = whiteShare(img, boxes.banker);
  return { present: a >= 0.04 && b >= 0.04, player: a, banker: b };
}

// Casinhas dos 2 dados ao lado de cada total (mesma referência dos totais).
const DICE_REF = [
  { x: 491.6, y: 6.6 }, { x: 489.9, y: 29.2 }, // jogador
  { x: 840.4, y: 6.6 }, { x: 841.6, y: 29.2 }, // banca
];

// Quantos dos 4 dados já caíram: casinha vazia é só fundo, cheia tem pontos brancos.
// 4 = soma completa; menos que isso o total na tela ainda é parcial.
export function countDice(img, lat) {
  const { data, width: W, height: H } = img;
  const s = lat.p / REF_PITCH, r = 6 * s;
  let filled = 0;
  for (const d of DICE_REF) {
    const cx = lat.x0 + d.x * s, cy = lat.y0 + d.y * s;
    let max = 0;
    for (let y = Math.max(0, Math.round(cy - r)); y <= cy + r && y < H; y++) {
      for (let x = Math.max(0, Math.round(cx - r)); x <= cx + r && x < W; x++) {
        const i = (y * W + x) * 4;
        max = Math.max(max, Math.min(data[i], data[i + 1], data[i + 2]));
      }
    }
    if (max >= 140) filled++;
  }
  return filled;
}

// Prepara o recorte de um total pra leitura por OCR: dígito branco vira preto
// em fundo branco, ampliado, com margem. Devolve {data, width, height} RGBA.
export function prepareForOcr(img, box, { threshold = 150, scale = 6, border = 30 } = {}) {
  const w = box.w, h = box.h;
  const bin = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = Math.min(Math.max(box.x + x, 0), img.width - 1);
      const sy = Math.min(Math.max(box.y + y, 0), img.height - 1);
      const i = (sy * img.width + sx) * 4;
      bin[y * w + x] = Math.min(img.data[i], img.data[i + 1], img.data[i + 2]) > threshold ? 0 : 255; // preto onde era branco
    }
  }
  const W = w * scale + 2 * border;
  const H = h * scale + 2 * border;
  const out = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 0; y < h * scale; y++) {
    const fy = Math.min(Math.max((y + 0.5) / scale - 0.5, 0), h - 1.001);
    const y1 = Math.floor(fy), ay = fy - y1;
    for (let x = 0; x < w * scale; x++) {
      const fx = Math.min(Math.max((x + 0.5) / scale - 0.5, 0), w - 1.001);
      const x1 = Math.floor(fx), ax = fx - x1;
      const v =
        bin[y1 * w + x1] * (1 - ax) * (1 - ay) +
        bin[y1 * w + x1 + 1] * ax * (1 - ay) +
        bin[(y1 + 1) * w + x1] * (1 - ax) * ay +
        bin[(y1 + 1) * w + x1 + 1] * ax * ay;
      const o = ((y + border) * W + (x + border)) * 4;
      out[o] = out[o + 1] = out[o + 2] = v;
      out[o + 3] = 255;
    }
  }
  return { data: out, width: W, height: H };
}
