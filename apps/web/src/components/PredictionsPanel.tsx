import { useEffect, useState } from 'react';
import { CheckCircle2, Lock, Trophy } from 'lucide-react';
import type {
  LeaderboardEntry,
  PredictionBucket,
  PredictionRecord,
  ScoreboardSnapshot,
  UserPublic,
} from '@krikbuzz/shared';
import { ApiError, api } from '../api';

interface Props {
  matchId: string;
  scoreboard: ScoreboardSnapshot | null;
  leaderboard: LeaderboardEntry[];
  lastOverResult: { innings: number; over: number; actualRuns: number; winningBucket: string } | null;
  user: UserPublic | null;
  token: string | null;
  onRequestAuth: () => void;
}

const BUCKETS: Array<{ value: PredictionBucket; label: string; sub: string }> = [
  { value: '0-5', label: '0–5', sub: 'Tight over' },
  { value: '6-10', label: '6–10', sub: 'Balanced' },
  { value: '11+', label: '11+', sub: 'Big over!' },
];

export function PredictionsPanel({
  matchId,
  scoreboard,
  leaderboard,
  lastOverResult,
  user,
  token,
  onRequestAuth,
}: Props) {
  const [myPreds, setMyPreds] = useState<PredictionRecord[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!token) {
      setMyPreds([]);
      return;
    }
    api
      .getMyPredictions(matchId, token)
      .then((res) => setMyPreds(res.predictions))
      .catch(() => undefined);
  }, [matchId, token, lastOverResult]);

  const targetInnings = scoreboard?.nextPredictableInnings ?? 1;
  const targetOver = scoreboard?.nextPredictableOver ?? 1;
  const isFinalCompleted = scoreboard?.status === 'completed';

  const existingPick = myPreds.find(
    (p) => p.innings === targetInnings && p.over === targetOver && p.cycle === scoreboard?.cycle,
  );

  async function submit(bucket: PredictionBucket) {
    if (!token) {
      onRequestAuth();
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await api.submitPrediction(
        matchId,
        { innings: targetInnings, over: targetOver, bucket },
        token,
      );
      setMyPreds((prev) => [res.prediction, ...prev]);
      setFeedback({
        kind: 'ok',
        text: `Locked in ${bucket} for Innings ${targetInnings}, Over ${targetOver}!`,
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : 'Could not save prediction',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-pitch-900 border border-slate-800 p-5 shadow-sm">
        <div className="flex items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-sm font-semibold text-white">
              Predict Over {targetOver}{' '}
              <span className="text-slate-400 font-normal">(Innings {targetInnings})</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Exact match <span className="text-turf-400 font-semibold">10 pts</span> · Adjacent{' '}
              <span className="text-amber-300 font-semibold">3 pts</span>
            </p>
          </div>
          {existingPick && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-turf-500/10 text-turf-300 border border-turf-500/25">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Picked {existingPick.bucket}
            </span>
          )}
        </div>

        {isFinalCompleted ? (
          <div className="text-xs text-slate-400 flex items-center gap-2 py-2">
            <Lock className="w-4 h-4" />
            Match finished — predictions reopen when the next cycle begins.
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2.5">
            {BUCKETS.map((b) => {
              const selected = existingPick?.bucket === b.value;
              return (
                <button
                  key={b.value}
                  type="button"
                  disabled={submitting || Boolean(existingPick)}
                  onClick={() => submit(b.value)}
                  className={`rounded-xl py-3.5 px-3 border text-center transition ${
                    selected
                      ? 'bg-turf-500/15 border-turf-400 text-white'
                      : 'bg-pitch-850 border-slate-800 hover:border-turf-400/50 hover:bg-pitch-800 text-slate-100 disabled:opacity-50'
                  }`}
                >
                  <div className="font-mono font-bold text-lg tabular-nums">{b.label}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">{b.sub}</div>
                </button>
              );
            })}
          </div>
        )}

        {!user && (
          <p className="text-xs text-slate-400 mt-3.5">
            <button type="button" onClick={onRequestAuth} className="text-turf-400 hover:underline font-medium">
              Sign in
            </button>{' '}
            to lock in predictions and climb the leaderboard.
          </p>
        )}

        {feedback && (
          <div
            role="status"
            className={`mt-3.5 text-xs px-3 py-2 rounded-lg border ${
              feedback.kind === 'ok'
                ? 'bg-turf-500/10 border-turf-500/25 text-turf-300'
                : 'bg-rose-500/10 border-rose-500/25 text-rose-300'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {lastOverResult && (
          <div className="mt-3.5 text-xs text-slate-300 bg-pitch-850 rounded-lg px-3.5 py-2.5 border border-slate-800">
            Last scored: Inn {lastOverResult.innings}, Over {lastOverResult.over} had{' '}
            <span className="font-mono font-semibold text-white">{lastOverResult.actualRuns} runs</span>{' '}
            → winning bucket <span className="font-mono font-semibold text-turf-400">{lastOverResult.winningBucket}</span>
          </div>
        )}
      </section>

      <section className="rounded-2xl bg-pitch-900 border border-slate-800 p-5 shadow-sm" aria-label="Leaderboard">
        <h2 className="text-sm font-semibold text-white flex items-center gap-2 mb-3.5">
          <Trophy className="w-4 h-4 text-amber-400" />
          Live Leaderboard
        </h2>

        {leaderboard.length === 0 ? (
          <p className="text-xs text-slate-400 py-4 text-center">
            No predictions scored yet. Make your pick for Over {targetOver}!
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-slate-400 border-b border-slate-800">
                  <th className="text-left py-2 font-medium w-10">#</th>
                  <th className="text-left py-2 font-medium">Fan</th>
                  <th className="text-right py-2 font-medium">Exact</th>
                  <th className="text-right py-2 font-medium">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {leaderboard.map((entry) => {
                  const medalCls =
                    entry.rank === 1
                      ? 'bg-amber-400/20 text-amber-300 border-amber-400/40'
                      : entry.rank === 2
                        ? 'bg-slate-300/15 text-slate-200 border-slate-400/35'
                        : entry.rank === 3
                          ? 'bg-orange-500/20 text-orange-300 border-orange-400/35'
                          : 'bg-pitch-850 text-slate-400 border-slate-800';
                  return (
                    <tr
                      key={entry.userId}
                      className={
                        entry.userId === user?.id ? 'bg-turf-500/10 text-white' : 'text-slate-200'
                      }
                    >
                      <td className="py-2.5">
                        <span className={`inline-flex w-6 h-6 items-center justify-center rounded-full border text-[11px] font-bold font-mono ${medalCls}`}>
                          {entry.rank}
                        </span>
                      </td>
                      <td className="py-2.5 font-medium truncate max-w-[180px]">{entry.name}</td>
                      <td className="py-2.5 text-right font-mono text-xs text-slate-400 tabular-nums">{entry.exactHits}</td>
                      <td className="py-2.5 text-right font-mono font-bold text-turf-400 tabular-nums">{entry.points}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
