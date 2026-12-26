import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { InningsScorecard } from '@krikbuzz/shared';

interface Props {
  card: InningsScorecard;
  title?: string;
  defaultOpen?: boolean;
}

export function InningsScorecardCard({ card, title = '1st Innings Scorecard', defaultOpen = true }: Props) {
  const [open, setOpen] = useState(defaultOpen);

  if (card.legalBalls === 0 && card.runs === 0 && card.battingCard.length === 0) {
    return null;
  }

  return (
    <section
      className="rounded-2xl bg-pitch-900 border border-slate-800 overflow-hidden shadow-sm"
      aria-label={`${title} — ${card.battingTeam}`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-pitch-850/60 transition text-left"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-turf-400">
              {title}
            </span>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 mt-0.5">
            <span className="text-sm sm:text-base font-bold text-white">{card.battingTeam}</span>
            <span className="text-base sm:text-lg font-bold font-mono tabular-nums text-white">
              {card.runs}/{card.wickets}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              ({card.overs} ov · RR {card.runRate.toFixed(2)})
            </span>
          </div>
        </div>
        <span className="p-1.5 rounded-lg bg-pitch-850 border border-slate-800 text-slate-400 shrink-0">
          {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </span>
      </button>

      {open && (
        <div className="border-t border-slate-800 p-4 sm:p-5 space-y-5">
          {/* Batting Card */}
          <div>
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Batting
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead>
                  <tr className="text-[11px] text-slate-400 border-b border-slate-800">
                    <th className="text-left py-1.5 font-medium">Batter</th>
                    <th className="text-right py-1.5 font-medium">R</th>
                    <th className="text-right py-1.5 font-medium">B</th>
                    <th className="text-right py-1.5 font-medium hidden sm:table-cell">4s</th>
                    <th className="text-right py-1.5 font-medium hidden sm:table-cell">6s</th>
                    <th className="text-right py-1.5 font-medium">SR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {card.battingCard.map((b) => (
                    <tr key={b.name} className="text-slate-200">
                      <td className="py-2 pr-3">
                        <div className="font-medium text-white">
                          {b.name}
                          {!b.isOut && <span className="text-turf-400 ml-0.5">*</span>}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {b.isOut ? b.dismissal ?? 'out' : 'not out'}
                        </div>
                      </td>
                      <td className="py-2 text-right font-mono font-bold tabular-nums text-white">{b.runs}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-400">{b.balls}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-400 hidden sm:table-cell">{b.fours}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-400 hidden sm:table-cell">{b.sixes}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-300">{b.strikeRate.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between text-xs text-slate-400 pt-2.5 mt-1 border-t border-slate-800/70">
              <span>Extras: <span className="font-mono text-slate-200">{card.extras}</span></span>
              <span>
                Total: <span className="font-mono font-semibold text-white">{card.runs}/{card.wickets}</span> ({card.overs} ov)
              </span>
            </div>
          </div>

          {/* Bowling Card */}
          <div>
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Bowling ({card.bowlingTeam})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead>
                  <tr className="text-[11px] text-slate-400 border-b border-slate-800">
                    <th className="text-left py-1.5 font-medium">Bowler</th>
                    <th className="text-right py-1.5 font-medium">O</th>
                    <th className="text-right py-1.5 font-medium">R</th>
                    <th className="text-right py-1.5 font-medium">W</th>
                    <th className="text-right py-1.5 font-medium">Econ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {card.bowlingCard.map((bw) => (
                    <tr key={bw.name} className="text-slate-200">
                      <td className="py-2 pr-3 font-medium text-white">{bw.name}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-400">{bw.overs}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-200">{bw.runs}</td>
                      <td className="py-2 text-right font-mono font-bold tabular-nums text-turf-400">{bw.wickets}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-300">{bw.economy.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Fall of Wickets */}
          <div>
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Fall of Wickets
            </h3>
            {card.fallOfWickets.length === 0 ? (
              <p className="text-xs text-slate-500">No wickets fell in this innings.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {card.fallOfWickets.map((fow) => (
                  <span
                    key={`${fow.wicketNumber}-${fow.batter}`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-pitch-850 border border-slate-800 text-xs text-slate-200"
                  >
                    <span className="font-mono font-bold text-rose-400">{fow.score}</span>
                    <span className="font-medium text-white">{fow.batter}</span>
                    <span className="font-mono text-[11px] text-slate-400">({fow.overs})</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
