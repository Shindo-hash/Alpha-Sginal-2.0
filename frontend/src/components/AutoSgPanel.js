import { useEffect, useRef } from "react";
import { toast } from "sonner";

// Modo sem gale automático (Bac Bo): o servidor acompanha os últimos sinais
// de cada estratégia e decide se a entrada é de primeira ou só no G1.

const colorName = (signal, labels) => (signal === "Player" ? labels.player : labels.banker);
const otherName = (signal, labels) => (signal === "Player" ? labels.banker : labels.player);

// Aviso de G1: a estratégia escolhida deu sinal, mas ela está acertando no G1.
export function AutoSgPrep({ pre, labels, soundEnabled, playSound }) {
  const lastRef = useRef(null);
  useEffect(() => {
    const key = pre ? `${pre.strategy}_${pre.signal}_${pre.note}` : null;
    if (key && key !== lastRef.current && soundEnabled) playSound("notification");
    lastRef.current = key;
  }, [pre, soundEnabled, playSound]);

  return (
    <div className="glass rounded-lg p-6 border-2 border-yellow-500/60 text-center" data-testid="auto-sg-prep">
      <p className="text-xs text-muted-foreground uppercase mb-2">Prepare o G1 — não entre agora</p>
      <h2 className="text-2xl font-heading font-bold uppercase text-yellow-400">
        Se der {otherName(pre.signal, labels)}
      </h2>
      <p className="text-lg mt-1">
        entre <b>{colorName(pre.signal, labels)}</b> na próxima rodada
      </p>
      <p className="text-xs text-muted-foreground mt-3">{pre.note} — por isso o app manda só a entrada do G1.</p>
      <p className="text-xs text-muted-foreground mt-1">
        Se der {colorName(pre.signal, labels)} ou {labels.tie}, não tem entrada.
      </p>
    </div>
  );
}

// Quantos sinais recentes o modo compara. 10 é o recomendado.
export function AutoSgWindowPicker({ value, options = [5, 10], onChange }) {
  return (
    <div className="glass rounded p-3 mb-3" data-testid="auto-sg-window">
      <p className="text-sm font-medium mb-2">Quantos sinais ele compara</p>
      <div className="flex gap-2">
        {options.map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => n !== value && onChange(n)}
            className={`flex-1 rounded px-3 py-2 text-sm border ${
              n === value ? "border-player bg-player/20 text-player font-bold" : "border-white/20 text-muted-foreground"
            }`}
          >
            {n} sinais{n === 10 ? " (recomendado)" : ""}
          </button>
        ))}
      </div>
      <p className={`text-xs mt-2 ${value === 10 ? "text-muted-foreground" : "text-yellow-400"}`}>
        {value === 10
          ? "Com 10 ele só troca de estratégia quando a diferença é maior, e não sai correndo atrás de 1 ou 2 acertos de sorte."
          : "Atenção: com 5, um ou dois acertos de sorte já fazem ele trocar de estratégia e de modo. Com 10 é melhor pra você."}
      </p>
    </div>
  );
}

const pct = (w, n) => (n ? `${Math.round((w / n) * 100)}%` : "—");

export function AutoSgPanel({ status, stats, labels, soundEnabled, playSound }) {
  // Avisa quando o estudo termina e sempre que a escolha muda (estratégia ou modo)
  const lastRef = useRef(undefined);
  const ch = status ? status.choice || null : undefined;
  const key = ch === undefined ? undefined : ch ? `${ch.strategy}_${ch.mode}` : null;
  useEffect(() => {
    if (key === undefined) return;           // estado ainda não chegou
    const prev = lastRef.current;
    lastRef.current = key;
    if (key === prev) return;
    if (!key) {
      if (prev) toast.info("⏳ Estudando a mesa de novo — espere a análise terminar");
      return;
    }
    const onde = ch.mode === "direto" ? "de primeira" : "só no G1";
    const conta = `acertou ${ch.wins} dos últimos ${status.window}`;
    if (prev) toast.success(`🔄 Mudou: agora segue ${ch.name} ${onde} (${conta})`, { duration: 8000 });
    else toast.success(`✅ Análise pronta: vai seguir ${ch.name} ${onde} (${conta}). Os sinais começam agora.`, { duration: 10000 });
    if (soundEnabled && playSound) playSound("alert");
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!status) return null;
  const { rows = [], choice, window: win = 10 } = status;
  const line = (title, s) => {
    const n = s.wins + s.losses + s.ties;
    return (
      <div className="flex justify-between text-sm">
        <span>{title}</span>
        <span className="font-mono">
          {s.wins}✅ {s.losses}❌ {s.ties}🟡 <span className="text-muted-foreground">({pct(s.wins, n)} de {n})</span>
        </span>
      </div>
    );
  };
  return (
    <div className="glass rounded-lg p-4 space-y-3" data-testid="auto-sg-panel">
      <div>
        <p className="text-sm font-medium">Sem gale automático</p>
        <p className="text-xs text-muted-foreground">
          {choice
            ? <><span className="text-green-400 font-bold">✅ Análise pronta</span> — seguindo <b>{choice.name}</b> {choice.mode === "direto" ? "de primeira" : "no G1"} (acertou {choice.wins} dos últimos {win})</>
            : <><span className="text-yellow-400 font-bold">⏳ Estudando a mesa</span> — ainda sem entradas. Começa quando uma estratégia juntar {win} sinais</>}
        </p>
      </div>
      <table className="w-full text-xs">
        <thead>
          <tr className="text-muted-foreground">
            <th className="text-left font-normal">Últimos {win}</th>
            <th className="font-normal">Sinais</th>
            <th className="font-normal">De primeira</th>
            <th className="font-normal">No G1</th>
            <th className="font-normal">Perdeu</th>
            <th className="font-normal">Empate</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const on = choice && choice.strategy === r.strategy;
            const cell = (mode, v) => (
              <td className={`text-center font-mono ${on && choice.mode === mode ? "text-player font-bold" : ""}`}>{v}</td>
            );
            return (
              <tr key={r.strategy}>
                <td className={on ? "font-bold" : ""}>{r.name}</td>
                <td className="text-center font-mono">{r.signals}/{win}</td>
                {cell("direto", r.direto)}
                {cell("g1", r.g1)}
                <td className="text-center font-mono text-banker">{r.losses}</td>
                <td className="text-center font-mono text-tie">{r.ties}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-xs text-muted-foreground">
        "No G1" = errou a 1ª e acertou a 2ª. "Perdeu" = errou as duas. Somando tudo dá o número de sinais.
      </p>
      {stats && (
        <div className="space-y-1 border-t border-white/10 pt-2">
          <p className="text-xs text-muted-foreground uppercase">Placar real deste modo</p>
          {line("De primeira", stats.direto)}
          {line("Só no G1", stats.g1)}
          <p className="text-xs text-muted-foreground">
            {labels.tie} fica à parte: sem gale, ele não é vitória. Pra comparar, chutar uma cor acerta uns 44%.
          </p>
        </div>
      )}
    </div>
  );
}
