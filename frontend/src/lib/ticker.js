// Timer num Web Worker: o navegador segura o setInterval da página quando a aba
// fica em segundo plano ou a janela fica coberta (1x por segundo, ou até 1x por
// minuto depois de um tempo); o timer do worker não sofre isso.
export function createTicker(onTick) {
  const code = `let id; onmessage = (e) => { clearInterval(id); if (e.data) id = setInterval(() => postMessage(1), e.data); };`;
  const url = URL.createObjectURL(new Blob([code], { type: "application/javascript" }));
  const w = new Worker(url);
  w.onmessage = onTick;
  return {
    start: (ms) => w.postMessage(ms),
    stop: () => { w.postMessage(0); w.terminate(); URL.revokeObjectURL(url); },
  };
}
