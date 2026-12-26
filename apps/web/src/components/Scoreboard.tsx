import { Bell, BellRing, Radio, RefreshCw, WifiOff } from 'lucide-react';
import { buildBallTag, type BallRecord, type InningsSummaryRecord, type ScoreboardSnapshot } from '@krikbuzz/shared';
import type { ConnectionState } from '../hooks/useMatchSocket';

interface Props {
  scoreboard: ScoreboardSnapshot | null;
  lastBall: BallRecord | undefined;
  recentBalls: BallRecord[];
  summaries: InningsSummaryRecord[];
  connection: ConnectionState;
  pushEnabled: boolean;
  pushAvailable: boolean;
  onEnablePush: () => void;
}

function teamInitials(name: string): string {
  const words = name.trim().split(/\s+/);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

function teamBadgeClass(name: string): string {
  if (/blue|mumbai/i.test(name)) return 'bg-sky-500/20 text-sky-300 border-sky-400/35';
  if (/red|bengaluru/i.test(name)) return 'bg-rose-500/20 text-rose-300 border-rose-400/35';
  return 'bg-turf-500/20 text-turf-300 border-turf-400/35';
}

function overPillStyle(ball: BallRecord): string {
  if (ball.isWicket) return 'bg-rose-500 text-white border-rose-400';
  if (ball.runsOffBat === 6) return 'bg-indigo-500 text-white border-indigo-400';
  if (ball.runsOffBat === 4) return 'bg-turf-500 text-slate-950 border-turf-400';
  if (ball.extraType === 'wd' || ball.extraType === 'nb') return 'bg-amber-400 text-slate-950 border-amber-300';
  if (ball.totalRuns === 0) return 'bg-slate-800 text-slate-300 border-slate-700';
  return 'bg-sky-500/15 text-sky-200 border-sky-400/30';
}

export function Scoreboard({
  scoreboard,
  lastBall,
  recentBalls,
  summaries,
  connection,
  pushEnabled,
  pushAvailable,
  onEnablePush,
}: Props) {
  const statusBadge = {
    live: { label: 'LIVE', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40', icon: <Radio className="w-3.5 h-3.5 animate-pulse" /> },
    connecting: { label: 'CONNECTING', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30', icon: <RefreshCw className="w-3.5 h-3.5 animate-spin" /> },
    reconnecting: { label: 'CATCHING UP', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40', icon: <RefreshCw className="w-3.5 h-3.5 animate-spin" /> },
    offline: { label: 'OFFLINE', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40', icon: <WifiOff className="w-3.5 h-3.5" /> },
  }[connection];

  if (!scoreboard) {
    return (
      <section className="rounded-2xl bg-pitch-900 border border-slate-800 p-6 animate-pulse" aria-busy="true">
        <div className="h-5 w-32 bg-slate-800 rounded-full mb-4" />
        <div className="h-12 w-56 bg-slate-800 rounded-lg mb-3" />
        <div className="h-4 w-72 bg-slate-800 rounded" />
      </section>
    );
  }

  // Chronological balls from the active/most recent over of the current innings
  const activeOverBalls = recentBalls
    .filter((b) => b.innings === scoreboard.innings)
    .slice(0, 6)
    .reverse();

  const chasePct =
    scoreboard.target && scoreboard.target > 0
      ? Math.min(100, Math.round((scoreboard.runs / scoreboard.target) * 100))
      : null;

  return (
    <section
      className="relative overflow-hidden rounded-2xl bg-pitch-900 border border-slate-800 shadow-xl shadow-black/30"
      aria-label="Live scoreboard"
    >
      {/* Subtle broadcast accent bar */}
      <div className="h-1 w-full bg-gradient-to-r from-turf-500 via-sky-400 to-indigo-500 opacity-85" />

      <div className="p-5 sm:p-6">
        {/* Top Metadata Row */}
        <div className="flex items-center justify-between gap-3 mb-5">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold tracking-wider border ${statusBadge.cls}`}>
              {statusBadge.icon}
              {statusBadge.label}
            </span>
            <span className="text-xs font-medium text-slate-300 bg-pitch-850 border border-slate-800 px-2.5 py-1 rounded-full">
              T{scoreboard.oversLimit} · Innings {scoreboard.innings}
            </span>
            {scoreboard.cycle > 1 && (
              <span className="text-[11px] text-slate-500 font-mono">
                Match #{scoreboard.cycle}
              </span>
            )}
          </div>

          {pushAvailable && (
            <button
              type="button"
              onClick={onEnablePush}
              disabled={pushEnabled}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-pitch-850 hover:bg-pitch-800 border border-slate-700/70 text-slate-200 disabled:text-turf-400 transition shrink-0"
              aria-label={pushEnabled ? 'Wicket alerts enabled' : 'Enable wicket push notifications'}
            >
              {pushEnabled ? <BellRing className="w-3.5 h-3.5" /> : <Bell className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{pushEnabled ? 'Alerts on' : 'Wicket alerts'}</span>
            </button>
          )}
        </div>

        {/* Main Score Row */}
        <div aria-live="polite" aria-atomic="true" className="flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="flex items-center gap-4 min-w-0">
            <div
              className={`w-14 h-14 sm:w-16 sm:h-16 rounded-2xl border flex items-center justify-center font-extrabold text-lg sm:text-xl tracking-tight shrink-0 ${teamBadgeClass(scoreboard.battingTeam)}`}
              aria-hidden="true"
            >
              {teamInitials(scoreboard.battingTeam)}
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-slate-300">
                <span className="truncate">{scoreboard.battingTeam}</span>
                <span className="text-slate-600 font-normal">vs</span>
                <span className="text-slate-400 font-medium truncate">{scoreboard.bowlingTeam}</span>
              </div>
              <div className="flex items-baseline gap-3 mt-1">
                <span className="text-4xl sm:text-5xl font-extrabold tracking-tight tabular-nums text-white leading-none">
                  {scoreboard.runs}/{scoreboard.wickets}
                </span>
                <span className="text-base sm:text-xl font-semibold font-mono tabular-nums text-slate-400">
                  ({scoreboard.overs} / {scoreboard.oversLimit}.0)
                </span>
              </div>
              {scoreboard.innings1Summary && scoreboard.innings === 2 && (
                <p className="text-xs text-slate-400 mt-1.5">
                  {scoreboard.bowlingTeam} posted{' '}
                  <span className="text-slate-200 font-semibold font-mono tabular-nums">
                    {scoreboard.innings1Summary.runs}/{scoreboard.innings1Summary.wickets}
                  </span>{' '}
                  ({scoreboard.innings1Summary.overs} ov)
                </p>
              )}
            </div>
          </div>

          {/* Right Metric Cards */}
          <div className="grid grid-cols-2 sm:flex items-stretch gap-2.5 shrink-0">
            <div className="px-4 py-2.5 rounded-xl bg-pitch-850 border border-slate-800 min-w-[96px]">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">CRR</div>
              <div className="text-xl font-bold font-mono tabular-nums text-turf-400 mt-0.5">
                {scoreboard.runRate.toFixed(2)}
              </div>
            </div>

            {scoreboard.target !== null && scoreboard.requiredRuns !== null && scoreboard.status !== 'completed' ? (
              <div className="px-4 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 min-w-[140px]">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                  Target {scoreboard.target}
                </div>
                <div className="text-sm font-bold tabular-nums text-amber-100 mt-1">
                  Need {scoreboard.requiredRuns} runs
                </div>
                <div className="text-[11px] font-mono text-amber-300/90">
                  RRR {scoreboard.requiredRunRate?.toFixed(2) ?? '—'}
                </div>
              </div>
            ) : (
              <div className="px-4 py-2.5 rounded-xl bg-pitch-850 border border-slate-800 min-w-[110px]">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Projected</div>
                <div className="text-xl font-bold font-mono tabular-nums text-slate-100 mt-0.5">
                  {scoreboard.legalBalls > 0 ? Math.round(scoreboard.runRate * scoreboard.oversLimit) : '—'}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 2nd Innings Chase Progress Bar */}
        {chasePct !== null && scoreboard.status !== 'completed' && (
          <div className="mt-4">
            <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1.5">
              <span>Chase progress</span>
              <span className="font-mono text-slate-200">{chasePct}%</span>
            </div>
            <div className="h-2 rounded-full bg-pitch-950 border border-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-turf-500 to-sky-400 transition-all duration-500"
                style={{ width: `${chasePct}%` }}
              />
            </div>
          </div>
        )}

        {scoreboard.resultText && (
          <div className="mt-4 px-4 py-2.5 rounded-xl bg-turf-500/15 border border-turf-500/35 text-sm font-semibold text-turf-200">
            {scoreboard.resultText} — next match starting shortly.
          </div>
        )}

        {/* Active Players & Last 6 Balls Strip */}
        {(lastBall || activeOverBalls.length > 0) && (
          <div className="mt-5 pt-4 border-t border-slate-800/90 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {lastBall && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                <div className="inline-flex items-center gap-1.5">
                  <span className="text-slate-500 uppercase text-[10px] font-semibold tracking-wider">Bat</span>
                  <span className="font-semibold text-white">{lastBall.batter}</span>
                </div>
                <span className="text-slate-700 hidden sm:inline">|</span>
                <div className="inline-flex items-center gap-1.5">
                  <span className="text-slate-500 uppercase text-[10px] font-semibold tracking-wider">Bowl</span>
                  <span className="font-semibold text-slate-200">{lastBall.bowler}</span>
                </div>
              </div>
            )}

            {activeOverBalls.length > 0 && (
              <div className="flex items-center gap-1.5" aria-label="Last 6 deliveries">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mr-1">
                  Recent
                </span>
                {activeOverBalls.map((b) => {
                  const tag = buildBallTag(b);
                  return (
                    <span
                      key={b.seq}
                      title={`${b.bowler} to ${b.batter}: ${tag}`}
                      className={`w-7 h-7 rounded-full border flex items-center justify-center font-mono font-bold text-[11px] transition ${overPillStyle(b)}`}
                    >
                      {tag}
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* G2: Innings summary highlights */}
        {summaries.length > 0 && (
          <div className="mt-4 pt-4 border-t border-slate-800 space-y-2">
            {summaries.slice(-1).map((sum) => (
              <div key={sum.id} className="rounded-xl bg-pitch-850/80 border border-slate-800 p-4">
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="font-semibold text-white">
                    Innings {sum.innings} Highlights · {sum.battingTeam} ({sum.scoreText})
                  </span>
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-turf-400 bg-turf-500/10 px-2 py-0.5 rounded-full">
                    {sum.source === 'ai' ? 'AI Summary' : 'Summary'}
                  </span>
                </div>
                <ul className="space-y-1.5 text-xs text-slate-300 list-disc list-inside leading-relaxed">
                  {sum.highlights.map((h, i) => (
                    <li key={i}>{h}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
