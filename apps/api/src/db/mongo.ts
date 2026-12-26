import { randomUUID } from 'node:crypto';
import { MongoClient, type Collection, type Db } from 'mongodb';
import {
  bucketForRuns,
  computeBallOutcome,
  formatOvers,
  isOverLockedForPrediction,
  scorePrediction,
  type BallInput,
  type BallRecord,
  type ChatMessageRecord,
  type InningsSummaryRecord,
  type LeaderboardEntry,
  type MatchRecord,
  type PredictionBucket,
  type PredictionRecord,
  type UserRole,
} from '@krikbuzz/shared';
import {
  ConflictError,
  NotFoundError,
  type CommitBallResult,
  type DatabaseStore,
  type PushSubscriptionRecord,
  type UserRow,
} from './types.js';

interface UserDoc extends UserRow {
  _id: string;
}
interface MatchDoc extends MatchRecord {
  _id: string;
}
interface BallDoc extends BallRecord {
  _id: string;
}
interface PredictionDoc extends PredictionRecord {
  _id: string;
}
interface ChatDoc extends ChatMessageRecord {
  _id: string;
}
interface SummaryDoc extends InningsSummaryRecord {
  _id: string;
}
interface PushDoc extends PushSubscriptionRecord {
  _id: string;
}

function stripId<T extends { _id?: unknown }>(doc: T): Omit<T, '_id'> {
  const { _id: _ignored, ...rest } = doc;
  return rest;
}

function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000;
}

