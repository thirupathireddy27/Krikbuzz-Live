import { Radio } from "lucide-react";
import type { Ball } from "../types";

function ballLabel(ball: Ball): string {
  if (ball.isWicket) return "W";
  if (ball.extraType === "WIDE") return "WD";
  if (ball.extraType === "NO_BALL") return "NB";
  if (ball.extraType === "BYE") return "B";
  if (ball.extraType === "LEG_BYE") return "LB";
  return String(ball.totalRuns);
}

function labelStyle(ball: Ball): string {
  if (ball.isWicket) return "border-red-400/30 bg-red-400 text-white";
  if (ball.totalRuns === 6)
    return "border-violet-400/30 bg-violet-400 text-navy-950";
  if (ball.totalRuns === 4)
    return "border-cyan-300/30 bg-cyan-300 text-navy-950";
  if (ball.totalRuns >= 1)
    return "border-emerald-400/30 bg-emerald-400/15 text-emerald-300";
  if (ball.extraType !== "NONE")
    return "border-amber-300/30 bg-amber-300/15 text-amber-200";
  return "border-white/10 bg-white/5 text-slate-300";
}

export function BallFeed({
  balls,
  commentary,
  connected,
  reconnecting,
  cached = false
}: {
  balls: Ball[];
  commentary: Record<number, string>;
  connected: boolean;
  reconnecting: boolean;
  cached?: boolean;
}) {
  return (
    <section
      className="panel rounded-3xl p-5"
      aria-label="Ball-by-ball commentary"
    >
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-black">Ball by ball</h2>
        <span
          className={`flex items-center gap-1.5 text-xs font-bold ${cached ? "text-amber-300" : connected ? "text-emerald-400" : "text-slate-500"}`}
        >
          <Radio size={13} />
          {cached
            ? "Cached"
            : reconnecting
              ? "Reconnecting"
              : connected
                ? "Live"
                : "Offline"}
        </span>
      </div>

      {balls.length === 0 ? (
        <p className="rounded-2xl bg-navy-950/40 py-10 text-center text-sm text-slate-500">
          Waiting for the next delivery
        </p>
      ) : (
        <div className="max-h-[430px] space-y-2 overflow-y-auto pr-1">
          {balls.map((ball) => (
            <article
              key={ball.id}
              className="flex items-start gap-3 rounded-2xl border border-white/5 bg-navy-950/35 p-3"
            >
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border text-sm font-black ${labelStyle(ball)}`}
                aria-label={`${ballLabel(ball)} runs or wicket`}
              >
                {ballLabel(ball)}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-500">
                  {ball.overNumber}.{ball.ballNumber} · seq {ball.seq}
                </p>
                <p className="mt-1 text-sm font-semibold leading-5">
                  {commentary[ball.seq] ??
                    ball.commentary ??
                    `${ball.bowler} to ${ball.batsman}: ${ball.totalRuns} run${ball.totalRuns === 1 ? "" : "s"}`}
                </p>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
