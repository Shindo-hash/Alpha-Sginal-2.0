import { useState, useRef, useEffect, useCallback } from "react";
import { toast } from "sonner";
import { Monitor, Square } from "lucide-react";
import { Button } from "./ui/button";
import api from "../lib/api";
import { createEngine } from "../lib/captureEngine";
import { createFootballEngine } from "../lib/footballEngine";
import { recordEvent } from "../lib/edge";
import { readTotalNumber, stopOcr } from "../lib/ocr";
import templates from "../lib/gridTemplates.json";

const TICK_MS = 400;
const STALL_MS = 180000; // sem resultado por esse tempo = mesa parada ou sessão caída

// Timer num Web Worker: abas em segundo plano seguram setInterval da página
// (1x/segundo ou pior); o timer do worker não sofre isso.
function createTicker(onTick) {
  const code = `let id; onmessage = (e) => { clearInterval(id); if (e.data) id = setInterval(() => postMessage(1), e.data); };`;
  const url = URL.createObjectURL(new Blob([code], { type: "application/javascript" }));
  const w = new Worker(url);
  w.onmessage = onTick;
  return {
    start: (ms) => w.postMessage(ms),
    stop: () => { w.postMessage(0); w.terminate(); URL.revokeObjectURL(url); },
  };
}

// Compartilha a tela/janela do jogo e manda os resultados lidos pro backend.
// apiBase = `${API}${apiPrefix}`; labels = nomes dos resultados na tela.
export default function CapturePanel({ apiBase, football = false, labels, onAlert }) {
  const [status, setStatus] = useState("idle"); // idle | running | covered | lost
  const [info, setInfo] = useState("");
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const tickerRef = useRef(null);
  const engineRef = useRef(null);
  const busyRef = useRef(false);
  const lastResultRef = useRef(0);  // último resultado (ou último aviso)
  const [stalled, setStalled] = useState(false);

  const stop = useCallback(() => {
    if (tickerRef.current) { tickerRef.current.stop(); tickerRef.current = null; }
    if (streamRef.current) { streamRef.current.getTracks().forEach((t) => t.stop()); streamRef.current = null; }
    if (videoRef.current) videoRef.current.srcObject = null;
    engineRef.current = null;
    stopOcr();
    setStatus("idle");
    setInfo("");
    setStalled(false);
  }, []);

  useEffect(() => stop, [stop]);

  const handleEvent = useCallback(async (ev) => {
    if (football) recordEvent("fs", ev);
    if (ev.type === "result" || ev.type === "history") {
      lastResultRef.current = performance.now();
      setStalled(false);
    }
    const name = ev.winner && labels[ev.winner.toLowerCase()];
    const score = ev.player || ev.banker ? ` (${ev.player} x ${ev.banker})` : "";
    try {
      if (ev.type === "history") {
        await api.post(`${apiBase}/historico`, { resultados: ev.resultados });
        setInfo(`Histórico carregado (${ev.resultados.length} resultados)`);
      } else if (ev.type === "mirror") {
        await api.post(`${apiBase}/historico/espelhar`, { resultados: ev.resultados });
      } else if (ev.type === "result") {
        await api.post(`${apiBase}/resultado`, { winner: ev.winner, player: ev.player, banker: ev.banker, more: !!ev.more, size: ev.size });
        if (ev.doubtful) toast.warning(`Resultado lido sem o total (${ev.reason}). Entrou só a cor.`);
        setInfo(`Último: ${name}${score}`);
      } else if (ev.type === "undo") {
        const { data } = await api.post(`${apiBase}/resultado/desfazer`, { winner: ev.winner, player: ev.player, banker: ev.banker });
        if (data.success) {
          toast.warning(`Rodada desfeita: ${name}${score} — ${ev.reason}.`);
          setInfo(`Desfeita: ${name}${score}`);
        }
      } else if (ev.type === "status") {
        if (ev.status === "lost") {
          setStatus("lost");
          toast.error("Grade não encontrada — deixe o jogo visível e feche avisos na frente da grade.");
        } else if (ev.status === "covered") {
          setStatus("covered");
          toast.info("Grade coberta — lendo os resultados pelo centro da mesa.");
        } else {
          setStatus("running");
          toast.success("Grade encontrada de novo. Leitura retomada.");
        }
      }
    } catch (e) {
      toast.error("Falha ao enviar resultado pro servidor.");
    }
  }, [apiBase, football, labels]);

  const tick = useCallback(async () => {
    if (busyRef.current || !engineRef.current) return;
    if (performance.now() - lastResultRef.current > STALL_MS) {
      lastResultRef.current = performance.now(); // avisa de novo se continuar parada
      setStalled(true);
      toast.error("Mesa parada há 3 minutos. Confira a guia do jogo: pode ter caído por inatividade.", { duration: 30000 });
      if (onAlert) onAlert();
    }
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.readyState < 2 || !video.videoWidth) return;
    busyRef.current = true;
    try {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(video, 0, 0);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const events = await engineRef.current.step(img, performance.now());
      for (const ev of events) await handleEvent(ev);
    } catch (e) {
      console.error("[captura]", e);
    } finally {
      busyRef.current = false;
    }
  }, [handleEvent, onAlert]);

  const tickRef = useRef(tick); // o timer usa sempre a versão atual
  useEffect(() => { tickRef.current = tick; }, [tick]);

  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false });
      streamRef.current = stream;
      stream.getVideoTracks()[0].addEventListener("ended", () => {
        toast.info("Compartilhamento encerrado.");
        stop();
      });
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      setStatus("running");
      setInfo("Procurando a grade...");
      // Limpa o que sobrou de antes: na tela só fica o que esta captura ler.
      await api.post(`${apiBase}/historico`, { resultados: [] }).catch(() => {});
      if (streamRef.current !== stream) return; // parou enquanto limpava
      engineRef.current = football ? createFootballEngine() : createEngine({ templates, readNumber: readTotalNumber });
      lastResultRef.current = performance.now();
      tickerRef.current = createTicker(() => tickRef.current());
      tickerRef.current.start(TICK_MS);
    } catch (e) {
      if (e && e.name !== "NotAllowedError") toast.error("Não consegui iniciar o compartilhamento.");
    }
  };

  const running = status !== "idle";

  return (
    <div className="glass rounded-lg border border-white/10 p-3 flex items-center gap-3 flex-wrap" data-testid="capture-panel">
      <video ref={videoRef} muted playsInline className="hidden" />
      <canvas ref={canvasRef} className="hidden" />
      {running ? (
        <Button size="sm" variant="ghost" onClick={stop} className="text-banker flex items-center gap-1" data-testid="capture-stop">
          <Square className="w-4 h-4" /> Parar captura
        </Button>
      ) : (
        <Button size="sm" onClick={start} className="flex items-center gap-1" data-testid="capture-start">
          <Monitor className="w-4 h-4" /> Compartilhar tela do jogo
        </Button>
      )}
      <span className={`text-xs ${status === "lost" || stalled ? "text-tie" : "text-muted-foreground"}`}>
        {stalled && "Mesa parada — confira a guia do jogo"}
        {!stalled && status === "idle" && "Captura desligada"}
        {!stalled && status === "running" && (info || "Lendo...")}
        {!stalled && status === "covered" && `Grade coberta — lendo pelo centro${info ? ` · ${info}` : ""}`}
        {!stalled && status === "lost" && "Grade não encontrada — feche o aviso que está na frente dela"}
      </span>
    </div>
  );
}
