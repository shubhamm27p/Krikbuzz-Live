import type { MatchRecord, PredictionBucket } from './types.js';

export const PREDICTION_BUCKETS: readonly PredictionBucket[] = ['0-5', '6-10', '11+'] as const;

export function bucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predicted: PredictionBucket, actualBucket: PredictionBucket): number {
  const predIdx = PREDICTION_BUCKETS.indexOf(predicted);
  const actIdx = PREDICTION_BUCKETS.indexOf(actualBucket);
  if (predIdx === -1 || actIdx === -1) return 0;
  const diff = Math.abs(predIdx - actIdx);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export function isOverLockedForPrediction(
  match: Pick<MatchRecord, 'status' | 'currentInnings' | 'currentOver' | 'legalBallsInOver' | 'oversLimit'>,
  innings: number,
  over: number,
): { locked: boolean; reason?: string } {
  if (innings < 1 || innings > 2) {
    return { locked: true, reason: 'Innings must be 1 or 2' };
  }
  if (over < 1 || over > match.oversLimit) {
    return { locked: true, reason: `Over must be between 1 and ${match.oversLimit}` };
  }
  if (match.status === 'completed') {
    return { locked: true, reason: 'Match is already completed' };
  }
  if (innings < match.currentInnings) {
    return { locked: true, reason: `Innings ${innings} has already finished` };
  }
  if (innings === match.currentInnings) {
    if (over < match.currentOver) {
      return { locked: true, reason: `Over ${over} has already finished` };
    }
    if (over === match.currentOver && match.legalBallsInOver > 0) {
      return { locked: true, reason: `Over ${over} has already started and is locked` };
    }
  }
  return { locked: false };
}
