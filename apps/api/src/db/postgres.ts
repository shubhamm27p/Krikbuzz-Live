import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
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

const { Pool } = pg;

const toIso = (val: unknown) => (val instanceof Date ? val.toISOString() : String(val));

function mapUser(row: Record<string, unknown>): UserRow {
  return {
    id: String(row.id),
    email: String(row.email),
    passwordHash: String(row.password_hash),
    name: String(row.name),
    role: row.role as UserRole,
    createdAt: toIso(row.created_at),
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
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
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
    createdAt: toIso(row.created_at),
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
    createdAt: toIso(row.created_at),
  };
}

export class PostgresStore implements DatabaseStore {
  readonly driver = 'postgres' as const;
  private pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString, max: 20 });
  }

  async init(): Promise<void> {
    const dir = dirname(fileURLToPath(import.meta.url));
    const schema = readFileSync(join(dir, 'schema.sql'), 'utf-8');
    await this.pool.query(schema);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async createUser(params: { email: string; passwordHash: string; name: string; role: UserRole }): Promise<UserRow> {
    const id = randomUUID();
    const email = params.email.toLowerCase();
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO users (id, email, password_hash, name, role)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [id, email, params.passwordHash, params.name, params.role],
      );
      return mapUser(rows[0]);
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw new ConflictError('An account with this email already exists');
      }
      throw err;
    }
  }

  async findUserByEmail(email: string): Promise<UserRow | null> {
    const { rows } = await this.pool.query('SELECT * FROM users WHERE email = $1', [email.toLowerCase()]);
    return rows[0] ? mapUser(rows[0]) : null;
  }

  async findUserById(id: string): Promise<UserRow | null> {
    const { rows } = await this.pool.query('SELECT * FROM users WHERE id = $1', [id]);
    return rows[0] ? mapUser(rows[0]) : null;
  }

  async listMatches(): Promise<MatchRecord[]> {
    const { rows } = await this.pool.query('SELECT * FROM matches ORDER BY id ASC');
    return rows.map(mapMatch);
  }

  async getMatch(matchId: string): Promise<MatchRecord | null> {
    const { rows } = await this.pool.query('SELECT * FROM matches WHERE id = $1', [matchId]);
    return rows[0] ? mapMatch(rows[0]) : null;
  }

  async ensureMatch(params: {
    id: string;
    title: string;
    teamA: string;
    teamB: string;
    oversLimit: number;
  }): Promise<MatchRecord> {
    const { rows } = await this.pool.query(
      `INSERT INTO matches (id, title, team_a, team_b, overs_limit)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET id = EXCLUDED.id
       RETURNING *`,
      [params.id, params.title, params.teamA, params.teamB, params.oversLimit],
    );
    return mapMatch(rows[0]);
  }

  async commitBall(
    matchId: string,
    input: Required<Pick<BallInput, 'runsOffBat' | 'batter' | 'nonStriker' | 'bowler'>> & BallInput,
  ): Promise<CommitBallResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: mRows } = await client.query('SELECT * FROM matches WHERE id = $1 FOR UPDATE', [matchId]);
      if (!mRows[0]) throw new NotFoundError(`Match '${matchId}' not found`);

      const match = mapMatch(mRows[0]);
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
      const { rows: ballRows } = await client.query(
        `INSERT INTO balls (
          id, match_id, cycle, seq, innings, over_num, ball_in_over, is_legal,
          runs_off_bat, extras, extra_type, total_runs, is_wicket, wicket_type,
          dismissed_batter, batter, non_striker, bowler, batting_team, bowling_team,
          score_after, overs_after
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
        RETURNING *`,
        [
          ballId,
          matchId,
          match.currentCycle,
          seq,
          innings,
          overNum,
          ballInOver,
          outcome.isLegal,
          outcome.runsOffBat,
          outcome.extras,
          outcome.extraType,
          outcome.totalRuns,
          outcome.isWicket,
          outcome.isWicket ? (input.wicketType ?? 'caught') : null,
          outcome.isWicket ? (input.dismissedBatter ?? input.batter) : null,
          input.batter,
          input.nonStriker,
          input.bowler,
          battingTeam,
          bowlingTeam,
          scoreAfter,
          oversAfter,
        ],
      );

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
        const { rows: sumRows } = await client.query(
          `SELECT COALESCE(SUM(total_runs), 0) AS total
           FROM balls
           WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_num = $4`,
          [matchId, match.currentCycle, innings, overNum],
        );
        const actualRuns = Number(sumRows[0].total);
        const winningBucket = bucketForRuns(actualRuns);

        const { rows: pending } = await client.query(
          `SELECT id, bucket FROM predictions
           WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_num = $4 AND status = 'pending'`,
          [matchId, match.currentCycle, innings, overNum],
        );
        for (const p of pending) {
          const pts = scorePrediction(p.bucket as PredictionBucket, winningBucket);
          await client.query(
            `UPDATE predictions SET points = $1, status = 'scored', actual_runs = $2, winning_bucket = $3 WHERE id = $4`,
            [pts, actualRuns, winningBucket, p.id],
          );
        }
        overCompleted = { innings, over: overNum, actualRuns, winningBucket };
        leaderboard = await this.queryLeaderboard(client, matchId);
      }

      const { rows: updatedRows } = await client.query(
        `UPDATE matches SET
          current_cycle = $1, status = $2, current_innings = $3, current_over = $4,
          legal_balls_in_over = $5, next_seq = $6, target_runs = $7,
          innings1_runs = $8, innings1_wickets = $9, innings1_legal_balls = $10,
          innings2_runs = $11, innings2_wickets = $12, innings2_legal_balls = $13,
          updated_at = NOW()
         WHERE id = $14
         RETURNING *`,
        [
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
          matchId,
        ],
      );

      await client.query('COMMIT');
      return {
        ball: mapBall(ballRows[0]),
        match: mapMatch(updatedRows[0]),
        overCompleted,
        inningsCompleted,
        cycleReset,
        leaderboard,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getBallsSince(matchId: string, sinceSeq: number, limit = 500): Promise<BallRecord[]> {
    const safeSince = Number.isFinite(sinceSeq) ? Math.max(0, Math.floor(sinceSeq)) : 0;
    const { rows } = await this.pool.query(
      `SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC LIMIT $3`,
      [matchId, safeSince, limit],
    );
    return rows.map(mapBall);
  }

  async getCycleBalls(matchId: string, cycle: number): Promise<BallRecord[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC`,
      [matchId, cycle],
    );
    return rows.map(mapBall);
  }

  async updateBallCommentary(matchId: string, seq: number, text: string, source: 'ai' | 'fallback'): Promise<void> {
    await this.pool.query(
      'UPDATE balls SET commentary = $1, commentary_source = $2 WHERE match_id = $3 AND seq = $4',
      [text, source, matchId, seq],
    );
  }

  async createPrediction(params: {
    matchId: string;
    userId: string;
    innings: number;
    over: number;
    bucket: PredictionBucket;
  }): Promise<PredictionRecord> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: mRows } = await client.query('SELECT * FROM matches WHERE id = $1 FOR UPDATE', [params.matchId]);
      if (!mRows[0]) throw new NotFoundError(`Match '${params.matchId}' not found`);
      const match = mapMatch(mRows[0]);
      const lock = isOverLockedForPrediction(match, params.innings, params.over);
      if (lock.locked) throw new ConflictError(lock.reason ?? 'Over is locked for predictions');

      const id = randomUUID();
      const { rows } = await client.query(
        `INSERT INTO predictions (id, match_id, cycle, user_id, innings, over_num, bucket, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')
         RETURNING *`,
        [id, params.matchId, match.currentCycle, params.userId, params.innings, params.over, params.bucket],
      );
      await client.query('COMMIT');
      return mapPrediction(rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      if ((err as { code?: string }).code === '23505') {
        throw new ConflictError(`You already submitted a prediction for innings ${params.innings}, over ${params.over}`);
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async getUserPredictions(matchId: string, userId: string, cycle?: number): Promise<PredictionRecord[]> {
    const res =
      cycle !== undefined
        ? await this.pool.query(
            `SELECT p.*, u.name AS user_name FROM predictions p
             JOIN users u ON u.id = p.user_id
             WHERE p.match_id = $1 AND p.user_id = $2 AND p.cycle = $3
             ORDER BY p.innings DESC, p.over_num DESC`,
            [matchId, userId, cycle],
          )
        : await this.pool.query(
            `SELECT p.*, u.name AS user_name FROM predictions p
             JOIN users u ON u.id = p.user_id
             WHERE p.match_id = $1 AND p.user_id = $2
             ORDER BY p.created_at DESC LIMIT 30`,
            [matchId, userId],
          );
    return res.rows.map(mapPrediction);
  }

  private async queryLeaderboard(
    executor: pg.Pool | pg.PoolClient,
    matchId: string,
    cycle?: number,
  ): Promise<LeaderboardEntry[]> {
    const res =
      cycle !== undefined
        ? await executor.query(
            `SELECT u.id AS user_id, u.name AS name,
              COALESCE(SUM(COALESCE(p.points, 0)), 0) AS points,
              SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END) AS exact_hits,
              SUM(CASE WHEN p.points = 3 THEN 1 ELSE 0 END) AS adjacent_hits,
              SUM(CASE WHEN p.status = 'scored' THEN 1 ELSE 0 END) AS total_scored
             FROM predictions p
             JOIN users u ON u.id = p.user_id
             WHERE p.match_id = $1 AND p.cycle = $2
             GROUP BY u.id, u.name
             ORDER BY points DESC, exact_hits DESC, adjacent_hits DESC, u.name ASC`,
            [matchId, cycle],
          )
        : await executor.query(
            `SELECT u.id AS user_id, u.name AS name,
              COALESCE(SUM(COALESCE(p.points, 0)), 0) AS points,
              SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END) AS exact_hits,
              SUM(CASE WHEN p.points = 3 THEN 1 ELSE 0 END) AS adjacent_hits,
              SUM(CASE WHEN p.status = 'scored' THEN 1 ELSE 0 END) AS total_scored
             FROM predictions p
             JOIN users u ON u.id = p.user_id
             WHERE p.match_id = $1
             GROUP BY u.id, u.name
             ORDER BY points DESC, exact_hits DESC, adjacent_hits DESC, u.name ASC`,
            [matchId],
          );
    return res.rows.map((r, i) => ({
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
    return this.queryLeaderboard(this.pool, matchId, cycle);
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
    await this.pool.query(
      `INSERT INTO predictions
        (id, match_id, cycle, user_id, innings, over_num, bucket, points, status, actual_runs, winning_bucket)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'scored', $9, $10)
       ON CONFLICT (match_id, cycle, user_id, innings, over_num) DO NOTHING`,
      [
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
      ],
    );
  }

  async createChatMessage(params: { matchId: string; userId: string; userName: string; text: string }): Promise<ChatMessageRecord> {
    const id = randomUUID();
    const { rows } = await this.pool.query(
      `INSERT INTO chat_messages (id, match_id, user_id, user_name, text)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [id, params.matchId, params.userId, params.userName, params.text],
    );
    const r = rows[0];
    return {
      id: String(r.id),
      matchId: String(r.match_id),
      userId: String(r.user_id),
      userName: String(r.user_name),
      text: String(r.text),
      createdAt: toIso(r.created_at),
    };
  }

  async getRecentChat(matchId: string, limit = 50): Promise<ChatMessageRecord[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM chat_messages WHERE match_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [matchId, limit],
    );
    return rows
      .map((r) => ({
        id: String(r.id),
        matchId: String(r.match_id),
        userId: String(r.user_id),
        userName: String(r.user_name),
        text: String(r.text),
        createdAt: toIso(r.created_at),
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
    const { rows } = await this.pool.query(
      `INSERT INTO innings_summaries (id, match_id, cycle, innings, batting_team, score_text, highlights_json, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (match_id, cycle, innings)
       DO UPDATE SET score_text = EXCLUDED.score_text, highlights_json = EXCLUDED.highlights_json, source = EXCLUDED.source
       RETURNING *`,
      [id, params.matchId, params.cycle, params.innings, params.battingTeam, params.scoreText, JSON.stringify(params.highlights), params.source],
    );
    const r = rows[0];
    return {
      id: String(r.id),
      matchId: String(r.match_id),
      cycle: Number(r.cycle),
      innings: Number(r.innings),
      battingTeam: String(r.batting_team),
      scoreText: String(r.score_text),
      highlights: JSON.parse(String(r.highlights_json)) as string[],
      source: r.source as 'ai' | 'fallback',
      createdAt: toIso(r.created_at),
    };
  }

  async getInningsSummaries(matchId: string, cycle?: number): Promise<InningsSummaryRecord[]> {
    const res =
      cycle !== undefined
        ? await this.pool.query(
            `SELECT * FROM innings_summaries WHERE match_id = $1 AND cycle = $2 ORDER BY innings ASC`,
            [matchId, cycle],
          )
        : await this.pool.query(
            `SELECT * FROM innings_summaries WHERE match_id = $1 ORDER BY cycle DESC, innings ASC LIMIT 6`,
            [matchId],
          );
    return res.rows.map((r) => ({
      id: String(r.id),
      matchId: String(r.match_id),
      cycle: Number(r.cycle),
      innings: Number(r.innings),
      battingTeam: String(r.batting_team),
      scoreText: String(r.score_text),
      highlights: JSON.parse(String(r.highlights_json)) as string[],
      source: r.source as 'ai' | 'fallback',
      createdAt: toIso(r.created_at),
    }));
  }

  async upsertPushSubscription(params: {
    userId: string | null;
    endpoint: string;
    p256dh: string;
    auth: string;
  }): Promise<PushSubscriptionRecord> {
    const id = randomUUID();
    const { rows } = await this.pool.query(
      `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (endpoint)
       DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth
       RETURNING *`,
      [id, params.userId, params.endpoint, params.p256dh, params.auth],
    );
    const r = rows[0];
    return {
      id: String(r.id),
      userId: r.user_id ? String(r.user_id) : null,
      endpoint: String(r.endpoint),
      p256dh: String(r.p256dh),
      auth: String(r.auth),
      createdAt: toIso(r.created_at),
    };
  }

  async listPushSubscriptions(): Promise<PushSubscriptionRecord[]> {
    const { rows } = await this.pool.query('SELECT * FROM push_subscriptions');
    return rows.map((r) => ({
      id: String(r.id),
      userId: r.user_id ? String(r.user_id) : null,
      endpoint: String(r.endpoint),
      p256dh: String(r.p256dh),
      auth: String(r.auth),
      createdAt: toIso(r.created_at),
    }));
  }

  async deletePushSubscriptionByEndpoint(endpoint: string): Promise<void> {
    await this.pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
  }
}
