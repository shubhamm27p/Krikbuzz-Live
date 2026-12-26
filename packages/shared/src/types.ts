export type UserRole = 'fan' | 'admin';

export interface UserPublic {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export type ExtraType = 'none' | 'wd' | 'nb' | 'b' | 'lb';
export type WicketType = 'bowled' | 'caught' | 'lbw' | 'run out' | 'stumped';
export type PredictionBucket = '0-5' | '6-10' | '11+';
export type MatchStatus = 'live' | 'innings_break' | 'completed';

export interface MatchRecord {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  oversLimit: number;
  currentCycle: number;
  status: MatchStatus;
  currentInnings: number; // 1 or 2
  currentOver: number;    // 1-indexed over currently in progress (or next to start)
  legalBallsInOver: number; // 0..5
  nextSeq: number;        // strictly monotonically increasing forever
  targetRuns: number | null;
  innings1Runs: number;
  innings1Wickets: number;
  innings1LegalBalls: number;
  innings2Runs: number;
  innings2Wickets: number;
  innings2LegalBalls: number;
  createdAt: string;
  updatedAt: string;
}

export interface ScoreboardSnapshot {
  matchId: string;
  cycle: number;
  status: MatchStatus;
  battingTeam: string;
  bowlingTeam: string;
  innings: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  requiredRuns: number | null;
  requiredRunRate: number | null;
  currentOver: number;
  legalBallsInOver: number;
  oversLimit: number;
  nextPredictableInnings: number;
  nextPredictableOver: number;
  innings1Summary: { runs: number; wickets: number; overs: string } | null;
  lastSeq: number;
  resultText: string | null;
}

export interface BallRecord {
  id: string;
  matchId: string;
  cycle: number;
  seq: number;
  innings: number;
  over: number;         // 1-indexed
  ballInOver: number;   // 1..6 for legal balls; current ball count for extras
  isLegal: boolean;
  runsOffBat: number;
  extras: number;
  extraType: ExtraType;
  totalRuns: number;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedBatter: string | null;
  batter: string;
  nonStriker: string;
  bowler: string;
  battingTeam: string;
  bowlingTeam: string;
  scoreAfter: string;
  oversAfter: string;
  commentary: string | null;
  commentarySource: 'ai' | 'fallback' | null;
  createdAt: string;
}

export interface BallInput {
  runsOffBat: number;
  extras?: number;
  extraType?: ExtraType;
  isWicket?: boolean;
  wicketType?: WicketType | null;
  dismissedBatter?: string | null;
  batter?: string;
  nonStriker?: string;
  bowler?: string;
}

export interface PredictionRecord {
  id: string;
  matchId: string;
  cycle: number;
  userId: string;
  userName?: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  points: number | null;
  status: 'pending' | 'scored';
  actualRuns: number | null;
  winningBucket: PredictionBucket | null;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  exactHits: number;
  adjacentHits: number;
  totalScored: number;
}

export interface ChatMessageRecord {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface InningsSummaryRecord {
  id: string;
  matchId: string;
  cycle: number;
  innings: number;
  battingTeam: string;
  scoreText: string;
  highlights: string[];
  source: 'ai' | 'fallback';
  createdAt: string;
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  economy: number;
}

export interface OverSummary {
  innings: number;
  over: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  balls: string[];
}

export interface InningsScorecard {
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: number;
  battingCard: BatterStats[];
  bowlingCard: BowlerStats[];
  fallOfWickets: Array<{
    wicketNumber: number;
    batter: string;
    score: string;
    overs: string;
    bowler: string;
    wicketType: string | null;
  }>;
}

export interface MatchFacts {
  matchId: string;
  title: string;
  cycle: number;
  status: MatchStatus;
  lastSeq: number;
  scoreboard: ScoreboardSnapshot;
  battingCard: BatterStats[];
  bowlingCard: BowlerStats[];
  oversSummary: OverSummary[];
  recentBalls: Array<{
    seq: number;
    overLabel: string;
    batter: string;
    bowler: string;
    totalRuns: number;
    extraType: ExtraType;
    isWicket: boolean;
    wicketType: WicketType | null;
  }>;
  fallOfWickets: Array<{
    wicketNumber: number;
    batter: string;
    score: string;
    overs: string;
    bowler: string;
    wicketType: string | null;
  }>;
}

// WebSocket message envelopes
export type WsMessage =
  | {
      type: 'ball';
      matchId: string;
      seq: number;
      ball: BallRecord;
      scoreboard: ScoreboardSnapshot;
    }
  | {
      type: 'commentary';
      matchId: string;
      seq: number;
      text: string;
      source: 'ai' | 'fallback';
    }
  | {
      type: 'chat';
      matchId: string;
      message: ChatMessageRecord;
    }
  | {
      type: 'prediction_scored';
      matchId: string;
      innings: number;
      over: number;
      actualRuns: number;
      winningBucket: PredictionBucket;
      leaderboard: LeaderboardEntry[];
    }
  | {
      type: 'innings_summary';
      matchId: string;
      summary: InningsSummaryRecord;
    }
  | {
      type: 'snapshot';
      matchId: string;
      scoreboard: ScoreboardSnapshot;
      leaderboard: LeaderboardEntry[];
      recentChat: ChatMessageRecord[];
      summaries: InningsSummaryRecord[];
    }
  | {
      type: 'cycle_reset';
      matchId: string;
      cycle: number;
      scoreboard: ScoreboardSnapshot;
    };
