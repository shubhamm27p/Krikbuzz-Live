import { describe, expect, it } from 'vitest';
import {
  bucketForRuns,
  buildBallTag,
  buildMatchFacts,
  buildScoreboard,
  calcEconomy,
  calcRunRate,
  computeBallOutcome,
  formatOvers,
  isOverLockedForPrediction,
  scorePrediction,
  type BallRecord,
  type MatchRecord,
} from './index.js';

function baseMatch(overrides: Partial<MatchRecord> = {}): MatchRecord {
  return {
    id: 'demo',
    title: 'Mumbai Strikers vs Bengaluru Royals',
    teamA: 'Mumbai Strikers',
    teamB: 'Bengaluru Royals',
    oversLimit: 5,
    currentCycle: 1,
    status: 'live',
    currentInnings: 1,
    currentOver: 2,
    legalBallsInOver: 0,
    nextSeq: 6,
    targetRuns: null,
    innings1Runs: 10,
    innings1Wickets: 1,
    innings1LegalBalls: 6,
    innings2Runs: 0,
    innings2Wickets: 0,
    innings2LegalBalls: 0,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('cricket math', () => {
  it('formats legal overs accurately', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(14)).toBe('2.2');
  });

  it('calculates run rate and economy accurately', () => {
    expect(calcRunRate(0, 0)).toBe(0);
    expect(calcRunRate(12, 6)).toBe(12);
    expect(calcRunRate(15, 9)).toBe(10);
    expect(calcEconomy(10, 12)).toBe(5);
  });

  it('handles legal vs extra deliveries properly', () => {
    expect(computeBallOutcome({ runsOffBat: 4 })).toMatchObject({
      isLegal: true,
      runsOffBat: 4,
      extras: 0,
      totalRuns: 4,
    });
    expect(computeBallOutcome({ runsOffBat: 4, extraType: 'wd' })).toMatchObject({
      isLegal: false,
      runsOffBat: 0,
      extras: 1,
      totalRuns: 1,
    });
    expect(computeBallOutcome({ runsOffBat: 6, extraType: 'nb' })).toMatchObject({
      isLegal: false,
      runsOffBat: 6,
      extras: 1,
      totalRuns: 7,
    });
    expect(computeBallOutcome({ runsOffBat: 2, extraType: 'lb' })).toMatchObject({
      isLegal: true,
      runsOffBat: 0,
      extras: 2,
      totalRuns: 2,
    });
  });

  it('builds readable ball tags', () => {
    expect(buildBallTag({ runsOffBat: 0, extras: 0, extraType: 'none', isWicket: true })).toBe('W');
    expect(buildBallTag({ runsOffBat: 0, extras: 1, extraType: 'wd', isWicket: false })).toBe('wd');
    expect(buildBallTag({ runsOffBat: 4, extras: 1, extraType: 'nb', isWicket: false })).toBe('4nb');
    expect(buildBallTag({ runsOffBat: 6, extras: 0, extraType: 'none', isWicket: false })).toBe('6');
  });
});

describe('predictions', () => {
  it('maps runs into the exact contract buckets', () => {
    expect(bucketForRuns(0)).toBe('0-5');
    expect(bucketForRuns(5)).toBe('0-5');
    expect(bucketForRuns(6)).toBe('6-10');
    expect(bucketForRuns(10)).toBe('6-10');
    expect(bucketForRuns(11)).toBe('11+');
    expect(bucketForRuns(24)).toBe('11+');
  });

  it('scores exact = 10, adjacent = 3, opposite = 0', () => {
    expect(scorePrediction('0-5', '0-5')).toBe(10);
    expect(scorePrediction('6-10', '6-10')).toBe(10);
    expect(scorePrediction('11+', '11+')).toBe(10);
    expect(scorePrediction('0-5', '6-10')).toBe(3);
    expect(scorePrediction('6-10', '11+')).toBe(3);
    expect(scorePrediction('11+', '6-10')).toBe(3);
    expect(scorePrediction('0-5', '11+')).toBe(0);
    expect(scorePrediction('11+', '0-5')).toBe(0);
  });

  it('enforces over locking strictly', () => {
    const matchBeforeOver2 = baseMatch({ currentOver: 2, legalBallsInOver: 0 });
    expect(isOverLockedForPrediction(matchBeforeOver2, 1, 1).locked).toBe(true);
    expect(isOverLockedForPrediction(matchBeforeOver2, 1, 2).locked).toBe(false);
    expect(isOverLockedForPrediction(matchBeforeOver2, 1, 3).locked).toBe(false);

    const matchMidOver2 = baseMatch({ currentOver: 2, legalBallsInOver: 1 });
    expect(isOverLockedForPrediction(matchMidOver2, 1, 2).locked).toBe(true);
    expect(isOverLockedForPrediction(matchMidOver2, 1, 3).locked).toBe(false);
    expect(isOverLockedForPrediction(matchMidOver2, 1, 9).locked).toBe(true);
  });
});

