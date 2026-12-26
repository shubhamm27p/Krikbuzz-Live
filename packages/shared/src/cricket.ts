import type {
  BallRecord,
  BatterStats,
  BowlerStats,
  ExtraType,
  InningsScorecard,
  MatchFacts,
  MatchRecord,
  OverSummary,
  ScoreboardSnapshot,
} from './types.js';

export function isLegalDelivery(extraType: ExtraType): boolean {
  return extraType !== 'wd' && extraType !== 'nb';
}

export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completed = Math.floor(safeBalls / 6);
  const rem = safeBalls % 6;
  return `${completed}.${rem}`;
}

export function calcRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Math.round((runs / (legalBalls / 6)) * 100) / 100;
}

export function calcStrikeRate(runs: number, balls: number): number {
  if (balls <= 0) return 0;
  return Math.round((runs / balls) * 10000) / 100;
}

export function calcEconomy(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Math.round((runs / (legalBalls / 6)) * 100) / 100;
}

export function buildBallTag(ball: Pick<BallRecord, 'runsOffBat' | 'extras' | 'extraType' | 'isWicket'>): string {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wd') return ball.extras > 1 ? `${ball.extras}wd` : 'wd';
  if (ball.extraType === 'nb') return ball.runsOffBat > 0 ? `${ball.runsOffBat}nb` : 'nb';
  if (ball.extraType === 'b') return `${ball.extras}b`;
  if (ball.extraType === 'lb') return `${ball.extras}lb`;
  return String(ball.runsOffBat);
}

export function buildScoreboard(match: MatchRecord): ScoreboardSnapshot {
  const isSecondInnings = match.currentInnings === 2;
  const battingTeam = isSecondInnings ? match.teamB : match.teamA;
  const bowlingTeam = isSecondInnings ? match.teamA : match.teamB;
  const runs = isSecondInnings ? match.innings2Runs : match.innings1Runs;
  const wickets = isSecondInnings ? match.innings2Wickets : match.innings1Wickets;
  const legalBalls = isSecondInnings ? match.innings2LegalBalls : match.innings1LegalBalls;
  const totalBallsLimit = match.oversLimit * 6;
  const remainingBalls = Math.max(0, totalBallsLimit - legalBalls);

  const target = isSecondInnings ? match.targetRuns : null;
  const requiredRuns = target !== null ? Math.max(0, target - runs) : null;
  const requiredRunRate =
    requiredRuns !== null && remainingBalls > 0
      ? Math.round((requiredRuns / (remainingBalls / 6)) * 100) / 100
      : null;

  let resultText: string | null = null;
  if (match.status === 'completed' && target !== null) {
    if (match.innings2Runs >= target) {
      resultText = `${match.teamB} won by ${Math.max(0, 10 - match.innings2Wickets)} wickets`;
    } else if (match.innings2Runs === target - 1) {
      resultText = 'Match tied!';
    } else {
      resultText = `${match.teamA} won by ${target - 1 - match.innings2Runs} runs`;
    }
  }

  // Next predictable over:
  // If current over has NOT started yet (legalBallsInOver === 0), it is predictable now;
  // once its first legal ball is bowled (legalBallsInOver > 0), it is locked and next over is currentOver + 1.
  let nextPredictableInnings = match.currentInnings;
  let nextPredictableOver =
    match.legalBallsInOver === 0 ? match.currentOver : match.currentOver + 1;

  if (nextPredictableOver > match.oversLimit && match.currentInnings === 1) {
    nextPredictableInnings = 2;
    nextPredictableOver = 1;
  }

  const innings1Summary =
    match.currentInnings === 2 || match.status === 'innings_break' || match.status === 'completed'
      ? {
          runs: match.innings1Runs,
          wickets: match.innings1Wickets,
          overs: formatOvers(match.innings1LegalBalls),
        }
      : null;

  return {
    matchId: match.id,
    cycle: match.currentCycle,
    status: match.status,
    battingTeam,
    bowlingTeam,
    innings: match.currentInnings,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calcRunRate(runs, legalBalls),
    target,
    requiredRuns,
    requiredRunRate,
    currentOver: match.currentOver,
    legalBallsInOver: match.legalBallsInOver,
    oversLimit: match.oversLimit,
    nextPredictableInnings,
    nextPredictableOver,
    innings1Summary,
    lastSeq: match.nextSeq,
    resultText,
  };
}

