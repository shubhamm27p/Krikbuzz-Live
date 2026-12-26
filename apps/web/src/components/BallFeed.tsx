import { buildBallTag, type BallRecord } from '@krikbuzz/shared';
import { Sparkles } from 'lucide-react';

interface Props {
  balls: BallRecord[];
  loading: boolean;
}

function badgeStyle(ball: BallRecord): string {
  if (ball.isWicket) return 'bg-rose-500 text-white';
  if (ball.runsOffBat === 6) return 'bg-indigo-500 text-white';
  if (ball.runsOffBat === 4) return 'bg-turf-500 text-slate-950';
  if (ball.extraType === 'wd' || ball.extraType === 'nb') return 'bg-amber-400 text-slate-950';
  if (ball.totalRuns === 0) return 'bg-slate-800 text-slate-300';
  return 'bg-sky-500/15 text-sky-300 border border-sky-500/30';
}

export function BallFeed({ balls, loading }: Props) {
  if (loading && balls.length === 0) {
    return (
      <div className="space-y-2.5" aria-busy="true">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-[72px] rounded-xl bg-pitch-900 border border-slate-800 animate-pulse" />
        ))}
      </div>
    );
  }

  if (balls.length === 0) {
    return (
      <div className="rounded-xl bg-pitch-900 border border-slate-800 p-8 text-center text-sm text-slate-400">
        Waiting for the first delivery of the match…
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-pitch-900 border border-slate-800 divide-y divide-slate-800/80 overflow-hidden" role="feed" aria-label="Ball by ball commentary">
      {balls.map((ball) => {
        const tag = buildBallTag(ball);
        const overLabel = `${ball.over - 1}.${ball.ballInOver}`;
        return (
          <article
            key={ball.seq}
            className="animate-ball-pop px-4 py-3.5 hover:bg-pitch-850/60 transition"
          >
            <div className="flex items-start gap-3.5">
              <div className="flex flex-col items-center shrink-0 w-10">
                <span
                  className={`w-9 h-9 rounded-full flex items-center justify-center font-mono font-bold text-xs ${badgeStyle(ball)}`}
                  aria-label={`Ball result ${tag}`}
                >
                  {tag}
                </span>
                <span className="font-mono text-[11px] text-slate-500 mt-1 tabular-nums">{overLabel}</span>
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-100 truncate">
                    {ball.bowler} to {ball.batter}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    {ball.commentarySource === 'ai' && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-turf-500/10 text-turf-400">
                        AI
                      </span>
                    )}
                    <span className="font-mono text-[11px] font-medium text-slate-400 tabular-nums">
                      {ball.scoreAfter}
                    </span>
                  </div>
                </div>

                {ball.commentary ? (
                  <p className="text-sm text-slate-300 mt-1 leading-relaxed">{ball.commentary}</p>
                ) : (
                  <p className="text-xs text-slate-500 mt-1 italic flex items-center gap-1.5">
                    <Sparkles className="w-3 h-3 animate-pulse text-turf-400/70" />
                    Generating commentary…
                  </p>
                )}
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
