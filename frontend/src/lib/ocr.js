// ocr.js — lê os totais grandes ("5", "9", "12") com tesseract.js.
// A biblioteca só é baixada quando a captura começa (import dinâmico).

let workerPromise = null;

async function getWorker() {
  if (!workerPromise) {
    workerPromise = import("tesseract.js").then((T) => T.createWorker("eng"));
  }
  return workerPromise;
}

function toCanvas(img) {
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  canvas.getContext("2d").putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
  return canvas;
}

// Mesmo dígito pode falhar numa configuração e passar em outra (testado nos
// prints: "5" só sai com whitelist, "9" só sem). Tenta as duas, na ordem.
const ATTEMPTS = [
  { tessedit_pageseg_mode: "8", tessedit_char_whitelist: "0123456789" },
  { tessedit_pageseg_mode: "10", tessedit_char_whitelist: "" },
  { tessedit_pageseg_mode: "7", tessedit_char_whitelist: "0123456789" },
];

// img = {data, width, height} já preparado por prepareForOcr. Devolve 2..12 ou null.
export async function readTotalNumber(img) {
  const worker = await getWorker();
  const canvas = toCanvas(img);
  for (const params of ATTEMPTS) {
    await worker.setParameters(params);
    const { data } = await worker.recognize(canvas);
    const digits = (data.text || "").replace(/\D/g, "");
    const n = parseInt(digits, 10);
    if (digits && n >= 2 && n <= 12) return n;
  }
  return null;
}

export async function stopOcr() {
  if (!workerPromise) return;
  try {
    const w = await workerPromise;
    await w.terminate();
  } catch (e) {}
  workerPromise = null;
}