export function computeBallOutcome(input: {
  runsOffBat: number;
  extras?: number;
  extraType?: ExtraType;
  isWicket?: boolean;
}): {
  isLegal: boolean;
  runsOffBat: number;
  extras: number;
  extraType: ExtraType;
  totalRuns: number;
  isWicket: boolean;
} {
  const extraType: ExtraType = input.extraType ?? 'none';
  const isLegal = isLegalDelivery(extraType);

  let runsOffBat = Math.max(0, Math.floor(input.runsOffBat));
  let extras = Math.max(0, Math.floor(input.extras ?? 0));

  if (extraType === 'wd') {
    extras = Math.max(1, extras || 1);
    runsOffBat = 0; // wides never credit bat runs
  } else if (extraType === 'nb') {
    extras = Math.max(1, extras || 1);
  } else if (extraType === 'b' || extraType === 'lb') {
    if (extras === 0 && runsOffBat > 0) {
      extras = runsOffBat;
    }
    runsOffBat = 0;
  } else {
    extras = 0;
  }

  return {
    isLegal,
    runsOffBat,
    extras,
    extraType,
    totalRuns: runsOffBat + extras,
    isWicket: Boolean(input.isWicket),
  };
}

export function buildMatchFacts(match: MatchRecord, cycleBalls: BallRecord[]): MatchFacts {
  const batterMap = new Map<string, BatterStats>();
  const bowlerMap = new Map<string, BowlerStats>();
  const overMap = new Map<string, OverSummary>();
  const fallOfWickets: MatchFacts['fallOfWickets'] = [];
  let inningsWicketCount = new Map<number, number>();

  for (const ball of cycleBalls) {
    // Batting stats (wides don't count as balls faced)
    const batEntry = batterMap.get(ball.batter) ?? {
      name: ball.batter,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      strikeRate: 0,
      isOut: false,
      dismissal: null,
    };
    batEntry.runs += ball.runsOffBat;
    if (ball.extraType !== 'wd') {
      batEntry.balls += 1;
    }
    if (ball.runsOffBat === 4) batEntry.fours += 1;
    if (ball.runsOffBat === 6) batEntry.sixes += 1;
    batEntry.strikeRate = calcStrikeRate(batEntry.runs, batEntry.balls);
    batterMap.set(ball.batter, batEntry);

    if (ball.isWicket) {
      const outName = ball.dismissedBatter ?? ball.batter;
      const outEntry = batterMap.get(outName) ?? {
        name: outName,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissal: null,
      };
      outEntry.isOut = true;
      outEntry.dismissal = `${ball.wicketType ?? 'out'} b ${ball.bowler}`;
      batterMap.set(outName, outEntry);

      const count = (inningsWicketCount.get(ball.innings) ?? 0) + 1;
      inningsWicketCount.set(ball.innings, count);
      fallOfWickets.push({
        wicketNumber: count,
        batter: outName,
        score: ball.scoreAfter,
        overs: ball.oversAfter,
        bowler: ball.bowler,
        wicketType: ball.wicketType,
      });
    }

    // Bowling stats (byes & leg-byes don't count against bowler runs)
    const bowlEntry = bowlerMap.get(ball.bowler) ?? {
      name: ball.bowler,
      legalBalls: 0,
      overs: '0.0',
      runs: 0,
      wickets: 0,
      economy: 0,
    };
    if (ball.isLegal) {
      bowlEntry.legalBalls += 1;
    }
    if (ball.extraType !== 'b' && ball.extraType !== 'lb') {
      bowlEntry.runs += ball.totalRuns;
    }
    if (ball.isWicket && ball.wicketType !== 'run out') {
      bowlEntry.wickets += 1;
    }
    bowlEntry.overs = formatOvers(bowlEntry.legalBalls);
    bowlEntry.economy = calcEconomy(bowlEntry.runs, bowlEntry.legalBalls);
    bowlerMap.set(ball.bowler, bowlEntry);

    // Over summaries
    const overKey = `${ball.innings}:${ball.over}`;
    const ov = overMap.get(overKey) ?? {
      innings: ball.innings,
      over: ball.over,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      balls: [],
    };
    ov.runs += ball.totalRuns;
    if (ball.isWicket) ov.wickets += 1;
    if (ball.isLegal) ov.legalBalls += 1;
    ov.balls.push(buildBallTag(ball));
    overMap.set(overKey, ov);
  }

  const battingCard = [...batterMap.values()].sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  const bowlingCard = [...bowlerMap.values()].sort(
    (a, b) => b.wickets - a.wickets || a.economy - b.economy,
  );
  const oversSummary = [...overMap.values()].sort((a, b) => a.innings - b.innings || a.over - b.over);

  const recentBalls = cycleBalls.slice(-8).map((b) => ({
    seq: b.seq,
    overLabel: `${b.over - 1}.${b.ballInOver}`,
    batter: b.batter,
    bowler: b.bowler,
    totalRuns: b.totalRuns,
    extraType: b.extraType,
    isWicket: b.isWicket,
    wicketType: b.wicketType,
  }));

  return {
    matchId: match.id,
    title: match.title,
    cycle: match.currentCycle,
    status: match.status,
    lastSeq: match.nextSeq,
    scoreboard: buildScoreboard(match),
    battingCard,
    bowlingCard,
    oversSummary,
    recentBalls,
    fallOfWickets,
  };
}

