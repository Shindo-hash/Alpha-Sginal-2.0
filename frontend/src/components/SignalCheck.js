import { memo } from "react";
import { ShieldCheck, ShieldAlert, Download } from "lucide-react";
import { loadRounds, countRounds, findEdge, MIN_SAMPLE } from "../lib/edge";

function download(game, rounds) {
  const url = URL.createObjectURL(new Blob([rounds], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `alphasignal-${game}-${new Date().toISOString().slice(0, 10)}.txt`;
  link.click();
  URL.revokeObjectURL(url);
}

// Confirma (ou não) o sinal com os resultados reais gravados neste navegador.
// `version` muda a cada resultado, pra refazer a conta só quando precisa.
function SignalCheck({ game, signal, labels, version }) {
  const rounds = loadRounds(game);
  const total = countRounds(rounds);
  const edge = findEdge(rounds);
  const side = edge && labels[edge.side.toLowerCase()];
  const confirmed = !!edge && !!signal && signal.signal === edge.side;

  let title, text;
  if (total < MIN_SAMPLE) {
    title = "Juntando resultados da mesa";
    text = `${total} de ${MIN_SAMPLE} rodadas pra começar a conferir.`;
  } else if (!edge) {
    title = signal ? "Sinal não confirmado" : "Sem vantagem na mesa";
    text = `Em ${total} rodadas, nenhum lado provou vantagem. O mais seguro é não entrar.`;
  } else {
    title = confirmed ? "Sinal confirmado" : signal ? "Sinal não confirmado" : `Mesa puxando ${side}`;
    text = `Nesta situação, ${side} saiu em ${(edge.rate * 100).toFixed(1)}% de ${edge.n} vezes (sem contar empates).`;
  }
  const Icon = confirmed ? ShieldCheck : ShieldAlert;

  return (
    <div className={`glass rounded-lg p-3 flex items-start gap-3 ${confirmed ? "border border-player/50" : ""}`} data-testid="signal-check" data-version={version}>
      <Icon className={`w-5 h-5 mt-0.5 shrink-0 ${confirmed ? "text-player" : "text-muted-foreground"}`} />
      <div className="flex-1">
        <p className="text-sm font-medium text-white">{title}</p>
        <p className="text-xs text-muted-foreground">{text}</p>
      </div>
      {total > 0 && (
        <button
          type="button"
          onClick={() => download(game, rounds)}
          title="Baixar os resultados gravados"
          aria-label="Baixar os resultados gravados"
          className="text-muted-foreground hover:text-white"
        >
          <Download className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

export default memo(SignalCheck);
