import type { MatchFacts } from '@krikbuzz/shared';
import type { AIProvider } from './provider.js';
import type { AIRequestQueue } from './queue.js';

export function buildFallbackInningsHighlights(
  battingTeam: string,
  scoreText: string,
  facts: MatchFacts,
  innings: number,
): string[] {
  const highlights: string[] = [`${battingTeam} finished the innings at ${scoreText}.`];
  const topBat = facts.battingCard[0];
  if (topBat) {
    highlights.push(`Top scorer: ${topBat.name} with ${topBat.runs} (${topBat.balls}) including ${topBat.fours} fours and ${topBat.sixes} sixes.`);
  }
  const inningsOvers = facts.oversSummary.filter((o) => o.innings === innings);
  const bestOver = [...inningsOvers].sort((a, b) => b.runs - a.runs)[0];
  if (bestOver) {
    highlights.push(`Biggest over was over ${bestOver.over} yielding ${bestOver.runs} runs (${bestOver.balls.join(', ')}).`);
  } else if (facts.bowlingCard[0]) {
    const topBowl = facts.bowlingCard[0];
    highlights.push(`Standout bowler: ${topBowl.name} (${topBowl.wickets}/${topBowl.runs} in ${topBowl.overs} overs).`);
  }
  while (highlights.length < 3) {
    highlights.push(`Total wickets fallen in innings ${innings}: ${facts.fallOfWickets.length}.`);
  }
  return highlights.slice(0, 3);
}

export async function generateInningsSummary(
  provider: AIProvider,
  queue: AIRequestQueue,
  battingTeam: string,
  scoreText: string,
  facts: MatchFacts,
  innings: number,
): Promise<{ highlights: string[]; source: 'ai' | 'fallback' }> {
  const fallback = buildFallbackInningsHighlights(battingTeam, scoreText, facts, innings);
  if (!provider.isLiveLLM) {
    return { highlights: fallback, source: 'fallback' };
  }

  try {
    const raw = await queue.enqueue(
      () =>
        provider.generate({
          task: 'summary',
          system:
            'Write an innings summary as JSON: {"highlights": ["...", "...", "..."]}. EXACTLY 3 concise highlights strictly from the provided JSON stats. Never invent numbers.',
          prompt: JSON.stringify({
            battingTeam,
            scoreText,
            innings,
            topBatters: facts.battingCard.slice(0, 3),
            topBowlers: facts.bowlingCard.slice(0, 3),
            overs: facts.oversSummary.filter((o) => o.innings === innings),
          }),
          temperature: 0.2,
          maxTokens: 160,
          jsonMode: true,
        }),
      'low',
    );
    const parsed = JSON.parse(raw) as { highlights?: unknown };
    if (
      Array.isArray(parsed.highlights) &&
      parsed.highlights.length === 3 &&
      parsed.highlights.every((h) => typeof h === 'string' && h.trim().length > 0)
    ) {
      return { highlights: parsed.highlights.map((h) => h.trim()), source: 'ai' };
    }
  } catch {
    // Use deterministic summary fallback
  }

  return { highlights: fallback, source: 'fallback' };
}