describe('scoreboard & facts', () => {
  it('computes accurate scoreboard and player cards from balls', () => {
    const match = baseMatch({ nextSeq: 3, innings1Runs: 11, innings1Wickets: 1, innings1LegalBalls: 2 });
    const balls: BallRecord[] = [
      {
        id: '1',
        matchId: 'demo',
        cycle: 1,
        seq: 1,
        innings: 1,
        over: 1,
        ballInOver: 1,
        isLegal: true,
        runsOffBat: 6,
        extras: 0,
        extraType: 'none',
        totalRuns: 6,
        isWicket: false,
        wicketType: null,
        dismissedBatter: null,
        batter: 'A. Sharma',
        nonStriker: 'R. Verma',
        bowler: 'J. Bumrah',
        battingTeam: 'Mumbai Strikers',
        bowlingTeam: 'Bengaluru Royals',
        scoreAfter: '6/0',
        oversAfter: '0.1',
        commentary: null,
        commentarySource: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: '2',
        matchId: 'demo',
        cycle: 1,
        seq: 2,
        innings: 1,
        over: 1,
        ballInOver: 1,
        isLegal: false,
        runsOffBat: 0,
        extras: 1,
        extraType: 'wd',
        totalRuns: 1,
        isWicket: false,
        wicketType: null,
        dismissedBatter: null,
        batter: 'A. Sharma',
        nonStriker: 'R. Verma',
        bowler: 'J. Bumrah',
        battingTeam: 'Mumbai Strikers',
        bowlingTeam: 'Bengaluru Royals',
        scoreAfter: '7/0',
        oversAfter: '0.1',
        commentary: null,
        commentarySource: null,
        createdAt: '2026-01-01T00:00:01.000Z',
      },
      {
        id: '3',
        matchId: 'demo',
        cycle: 1,
        seq: 3,
        innings: 1,
        over: 1,
        ballInOver: 2,
        isLegal: true,
        runsOffBat: 4,
        extras: 0,
        extraType: 'none',
        totalRuns: 4,
        isWicket: true,
        wicketType: 'run out',
        dismissedBatter: 'R. Verma',
        batter: 'A. Sharma',
        nonStriker: 'R. Verma',
        bowler: 'J. Bumrah',
        battingTeam: 'Mumbai Strikers',
        bowlingTeam: 'Bengaluru Royals',
        scoreAfter: '11/1',
        oversAfter: '0.2',
        commentary: null,
        commentarySource: null,
        createdAt: '2026-01-01T00:00:02.000Z',
      },
    ];

    const sb = buildScoreboard(match);
    expect(sb.overs).toBe('0.2');
    expect(sb.runRate).toBe(33);

    const facts = buildMatchFacts(match, balls);
    expect(facts.battingCard[0]).toMatchObject({ name: 'A. Sharma', runs: 10, balls: 2, fours: 1, sixes: 1 });
    expect(facts.bowlingCard[0]).toMatchObject({ name: 'J. Bumrah', legalBalls: 2, runs: 11, wickets: 0 });
    expect(facts.fallOfWickets).toHaveLength(1);
  });
});
