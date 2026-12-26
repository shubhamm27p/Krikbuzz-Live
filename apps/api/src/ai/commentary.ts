import type { BallRecord } from '@krikbuzz/shared';
import type { AIProvider } from './provider.js';
import type { AIRequestQueue } from './queue.js';

export function buildFallbackCommentary(ball: BallRecord): string {
  const { batter, bowler, totalRuns, runsOffBat, extraType, isWicket, wicketType, scoreAfter, oversAfter } = ball;

  if (isWicket) {
    const how = wicketType ?? 'out';
    const templates = [
      `WICKET! ${bowler} strikes — ${batter} is ${how}! Score now ${scoreAfter} (${oversAfter}).`,
      `Huge breakthrough! ${bowler} sends ${batter} packing (${how}). ${scoreAfter} after ${oversAfter} overs.`,
      `GOT HIM! ${batter} falls (${how}) to ${bowler} and the crowd erupts! ${scoreAfter}.`,
    ];
    return templates[ball.seq % templates.length];
  }
  if (extraType === 'wd') {
    return `Wide ball from ${bowler}, ${totalRuns} extra run${totalRuns > 1 ? 's' : ''} added — ${scoreAfter}.`;
  }
  if (extraType === 'nb') {
    return `No-ball by ${bowler}! ${totalRuns} run${totalRuns > 1 ? 's' : ''} added off the free delivery — ${scoreAfter}.`;
  }
  if (extraType === 'b' || extraType === 'lb') {
    const kind = extraType === 'b' ? 'Bye' : 'Leg-bye';
    return `${kind}! Quick running gives ${totalRuns} run${totalRuns > 1 ? 's' : ''} — ${scoreAfter} (${oversAfter}).`;
  }
  if (runsOffBat === 6) {
    const templates = [
      `SIX! ${batter} launches ${bowler} high into the stands! ${scoreAfter} (${oversAfter}).`,
      `MAXIMUM! What a clean strike by ${batter} off ${bowler} — straight over the ropes!`,
      `HUGE SIX! ${batter} makes it look effortless against ${bowler}. ${scoreAfter}.`,
    ];
    return templates[ball.seq % templates.length];
  }
  if (runsOffBat === 4) {
    const templates = [
      `FOUR! ${batter} pierces the gap off ${bowler} and races to the rope! ${scoreAfter}.`,
      `Crisp boundary! ${batter} puts ${bowler} away for four — ${scoreAfter} (${oversAfter}).`,
      `FOUR! Timed to perfection by ${batter} against ${bowler}.`,
    ];
    return templates[ball.seq % templates.length];
  }
  if (totalRuns === 0) {
    const templates = [
      `Dot ball! Tight line from ${bowler}, ${batter} defends solidly.`,
      `No run — ${bowler} keeps the pressure on ${batter}. ${scoreAfter} (${oversAfter}).`,
    ];
    return templates[ball.seq % templates.length];
  }
  return `${totalRuns} run${totalRuns > 1 ? 's' : ''} taken — ${batter} works ${bowler} into the gap. ${scoreAfter} (${oversAfter}).`;
}

export async function generateBallCommentary(
  provider: AIProvider,
  queue: AIRequestQueue,
  ball: BallRecord,
): Promise<{ text: string; source: 'ai' | 'fallback' }> {
  if (!provider.isLiveLLM) {
    return { text: buildFallbackCommentary(ball), source: 'fallback' };
  }

  const fact = {
    over: `${ball.over - 1}.${ball.ballInOver}`,
    batter: ball.batter,
    bowler: ball.bowler,
    battingTeam: ball.battingTeam,
    runsOffBat: ball.runsOffBat,
    extras: ball.extras,
    extraType: ball.extraType,
    totalRuns: ball.totalRuns,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    scoreAfter: ball.scoreAfter,
    oversAfter: ball.oversAfter,
  };

  try {
    const text = await queue.enqueue(
      () =>
        provider.generate({
          task: 'commentary',
          system:
            'You are a crisp Indian T20 cricket commentator. Write EXACTLY ONE energetic broadcast sentence (max 22 words) describing ONLY the ball JSON provided. Never invent prior events, milestones, records, crowd details, or numbers not present in the JSON.',
          prompt: `Ball data: ${JSON.stringify(fact)}`,
          temperature: 0.45,
          maxTokens: 60,
        }),
      'low',
    );
    const cleaned = text.replace(/^["']|["']$/g, '').replace(/\s+/g, ' ').trim();
    if (!cleaned || cleaned.length > 220) {
      return { text: buildFallbackCommentary(ball), source: 'fallback' };
    }
    return { text: cleaned, source: 'ai' };
  } catch {
    return { text: buildFallbackCommentary(ball), source: 'fallback' };
  }
}
