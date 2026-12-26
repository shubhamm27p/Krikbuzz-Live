import type {
  BallInput,
  BallRecord,
  ChatMessageRecord,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchRecord,
  PredictionBucket,
  PredictionRecord,
  UserPublic,
  UserRole,
} from '@krikbuzz/shared';

export interface UserRow extends UserPublic {
  passwordHash: string;
}

export interface CommitBallResult {
  ball: BallRecord;
  match: MatchRecord;
  overCompleted: { innings: number; over: number; actualRuns: number; winningBucket: PredictionBucket } | null;
  inningsCompleted: { innings: number; battingTeam: string; scoreText: string } | null;
  cycleReset: boolean;
  leaderboard: LeaderboardEntry[] | null;
}

export interface PushSubscriptionRecord {
  id: string;
  userId: string | null;
  endpoint: string;
  p256dh: string;
  auth: string;
  createdAt: string;
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export interface DatabaseStore {
  readonly driver: 'postgres' | 'sqlite' | 'mongodb';
  init(): Promise<void>;
  close(): Promise<void>;

  // Users
  createUser(params: { email: string; passwordHash: string; name: string; role: UserRole }): Promise<UserRow>;
  findUserByEmail(email: string): Promise<UserRow | null>;
  findUserById(id: string): Promise<UserRow | null>;

  // Matches
  listMatches(): Promise<MatchRecord[]>;
  getMatch(matchId: string): Promise<MatchRecord | null>;
  ensureMatch(params: {
    id: string;
    title: string;
    teamA: string;
    teamB: string;
    oversLimit: number;
  }): Promise<MatchRecord>;

  // Balls (monotonic seq per match)
  commitBall(matchId: string, input: Required<Pick<BallInput, 'runsOffBat' | 'batter' | 'nonStriker' | 'bowler'>> & BallInput): Promise<CommitBallResult>;
  getBallsSince(matchId: string, sinceSeq: number, limit?: number): Promise<BallRecord[]>;
  getCycleBalls(matchId: string, cycle: number): Promise<BallRecord[]>;
  updateBallCommentary(matchId: string, seq: number, text: string, source: 'ai' | 'fallback'): Promise<void>;

  // Predictions & leaderboard
  createPrediction(params: {
    matchId: string;
    userId: string;
    innings: number;
    over: number;
    bucket: PredictionBucket;
  }): Promise<PredictionRecord>;
  getUserPredictions(matchId: string, userId: string, cycle?: number): Promise<PredictionRecord[]>;
  getLeaderboard(matchId: string, cycle?: number): Promise<LeaderboardEntry[]>;
  seedScoredPrediction(params: {
    matchId: string;
    cycle: number;
    userId: string;
    innings: number;
    over: number;
    bucket: PredictionBucket;
    actualRuns: number;
    winningBucket: PredictionBucket;
    points: number;
  }): Promise<void>;

  // Chat
  createChatMessage(params: { matchId: string; userId: string; userName: string; text: string }): Promise<ChatMessageRecord>;
  getRecentChat(matchId: string, limit?: number): Promise<ChatMessageRecord[]>;

  // Innings summaries (G2)
  saveInningsSummary(params: {
    matchId: string;
    cycle: number;
    innings: number;
    battingTeam: string;
    scoreText: string;
    highlights: string[];
    source: 'ai' | 'fallback';
  }): Promise<InningsSummaryRecord>;
  getInningsSummaries(matchId: string, cycle?: number): Promise<InningsSummaryRecord[]>;

  // Push subscriptions (Bonus)
  upsertPushSubscription(params: {
    userId: string | null;
    endpoint: string;
    p256dh: string;
    auth: string;
  }): Promise<PushSubscriptionRecord>;
  listPushSubscriptions(): Promise<PushSubscriptionRecord[]>;
  deletePushSubscriptionByEndpoint(endpoint: string): Promise<void>;
}