function extractDbNameFromUri(uri: string, fallback: string): string {
  try {
    const parsed = new URL(uri);
    const pathName = parsed.pathname.replace(/^\//, '').trim();
    return pathName || fallback;
  } catch {
    return fallback;
  }
}

export class MongoStore implements DatabaseStore {
  readonly driver = 'mongodb' as const;
  private client: MongoClient;
  private db!: Db;
  private dbName: string;

  private users!: Collection<UserDoc>;
  private matches!: Collection<MatchDoc>;
  private balls!: Collection<BallDoc>;
  private predictions!: Collection<PredictionDoc>;
  private chat!: Collection<ChatDoc>;
  private summaries!: Collection<SummaryDoc>;
  private pushSubs!: Collection<PushDoc>;

  // Per-match in-process serialization queue to avoid contention on rapid simulator bursts
  private commitLocks = new Map<string, Promise<unknown>>();

  constructor(connectionString: string, defaultDbName = 'krikbuzz') {
    this.client = new MongoClient(connectionString, {
      maxPoolSize: 20,
      serverSelectionTimeoutMS: 8000,
    });
    this.dbName = extractDbNameFromUri(connectionString, defaultDbName);
  }

  async init(): Promise<void> {
    await this.client.connect();
    this.db = this.client.db(this.dbName);

    this.users = this.db.collection<UserDoc>('users');
    this.matches = this.db.collection<MatchDoc>('matches');
    this.balls = this.db.collection<BallDoc>('balls');
    this.predictions = this.db.collection<PredictionDoc>('predictions');
    this.chat = this.db.collection<ChatDoc>('chat_messages');
    this.summaries = this.db.collection<SummaryDoc>('innings_summaries');
    this.pushSubs = this.db.collection<PushDoc>('push_subscriptions');

    await Promise.all([
      this.users.createIndex({ email: 1 }, { unique: true }),
      this.balls.createIndex({ matchId: 1, seq: 1 }, { unique: true }),
      this.balls.createIndex({ matchId: 1, cycle: 1, seq: 1 }),
      this.predictions.createIndex(
        { matchId: 1, cycle: 1, userId: 1, innings: 1, over: 1 },
        { unique: true },
      ),
      this.predictions.createIndex({ matchId: 1, cycle: 1, innings: 1, over: 1 }),
      this.chat.createIndex({ matchId: 1, createdAt: -1 }),
      this.summaries.createIndex({ matchId: 1, cycle: 1, innings: 1 }, { unique: true }),
      this.pushSubs.createIndex({ endpoint: 1 }, { unique: true }),
    ]);
  }

  async close(): Promise<void> {
    await this.client.close();
  }

  private withMatchLock<T>(matchId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.commitLocks.get(matchId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    this.commitLocks.set(matchId, next);
    next.finally(() => {
      if (this.commitLocks.get(matchId) === next) {
        this.commitLocks.delete(matchId);
      }
    });
    return next;
  }

  // --- Users ---
  async createUser(params: { email: string; passwordHash: string; name: string; role: UserRole }): Promise<UserRow> {
    const id = randomUUID();
    const email = params.email.toLowerCase();
    const doc: UserDoc = {
      _id: id,
      id,
      email,
      passwordHash: params.passwordHash,
      name: params.name,
      role: params.role,
      createdAt: new Date().toISOString(),
    };
    try {
      await this.users.insertOne(doc);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new ConflictError('An account with this email already exists');
      }
      throw err;
    }
    return stripId(doc);
  }

  async findUserByEmail(email: string): Promise<UserRow | null> {
    const doc = await this.users.findOne({ email: email.toLowerCase() });
    return doc ? stripId(doc) : null;
  }

  async findUserById(id: string): Promise<UserRow | null> {
    const doc = await this.users.findOne({ id });
    return doc ? stripId(doc) : null;
  }

  // --- Matches ---
  async listMatches(): Promise<MatchRecord[]> {
    const docs = await this.matches.find({}).sort({ id: 1 }).toArray();
    return docs.map(stripId);
  }

  async getMatch(matchId: string): Promise<MatchRecord | null> {
    const doc = await this.matches.findOne({ id: matchId });
    return doc ? stripId(doc) : null;
  }

  async ensureMatch(params: {
    id: string;
    title: string;
    teamA: string;
    teamB: string;
    oversLimit: number;
  }): Promise<MatchRecord> {
    const existing = await this.getMatch(params.id);
    if (existing) return existing;
    const now = new Date().toISOString();
    const doc: MatchDoc = {
      _id: params.id,
      id: params.id,
      title: params.title,
      teamA: params.teamA,
      teamB: params.teamB,
      oversLimit: params.oversLimit,
      currentCycle: 1,
      status: 'live',
      currentInnings: 1,
      currentOver: 1,
      legalBallsInOver: 0,
      nextSeq: 0,
      targetRuns: null,
      innings1Runs: 0,
      innings1Wickets: 0,
      innings1LegalBalls: 0,
      innings2Runs: 0,
      innings2Wickets: 0,
      innings2LegalBalls: 0,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await this.matches.insertOne(doc);
    } catch (err) {
      if (!isDuplicateKeyError(err)) throw err;
    }
    return (await this.getMatch(params.id))!;
  }

  // --- Balls (monotonic seq per match) ---
  async commitBall(
    matchId: string,
    input: Required<Pick<BallInput, 'runsOffBat' | 'batter' | 'nonStriker' | 'bowler'>> & BallInput,
  ): Promise<CommitBallResult> {
    return this.withMatchLock(matchId, async () => {
      const mDoc = await this.matches.findOne({ id: matchId });
      if (!mDoc) throw new NotFoundError(`Match '${matchId}' not found`);

      const match = stripId(mDoc);
      const now = new Date().toISOString();
      let cycleReset = false;

      if (match.status === 'completed') {
        match.currentCycle += 1;
        match.status = 'live';
        match.currentInnings = 1;
        match.currentOver = 1;
        match.legalBallsInOver = 0;
        match.targetRuns = null;
        match.innings1Runs = 0;
        match.innings1Wickets = 0;
        match.innings1LegalBalls = 0;
        match.innings2Runs = 0;
        match.innings2Wickets = 0;
        match.innings2LegalBalls = 0;
        cycleReset = true;
      } else if (match.status === 'innings_break') {
        match.status = 'live';
        match.currentInnings = 2;
        match.currentOver = 1;
        match.legalBallsInOver = 0;
      }

      const outcome = computeBallOutcome(input);
      const innings = match.currentInnings;
      const overNum = match.currentOver;
      const battingTeam = innings === 1 ? match.teamA : match.teamB;
      const bowlingTeam = innings === 1 ? match.teamB : match.teamA;

      const ballInOver = outcome.isLegal ? match.legalBallsInOver + 1 : Math.max(1, match.legalBallsInOver);
      const seq = match.nextSeq + 1;
      match.nextSeq = seq;

      if (innings === 1) {
        match.innings1Runs += outcome.totalRuns;
        if (outcome.isWicket) match.innings1Wickets = Math.min(10, match.innings1Wickets + 1);
        if (outcome.isLegal) match.innings1LegalBalls += 1;
      } else {
        match.innings2Runs += outcome.totalRuns;
        if (outcome.isWicket) match.innings2Wickets = Math.min(10, match.innings2Wickets + 1);
        if (outcome.isLegal) match.innings2LegalBalls += 1;
      }

      const runsAfter = innings === 1 ? match.innings1Runs : match.innings2Runs;
      const wicketsAfter = innings === 1 ? match.innings1Wickets : match.innings2Wickets;
      const legalBallsAfter = innings === 1 ? match.innings1LegalBalls : match.innings2LegalBalls;
      const scoreAfter = `${runsAfter}/${wicketsAfter}`;
      const oversAfter = formatOvers(legalBallsAfter);

      const ballId = randomUUID();
      const ballDoc: BallDoc = {
        _id: ballId,
        id: ballId,
        matchId,
        cycle: match.currentCycle,
        seq,
        innings,
        over: overNum,
        ballInOver,
        isLegal: outcome.isLegal,
        runsOffBat: outcome.runsOffBat,
        extras: outcome.extras,
        extraType: outcome.extraType,
        totalRuns: outcome.totalRuns,
        isWicket: outcome.isWicket,
        wicketType: outcome.isWicket ? (input.wicketType ?? 'caught') : null,
        dismissedBatter: outcome.isWicket ? (input.dismissedBatter ?? input.batter) : null,
        batter: input.batter,
        nonStriker: input.nonStriker,
        bowler: input.bowler,
        battingTeam,
        bowlingTeam,
        scoreAfter,
        oversAfter,
        commentary: null,
        commentarySource: null,
        createdAt: now,
      };

      await this.balls.insertOne(ballDoc);

      let overFinished = false;
      if (outcome.isLegal) {
        if (match.legalBallsInOver + 1 >= 6) {
          match.legalBallsInOver = 0;
          match.currentOver += 1;
          overFinished = true;
        } else {
          match.legalBallsInOver += 1;
        }
      }

      const maxLegalBalls = match.oversLimit * 6;
      let inningsCompleted: CommitBallResult['inningsCompleted'] = null;

      if (innings === 1 && (wicketsAfter >= 10 || legalBallsAfter >= maxLegalBalls)) {
        match.targetRuns = match.innings1Runs + 1;
        match.status = 'innings_break';
        match.currentInnings = 2;
        match.currentOver = 1;
        match.legalBallsInOver = 0;
        inningsCompleted = {
          innings: 1,
          battingTeam: match.teamA,
          scoreText: `${match.innings1Runs}/${match.innings1Wickets} (${formatOvers(match.innings1LegalBalls)})`,
        };
        overFinished = true;
      } else if (
        innings === 2 &&
        (wicketsAfter >= 10 ||
          legalBallsAfter >= maxLegalBalls ||
          (match.targetRuns !== null && match.innings2Runs >= match.targetRuns))
      ) {
        match.status = 'completed';
        inningsCompleted = {
          innings: 2,
          battingTeam: match.teamB,
          scoreText: `${match.innings2Runs}/${match.innings2Wickets} (${formatOvers(match.innings2LegalBalls)})`,
        };
        overFinished = true;
      }

      let overCompleted: CommitBallResult['overCompleted'] = null;
      let leaderboard: LeaderboardEntry[] | null = null;

      if (overFinished) {
        const agg = await this.balls
          .aggregate<{ total: number }>([
            { $match: { matchId, cycle: match.currentCycle, innings, over: overNum } },
            { $group: { _id: null, total: { $sum: '$totalRuns' } } },
          ])
          .toArray();
        const actualRuns = Number(agg[0]?.total ?? 0);
        const winningBucket = bucketForRuns(actualRuns);

        const pending = await this.predictions
          .find({ matchId, cycle: match.currentCycle, innings, over: overNum, status: 'pending' })
          .toArray();

        if (pending.length > 0) {
          await this.predictions.bulkWrite(
            pending.map((p) => ({
              updateOne: {
                filter: { _id: p._id },
                update: {
                  $set: {
                    points: scorePrediction(p.bucket, winningBucket),
                    status: 'scored' as const,
                    actualRuns,
                    winningBucket,
                  },
                },
              },
            })),
          );
        }

        overCompleted = { innings, over: overNum, actualRuns, winningBucket };
        leaderboard = await this.getLeaderboard(matchId);
      }

      match.updatedAt = now;
      await this.matches.updateOne(
        { id: matchId },
        {
          $set: {
            currentCycle: match.currentCycle,
            status: match.status,
            currentInnings: match.currentInnings,
            currentOver: match.currentOver,
            legalBallsInOver: match.legalBallsInOver,
            nextSeq: match.nextSeq,
            targetRuns: match.targetRuns,
            innings1Runs: match.innings1Runs,
            innings1Wickets: match.innings1Wickets,
            innings1LegalBalls: match.innings1LegalBalls,
            innings2Runs: match.innings2Runs,
            innings2Wickets: match.innings2Wickets,
            innings2LegalBalls: match.innings2LegalBalls,
            updatedAt: match.updatedAt,
          },
        },
      );

      return {
        ball: stripId(ballDoc),
        match,
        overCompleted,
        inningsCompleted,
        cycleReset,
        leaderboard,
      };
    });
  }

  async getBallsSince(matchId: string, sinceSeq: number, limit = 500): Promise<BallRecord[]> {
    const safeSince = Number.isFinite(sinceSeq) ? Math.max(0, Math.floor(sinceSeq)) : 0;
    const docs = await this.balls
      .find({ matchId, seq: { $gt: safeSince } })
      .sort({ seq: 1 })
      .limit(limit)
      .toArray();
    return docs.map(stripId);
  }

  async getCycleBalls(matchId: string, cycle: number): Promise<BallRecord[]> {
    const docs = await this.balls.find({ matchId, cycle }).sort({ seq: 1 }).toArray();
    return docs.map(stripId);
  }

  async updateBallCommentary(matchId: string, seq: number, text: string, source: 'ai' | 'fallback'): Promise<void> {
    await this.balls.updateOne(
      { matchId, seq },
      { $set: { commentary: text, commentarySource: source } },
    );
  }

  // --- Predictions & Leaderboard ---
  async createPrediction(params: {
    matchId: string;
    userId: string;
    innings: number;
    over: number;
    bucket: PredictionBucket;
  }): Promise<PredictionRecord> {
    const mDoc = await this.matches.findOne({ id: params.matchId });
    if (!mDoc) throw new NotFoundError(`Match '${params.matchId}' not found`);

    const match = stripId(mDoc);
    const lock = isOverLockedForPrediction(match, params.innings, params.over);
    if (lock.locked) throw new ConflictError(lock.reason ?? 'Over is locked for predictions');

    const id = randomUUID();
    const doc: PredictionDoc = {
      _id: id,
      id,
      matchId: params.matchId,
      cycle: match.currentCycle,
      userId: params.userId,
      innings: params.innings,
      over: params.over,
      bucket: params.bucket,
      points: null,
      status: 'pending',
      actualRuns: null,
      winningBucket: null,
      createdAt: new Date().toISOString(),
    };
    try {
      await this.predictions.insertOne(doc);
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new ConflictError(`You already submitted a prediction for innings ${params.innings}, over ${params.over}`);
      }
      throw err;
    }
    return stripId(doc);
  }

  async getUserPredictions(matchId: string, userId: string, cycle?: number): Promise<PredictionRecord[]> {
    const filter: Record<string, unknown> = { matchId, userId };
    if (cycle !== undefined) filter.cycle = cycle;
    const docs = await this.predictions
      .find(filter)
      .sort(cycle !== undefined ? { innings: -1, over: -1 } : { createdAt: -1 })
      .limit(30)
      .toArray();
    return docs.map(stripId);
  }

  async getLeaderboard(matchId: string, cycle?: number): Promise<LeaderboardEntry[]> {
    const matchFilter: Record<string, unknown> = { matchId };
    if (cycle !== undefined) matchFilter.cycle = cycle;

    const rows = await this.predictions
      .aggregate<{
        _id: string;
        points: number;
        exactHits: number;
        adjacentHits: number;
        totalScored: number;
        name: string;
      }>([
        { $match: matchFilter },
        {
          $group: {
            _id: '$userId',
            points: { $sum: { $ifNull: ['$points', 0] } },
            exactHits: { $sum: { $cond: [{ $eq: ['$points', 10] }, 1, 0] } },
            adjacentHits: { $sum: { $cond: [{ $eq: ['$points', 3] }, 1, 0] } },
            totalScored: { $sum: { $cond: [{ $eq: ['$status', 'scored'] }, 1, 0] } },
          },
        },
        {
          $lookup: {
            from: 'users',
            localField: '_id',
            foreignField: 'id',
            as: 'user',
          },
        },
        {
          $addFields: {
            name: { $ifNull: [{ $arrayElemAt: ['$user.name', 0] }, 'Fan'] },
          },
        },
        { $sort: { points: -1, exactHits: -1, adjacentHits: -1, name: 1 } },
      ])
      .toArray();

    return rows.map((r, i) => ({
      rank: i + 1,
      userId: r._id,
      name: r.name,
      points: r.points,
      exactHits: r.exactHits,
      adjacentHits: r.adjacentHits,
      totalScored: r.totalScored,
    }));
  }

  async seedScoredPrediction(params: {
    matchId: string;
    cycle: number;
    userId: string;
    innings: number;
    over: number;
    bucket: PredictionBucket;
    actualRuns: number;
    winningBucket: PredictionBucket;
    points: number;
  }): Promise<void> {
    const id = randomUUID();
    await this.predictions.updateOne(
      {
        matchId: params.matchId,
        cycle: params.cycle,
        userId: params.userId,
        innings: params.innings,
        over: params.over,
      },
      {
        $setOnInsert: {
          _id: id,
          id,
          matchId: params.matchId,
          cycle: params.cycle,
          userId: params.userId,
          innings: params.innings,
          over: params.over,
          bucket: params.bucket,
          points: params.points,
          status: 'scored' as const,
          actualRuns: params.actualRuns,
          winningBucket: params.winningBucket,
          createdAt: new Date().toISOString(),
        },
      },
      { upsert: true },
    );
  }

  // --- Chat ---
  async createChatMessage(params: {
    matchId: string;
    userId: string;
    userName: string;
    text: string;
  }): Promise<ChatMessageRecord> {
    const id = randomUUID();
    const doc: ChatDoc = {
      _id: id,
      id,
      matchId: params.matchId,
      userId: params.userId,
      userName: params.userName,
      text: params.text,
      createdAt: new Date().toISOString(),
    };
    await this.chat.insertOne(doc);
    return stripId(doc);
  }

  async getRecentChat(matchId: string, limit = 50): Promise<ChatMessageRecord[]> {
    const docs = await this.chat.find({ matchId }).sort({ createdAt: -1 }).limit(limit).toArray();
    return docs.map(stripId).reverse();
  }

  // --- Innings Summaries (G2) ---
  async saveInningsSummary(params: {
    matchId: string;
    cycle: number;
    innings: number;
    battingTeam: string;
    scoreText: string;
    highlights: string[];
    source: 'ai' | 'fallback';
  }): Promise<InningsSummaryRecord> {
    const id = randomUUID();
    const now = new Date().toISOString();
    await this.summaries.updateOne(
      { matchId: params.matchId, cycle: params.cycle, innings: params.innings },
      {
        $set: {
          battingTeam: params.battingTeam,
          scoreText: params.scoreText,
          highlights: params.highlights,
          source: params.source,
          createdAt: now,
        },
        $setOnInsert: { _id: id, id, matchId: params.matchId, cycle: params.cycle, innings: params.innings },
      },
      { upsert: true },
    );
    const saved = await this.summaries.findOne({
      matchId: params.matchId,
      cycle: params.cycle,
      innings: params.innings,
    });
    return stripId(saved!);
  }

  async getInningsSummaries(matchId: string, cycle?: number): Promise<InningsSummaryRecord[]> {
    const filter: Record<string, unknown> = { matchId };
    if (cycle !== undefined) filter.cycle = cycle;
    const docs = await this.summaries
      .find(filter)
      .sort(cycle !== undefined ? { innings: 1 } : { cycle: -1, innings: 1 })
      .limit(6)
      .toArray();
    return docs.map(stripId);
  }

  // --- Push Subscriptions (Bonus) ---
  async upsertPushSubscription(params: {
    userId: string | null;
    endpoint: string;
    p256dh: string;
    auth: string;
  }): Promise<PushSubscriptionRecord> {
    const id = randomUUID();
    const now = new Date().toISOString();
    await this.pushSubs.updateOne(
      { endpoint: params.endpoint },
      {
        $set: { userId: params.userId, p256dh: params.p256dh, auth: params.auth },
        $setOnInsert: { _id: id, id, endpoint: params.endpoint, createdAt: now },
      },
      { upsert: true },
    );
    const saved = await this.pushSubs.findOne({ endpoint: params.endpoint });
    return stripId(saved!);
  }

  async listPushSubscriptions(): Promise<PushSubscriptionRecord[]> {
    const docs = await this.pushSubs.find({}).toArray();
    return docs.map(stripId);
  }

  async deletePushSubscriptionByEndpoint(endpoint: string): Promise<void> {
    await this.pushSubs.deleteOne({ endpoint });
  }
}