export function buildInningsScorecard(
  cycleBalls: BallRecord[],
  innings: number,
  battingTeam: string,
  bowlingTeam: string,
): InningsScorecard {
  const innBalls = cycleBalls.filter((b) => b.innings === innings);
  const batterMap = new Map<string, BatterStats>();
  const bowlerMap = new Map<string, BowlerStats>();
  const fallOfWickets: InningsScorecard['fallOfWickets'] = [];
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;

  for (const ball of innBalls) {
    runs += ball.totalRuns;
    extras += ball.extras;
    if (ball.isLegal) legalBalls += 1;

    const batEntry = batterMap.get(ball.batter) ?? {
      name: ball.batter,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      strikeRate: 0,
      isOut: false,
      dismissal: null,
    };
    batEntry.runs += ball.runsOffBat;
    if (ball.extraType !== 'wd') batEntry.balls += 1;
    if (ball.runsOffBat === 4) batEntry.fours += 1;
    if (ball.runsOffBat === 6) batEntry.sixes += 1;
    batEntry.strikeRate = calcStrikeRate(batEntry.runs, batEntry.balls);
    batterMap.set(ball.batter, batEntry);

    if (ball.isWicket) {
      wickets += 1;
      const outName = ball.dismissedBatter ?? ball.batter;
      const outEntry = batterMap.get(outName) ?? {
        name: outName,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissal: null,
      };
      outEntry.isOut = true;
      outEntry.dismissal = `${ball.wicketType ?? 'out'} b ${ball.bowler}`;
      batterMap.set(outName, outEntry);
      fallOfWickets.push({
        wicketNumber: wickets,
        batter: outName,
        score: ball.scoreAfter,
        overs: ball.oversAfter,
        bowler: ball.bowler,
        wicketType: ball.wicketType,
      });
    }

    const bowlEntry = bowlerMap.get(ball.bowler) ?? {
      name: ball.bowler,
      legalBalls: 0,
      overs: '0.0',
      runs: 0,
      wickets: 0,
      economy: 0,
    };
    if (ball.isLegal) bowlEntry.legalBalls += 1;
    if (ball.extraType !== 'b' && ball.extraType !== 'lb') bowlEntry.runs += ball.totalRuns;
    if (ball.isWicket && ball.wicketType !== 'run out') bowlEntry.wickets += 1;
    bowlEntry.overs = formatOvers(bowlEntry.legalBalls);
    bowlEntry.economy = calcEconomy(bowlEntry.runs, bowlEntry.legalBalls);
    bowlerMap.set(ball.bowler, bowlEntry);
  }

  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calcRunRate(runs, legalBalls),
    extras,
    battingCard: [...batterMap.values()],
    bowlingCard: [...bowlerMap.values()],
    fallOfWickets,
  };
}
