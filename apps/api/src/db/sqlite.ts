import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  bucketForRuns,
  computeBallOutcome,
  formatOvers,
  isOverLockedForPrediction,
  scorePrediction,
  type BallInput,
  type BallRecord,
  type ChatMessageRecord,
  type ExtraType,
  type InningsSummaryRecord,
  type LeaderboardEntry,
  type MatchRecord,
  type PredictionBucket,
  type PredictionRecord,
  type UserRole,
  type WicketType,
} from '@krikbuzz/shared';
import {
  ConflictError,
  NotFoundError,
  type CommitBallResult,
  type DatabaseStore,
  type PushSubscriptionRecord,
  type UserRow,
} from './types.js';

function mapUser(row: Record<string, unknown>): UserRow {
  return {
    id: String(row.id),
    email: String(row.email),
    passwordHash: String(row.password_hash),
    name: String(row.name),
    role: row.role as UserRole,
    createdAt: String(row.created_at),
  };
}

function mapMatch(row: Record<string, unknown>): MatchRecord {
  return {
    id: String(row.id),
    title: String(row.title),
    teamA: String(row.team_a),
    teamB: String(row.team_b),
    oversLimit: Number(row.overs_limit),
    currentCycle: Number(row.current_cycle),
    status: row.status as MatchRecord['status'],
    currentInnings: Number(row.current_innings),
    currentOver: Number(row.current_over),
    legalBallsInOver: Number(row.legal_balls_in_over),
    nextSeq: Number(row.next_seq),
    targetRuns: row.target_runs === null || row.target_runs === undefined ? null : Number(row.target_runs),
    innings1Runs: Number(row.innings1_runs),
    innings1Wickets: Number(row.innings1_wickets),
    innings1LegalBalls: Number(row.innings1_legal_balls),
    innings2Runs: Number(row.innings2_runs),
    innings2Wickets: Number(row.innings2_wickets),
    innings2LegalBalls: Number(row.innings2_legal_balls),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapBall(row: Record<string, unknown>): BallRecord {
  return {
    id: String(row.id),
    matchId: String(row.match_id),
    cycle: Number(row.cycle),
    seq: Number(row.seq),
    innings: Number(row.innings),
    over: Number(row.over_num),
    ballInOver: Number(row.ball_in_over),
    isLegal: Boolean(row.is_legal),
    runsOffBat: Number(row.runs_off_bat),
    extras: Number(row.extras),
    extraType: row.extra_type as ExtraType,
    totalRuns: Number(row.total_runs),
    isWicket: Boolean(row.is_wicket),
    wicketType: (row.wicket_type as WicketType | null) ?? null,
    dismissedBatter: row.dismissed_batter ? String(row.dismissed_batter) : null,
    batter: String(row.batter),
    nonStriker: String(row.non_striker),
    bowler: String(row.bowler),
    battingTeam: String(row.batting_team),
    bowlingTeam: String(row.bowling_team),
    scoreAfter: String(row.score_after),
    oversAfter: String(row.overs_after),
    commentary: row.commentary ? String(row.commentary) : null,
    commentarySource: (row.commentary_source as 'ai' | 'fallback' | null) ?? null,
    createdAt: String(row.created_at),
  };
}

function mapPrediction(row: Record<string, unknown>): PredictionRecord {
  return {
    id: String(row.id),
    matchId: String(row.match_id),
    cycle: Number(row.cycle),
    userId: String(row.user_id),
    userName: row.user_name ? String(row.user_name) : undefined,
    innings: Number(row.innings),
    over: Number(row.over_num),
    bucket: row.bucket as PredictionBucket,
    points: row.points === null || row.points === undefined ? null : Number(row.points),
    status: row.status as 'pending' | 'scored',
    actualRuns: row.actual_runs === null || row.actual_runs === undefined ? null : Number(row.actual_runs),
    winningBucket: (row.winning_bucket as PredictionBucket | null) ?? null,
    createdAt: String(row.created_at),
  };
}

export class SqliteStore implements DatabaseStore {
  readonly driver = 'sqlite' as const;
  private db: DatabaseSync;

  constructor(private readonly filePath: string) {
    if (filePath !== ':memory:') {
      mkdirSync(dirname(filePath), { recursive: true });
    }
    this.db = new DatabaseSync(filePath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
  }

  async init(): Promise<void> {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('fan', 'admin')) DEFAULT 'fan',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS matches (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        team_a TEXT NOT NULL,
        team_b TEXT NOT NULL,
        overs_limit INTEGER NOT NULL DEFAULT 5,
        current_cycle INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL CHECK (status IN ('live', 'innings_break', 'completed')) DEFAULT 'live',
        current_innings INTEGER NOT NULL DEFAULT 1,
        current_over INTEGER NOT NULL DEFAULT 1,
        legal_balls_in_over INTEGER NOT NULL DEFAULT 0,
        next_seq INTEGER NOT NULL DEFAULT 0,
        target_runs INTEGER,
        innings1_runs INTEGER NOT NULL DEFAULT 0,
        innings1_wickets INTEGER NOT NULL DEFAULT 0,
        innings1_legal_balls INTEGER NOT NULL DEFAULT 0,
        innings2_runs INTEGER NOT NULL DEFAULT 0,
        innings2_wickets INTEGER NOT NULL DEFAULT 0,
        innings2_legal_balls INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS balls (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        cycle INTEGER NOT NULL,
        seq INTEGER NOT NULL,
        innings INTEGER NOT NULL,
        over_num INTEGER NOT NULL,
        ball_in_over INTEGER NOT NULL,
        is_legal INTEGER NOT NULL,
        runs_off_bat INTEGER NOT NULL,
        extras INTEGER NOT NULL,
        extra_type TEXT NOT NULL,
        total_runs INTEGER NOT NULL,
        is_wicket INTEGER NOT NULL,
        wicket_type TEXT,
        dismissed_batter TEXT,
        batter TEXT NOT NULL,
        non_striker TEXT NOT NULL,
        bowler TEXT NOT NULL,
        batting_team TEXT NOT NULL,
        bowling_team TEXT NOT NULL,
        score_after TEXT NOT NULL,
        overs_after TEXT NOT NULL,
        commentary TEXT,
        commentary_source TEXT,
        created_at TEXT NOT NULL,
        UNIQUE (match_id, seq)
      );

      CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq ASC);
      CREATE INDEX IF NOT EXISTS idx_balls_match_cycle ON balls(match_id, cycle, seq ASC);

      CREATE TABLE IF NOT EXISTS predictions (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        cycle INTEGER NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        innings INTEGER NOT NULL,
        over_num INTEGER NOT NULL,
        bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
        points INTEGER,
        status TEXT NOT NULL CHECK (status IN ('pending', 'scored')) DEFAULT 'pending',
        actual_runs INTEGER,
        winning_bucket TEXT,
        created_at TEXT NOT NULL,
        UNIQUE (match_id, cycle, user_id, innings, over_num)
      );

      CREATE INDEX IF NOT EXISTS idx_predictions_lookup ON predictions(match_id, cycle, innings, over_num);

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        user_name TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_chat_match_time ON chat_messages(match_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS innings_summaries (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        cycle INTEGER NOT NULL,
        innings INTEGER NOT NULL,
        batting_team TEXT NOT NULL,
        score_text TEXT NOT NULL,
        highlights_json TEXT NOT NULL,
        source TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (match_id, cycle, innings)
      );

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  async close(): Promise<void> {
    this.db.close();
  }

  async createUser(params: { email: string; passwordHash: string; name: string; role: UserRole }): Promise<UserRow> {
    const id = randomUUID();
    const now = new Date().toISOString();
    const email = params.email.toLowerCase();
    try {
      this.db
        .prepare(
          `INSERT INTO users (id, email, password_hash, name, role, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(id, email, params.passwordHash, params.name, params.role, now);
    } catch (err) {
      if (String(err).includes('UNIQUE')) {
        throw new ConflictError('An account with this email already exists');
      }
      throw err;
    }
    return {
      id,
      email,
      passwordHash: params.passwordHash,
      name: params.name,
      role: params.role,
      createdAt: now,
    };
  }

  async findUserByEmail(email: string): Promise<UserRow | null> {
    const row = this.db
      .prepare('SELECT * FROM users WHERE email = ?')
      .get(email.toLowerCase()) as Record<string, unknown> | undefined;
    return row ? mapUser(row) : null;
  }

  async findUserById(id: string): Promise<UserRow | null> {
    const row = this.db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? mapUser(row) : null;
  }

  async listMatches(): Promise<MatchRecord[]> {
    const rows = this.db.prepare('SELECT * FROM matches ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    return rows.map(mapMatch);
  }

  async getMatch(matchId: string): Promise<MatchRecord | null> {
    const row = this.db
      .prepare('SELECT * FROM matches WHERE id = ?')
      .get(matchId) as Record<string, unknown> | undefined;
    return row ? mapMatch(row) : null;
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
    this.db
      .prepare(
        `INSERT INTO matches (id, title, team_a, team_b, overs_limit, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(params.id, params.title, params.teamA, params.teamB, params.oversLimit, now, now);
    return (await this.getMatch(params.id))!;
  }

  async commitBall(
    matchId: string,
    input: Required<Pick<BallInput, 'runsOffBat' | 'batter' | 'nonStriker' | 'bowler'>> & BallInput,
  ): Promise<CommitBallResult> {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const row = this.db
        .prepare('SELECT * FROM matches WHERE id = ?')
        .get(matchId) as Record<string, unknown> | undefined;
      if (!row) {
        throw new NotFoundError(`Match '${matchId}' not found`);
      }

      const match = mapMatch(row);
      const now = new Date().toISOString();
      let cycleReset = false;

      // If previous cycle finished, start a fresh match cycle WITHOUT resetting monotonic next_seq!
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
      this.db
        .prepare(
          `INSERT INTO balls (
            id, match_id, cycle, seq, innings, over_num, ball_in_over, is_legal,
            runs_off_bat, extras, extra_type, total_runs, is_wicket, wicket_type,
            dismissed_batter, batter, non_striker, bowler, batting_team, bowling_team,
            score_after, overs_after, commentary, commentary_source, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
        )
        .run(
          ballId,
          matchId,
          match.currentCycle,
          seq,
          innings,
          overNum,
          ballInOver,
          outcome.isLegal ? 1 : 0,
          outcome.runsOffBat,
          outcome.extras,
          outcome.extraType,
          outcome.totalRuns,
          outcome.isWicket ? 1 : 0,
          outcome.isWicket ? (input.wicketType ?? 'caught') : null,
          outcome.isWicket ? (input.dismissedBatter ?? input.batter) : null,
          input.batter,
          input.nonStriker,
          input.bowler,
          battingTeam,
          bowlingTeam,
          scoreAfter,
          oversAfter,
          now,
        );

      // Advance over / innings state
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
        overFinished = true; // score partial final over if all out mid-over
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
        const sumRow = this.db
          .prepare(
            `SELECT COALESCE(SUM(total_runs), 0) AS total
             FROM balls
             WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ?`,
          )
          .get(matchId, match.currentCycle, innings, overNum) as { total: number };
        const actualRuns = Number(sumRow.total);
        const winningBucket = bucketForRuns(actualRuns);

        const pending = this.db
          .prepare(
            `SELECT id, bucket FROM predictions
             WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ? AND status = 'pending'`,
          )
          .all(matchId, match.currentCycle, innings, overNum) as Array<{ id: string; bucket: PredictionBucket }>;

        const updateStmt = this.db.prepare(
          `UPDATE predictions
           SET points = ?, status = 'scored', actual_runs = ?, winning_bucket = ?
           WHERE id = ?`,
        );
        for (const p of pending) {
          const pts = scorePrediction(p.bucket, winningBucket);
          updateStmt.run(pts, actualRuns, winningBucket, p.id);
        }

        overCompleted = { innings, over: overNum, actualRuns, winningBucket };
        leaderboard = this.queryLeaderboardSync(matchId);
      }

      match.updatedAt = now;
      this.db
        .prepare(
          `UPDATE matches SET
            current_cycle = ?, status = ?, current_innings = ?, current_over = ?,
            legal_balls_in_over = ?, next_seq = ?, target_runs = ?,
            innings1_runs = ?, innings1_wickets = ?, innings1_legal_balls = ?,
            innings2_runs = ?, innings2_wickets = ?, innings2_legal_balls = ?,
            updated_at = ?
           WHERE id = ?`,
        )
        .run(
          match.currentCycle,
          match.status,
          match.currentInnings,
          match.currentOver,
          match.legalBallsInOver,
          match.nextSeq,
          match.targetRuns,
          match.innings1Runs,
          match.innings1Wickets,
          match.innings1LegalBalls,
          match.innings2Runs,
          match.innings2Wickets,
          match.innings2LegalBalls,
          match.updatedAt,
          matchId,
        );

      this.db.exec('COMMIT;');

      const ballRow = this.db.prepare('SELECT * FROM balls WHERE id = ?').get(ballId) as Record<string, unknown>;
      return {
        ball: mapBall(ballRow),
        match,
        overCompleted,
        inningsCompleted,
        cycleReset,
        leaderboard,
      };
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  async getBallsSince(matchId: string, sinceSeq: number, limit = 500): Promise<BallRecord[]> {
    const safeSince = Number.isFinite(sinceSeq) ? Math.max(0, Math.floor(sinceSeq)) : 0;
    const rows = this.db
      .prepare(
        `SELECT * FROM balls
         WHERE match_id = ? AND seq > ?
         ORDER BY seq ASC
         LIMIT ?`,
      )
      .all(matchId, safeSince, limit) as Array<Record<string, unknown>>;
    return rows.map(mapBall);
  }

  async getCycleBalls(matchId: string, cycle: number): Promise<BallRecord[]> {
    const rows = this.db
      .prepare(
        `SELECT * FROM balls
         WHERE match_id = ? AND cycle = ?
         ORDER BY seq ASC`,
      )
      .all(matchId, cycle) as Array<Record<string, unknown>>;
    return rows.map(mapBall);
  }

  async updateBallCommentary(matchId: string, seq: number, text: string, source: 'ai' | 'fallback'): Promise<void> {
    this.db
      .prepare('UPDATE balls SET commentary = ?, commentary_source = ? WHERE match_id = ? AND seq = ?')
      .run(text, source, matchId, seq);
  }

  async createPrediction(params: {
    matchId: string;
    userId: string;
    innings: number;
    over: number;
    bucket: PredictionBucket;
  }): Promise<PredictionRecord> {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const mRow = this.db
        .prepare('SELECT * FROM matches WHERE id = ?')
        .get(params.matchId) as Record<string, unknown> | undefined;
      if (!mRow) throw new NotFoundError(`Match '${params.matchId}' not found`);

      const match = mapMatch(mRow);
      const lock = isOverLockedForPrediction(match, params.innings, params.over);
      if (lock.locked) {
        throw new ConflictError(lock.reason ?? 'Over is locked for predictions');
      }

      const id = randomUUID();
      const now = new Date().toISOString();
      try {
        this.db
          .prepare(
            `INSERT INTO predictions (id, match_id, cycle, user_id, innings, over_num, bucket, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
          )
          .run(id, params.matchId, match.currentCycle, params.userId, params.innings, params.over, params.bucket, now);
      } catch (err) {
        if (String(err).includes('UNIQUE')) {
          throw new ConflictError(`You already submitted a prediction for innings ${params.innings}, over ${params.over}`);
        }
        throw err;
      }

      this.db.exec('COMMIT;');
      const row = this.db.prepare('SELECT * FROM predictions WHERE id = ?').get(id) as Record<string, unknown>;
      return mapPrediction(row);
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  async getUserPredictions(matchId: string, userId: string, cycle?: number): Promise<PredictionRecord[]> {
    const rows = (
      cycle !== undefined
        ? this.db
            .prepare(
              `SELECT p.*, u.name AS user_name FROM predictions p
               JOIN users u ON u.id = p.user_id
               WHERE p.match_id = ? AND p.user_id = ? AND p.cycle = ?
               ORDER BY p.innings DESC, p.over_num DESC`,
            )
            .all(matchId, userId, cycle)
        : this.db
            .prepare(
              `SELECT p.*, u.name AS user_name FROM predictions p
               JOIN users u ON u.id = p.user_id
               WHERE p.match_id = ? AND p.user_id = ?
               ORDER BY p.created_at DESC
               LIMIT 30`,
            )
            .all(matchId, userId)
    ) as Array<Record<string, unknown>>;
    return rows.map(mapPrediction);
  }

  private queryLeaderboardSync(matchId: string, cycle?: number): LeaderboardEntry[] {
    const rows = (
      cycle !== undefined
        ? this.db
            .prepare(
              `SELECT u.id AS user_id, u.name AS name,
                COALESCE(SUM(COALESCE(p.points, 0)), 0) AS points,
                SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END) AS exact_hits,
                SUM(CASE WHEN p.points = 3 THEN 1 ELSE 0 END) AS adjacent_hits,
                SUM(CASE WHEN p.status = 'scored' THEN 1 ELSE 0 END) AS total_scored
               FROM predictions p
               JOIN users u ON u.id = p.user_id
               WHERE p.match_id = ? AND p.cycle = ?
               GROUP BY u.id, u.name
               ORDER BY points DESC, exact_hits DESC, adjacent_hits DESC, u.name ASC`,
            )
            .all(matchId, cycle)
        : this.db
            .prepare(
              `SELECT u.id AS user_id, u.name AS name,
                COALESCE(SUM(COALESCE(p.points, 0)), 0) AS points,
                SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END) AS exact_hits,
                SUM(CASE WHEN p.points = 3 THEN 1 ELSE 0 END) AS adjacent_hits,
                SUM(CASE WHEN p.status = 'scored' THEN 1 ELSE 0 END) AS total_scored
               FROM predictions p
               JOIN users u ON u.id = p.user_id
               WHERE p.match_id = ?
               GROUP BY u.id, u.name
               ORDER BY points DESC, exact_hits DESC, adjacent_hits DESC, u.name ASC`,
            )
            .all(matchId)
    ) as Array<Record<string, unknown>>;

    return rows.map((r, i) => ({
      rank: i + 1,
      userId: String(r.user_id),
      name: String(r.name),
      points: Number(r.points),
      exactHits: Number(r.exact_hits),
      adjacentHits: Number(r.adjacent_hits),
      totalScored: Number(r.total_scored),
    }));
  }

  async getLeaderboard(matchId: string, cycle?: number): Promise<LeaderboardEntry[]> {
    return this.queryLeaderboardSync(matchId, cycle);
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
    this.db
      .prepare(
        `INSERT OR IGNORE INTO predictions
          (id, match_id, cycle, user_id, innings, over_num, bucket, points, status, actual_runs, winning_bucket, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'scored', ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        params.matchId,
        params.cycle,
        params.userId,
        params.innings,
        params.over,
        params.bucket,
        params.points,
        params.actualRuns,
        params.winningBucket,
        new Date().toISOString(),
      );
  }

  async createChatMessage(params: { matchId: string; userId: string; userName: string; text: string }): Promise<ChatMessageRecord> {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO chat_messages (id, match_id, user_id, user_name, text, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, params.matchId, params.userId, params.userName, params.text, now);
    return {
      id,
      matchId: params.matchId,
      userId: params.userId,
      userName: params.userName,
      text: params.text,
      createdAt: now,
    };
  }

  async getRecentChat(matchId: string, limit = 50): Promise<ChatMessageRecord[]> {
    const rows = this.db
      .prepare(
        `SELECT * FROM chat_messages
         WHERE match_id = ?
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(matchId, limit) as Array<Record<string, unknown>>;
    return rows
      .map((r) => ({
        id: String(r.id),
        matchId: String(r.match_id),
        userId: String(r.user_id),
        userName: String(r.user_name),
        text: String(r.text),
        createdAt: String(r.created_at),
      }))
      .reverse();
  }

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
    this.db
      .prepare(
        `INSERT OR REPLACE INTO innings_summaries
          (id, match_id, cycle, innings, batting_team, score_text, highlights_json, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.matchId,
        params.cycle,
        params.innings,
        params.battingTeam,
        params.scoreText,
        JSON.stringify(params.highlights),
        params.source,
        now,
      );
    return { ...params, id, createdAt: now };
  }

  async getInningsSummaries(matchId: string, cycle?: number): Promise<InningsSummaryRecord[]> {
    const rows = (
      cycle !== undefined
        ? this.db
            .prepare(
              `SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? ORDER BY innings ASC`,
            )
            .all(matchId, cycle)
        : this.db
            .prepare(
              `SELECT * FROM innings_summaries WHERE match_id = ? ORDER BY cycle DESC, innings ASC LIMIT 6`,
            )
            .all(matchId)
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      matchId: String(r.match_id),
      cycle: Number(r.cycle),
      innings: Number(r.innings),
      battingTeam: String(r.batting_team),
      scoreText: String(r.score_text),
      highlights: JSON.parse(String(r.highlights_json)) as string[],
      source: r.source as 'ai' | 'fallback',
      createdAt: String(r.created_at),
    }));
  }

  async upsertPushSubscription(params: {
    userId: string | null;
    endpoint: string;
    p256dh: string;
    auth: string;
  }): Promise<PushSubscriptionRecord> {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
      )
      .run(id, params.userId, params.endpoint, params.p256dh, params.auth, now);
    const row = this.db
      .prepare('SELECT * FROM push_subscriptions WHERE endpoint = ?')
      .get(params.endpoint) as Record<string, unknown>;
    return {
      id: String(row.id),
      userId: row.user_id ? String(row.user_id) : null,
      endpoint: String(row.endpoint),
      p256dh: String(row.p256dh),
      auth: String(row.auth),
      createdAt: String(row.created_at),
    };
  }

  async listPushSubscriptions(): Promise<PushSubscriptionRecord[]> {
    const rows = this.db.prepare('SELECT * FROM push_subscriptions').all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      userId: r.user_id ? String(r.user_id) : null,
      endpoint: String(r.endpoint),
      p256dh: String(r.p256dh),
      auth: String(r.auth),
      createdAt: String(r.created_at),
    }));
  }

  async deletePushSubscriptionByEndpoint(endpoint: string): Promise<void> {
    this.db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
  }
}
