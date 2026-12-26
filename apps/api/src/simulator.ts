import {
  buildMatchFacts,
  buildScoreboard,
  type BallInput,
  type WicketType,
} from '@krikbuzz/shared';
import { generateBallCommentary } from './ai/commentary.js';
import type { AIProvider } from './ai/provider.js';
import type { AIRequestQueue } from './ai/queue.js';
import { generateInningsSummary } from './ai/summary.js';
import type { CommitBallResult, DatabaseStore } from './db/index.js';
import type { PubSubBus } from './pubsub.js';
import type { PushService } from './push.js';

const TEAM_A_BATTERS = [
  'Virat Kohli',
  'Rohit Sharma',
  'Suryakumar Yadav',
  'Rishabh Pant',
  'Hardik Pandya',
  'Ravindra Jadeja',
  'Axar Patel',
  'Nikhil Rao',
  'Karan Malhotra',
  'Siddharth Joshi',
  'Devendra Kulkarni',
];

const TEAM_B_BATTERS = [
  'Shubman Gill',
  'Yashasvi Jaiswal',
  'KL Rahul',
  'Shreyas Iyer',
  'Sanju Samson',
  'Shivam Dube',
  'Washington Sundar',
  'Pranav Shetty',
  'Vikram Deshmukh',
  'Arjun Mehta',
  'Raghav Bansal',
];

const TEAM_A_BOWLERS = ['Karan Malhotra', 'Siddharth Joshi', 'Devendra Kulkarni', 'Nikhil Rao', 'Manish Chauhan'];
const TEAM_B_BOWLERS = ['Vikram Deshmukh', 'Arjun Mehta', 'Raghav Bansal', 'Pranav Shetty', 'Harsh Tiwari'];

const WICKET_TYPES: WicketType[] = ['caught', 'bowled', 'lbw', 'caught', 'run out', 'stumped'];

interface LineupState {
  cycle: number;
  innings: number;
  strikerIdx: number;
  nonStrikerIdx: number;
  nextBatIdx: number;
}

export class BallPipeline {
  private lineupByMatch = new Map<string, LineupState>();

  constructor(
    private readonly db: DatabaseStore,
    private readonly pubsub: PubSubBus,
    private readonly aiProvider: AIProvider,
    private readonly aiQueue: AIRequestQueue,
    private readonly pushService: PushService,
  ) {}

  private pickLineup(matchId: string, cycle: number, innings: number): { batter: string; nonStriker: string; bowler: string; state: LineupState; batters: string[] } {
    const batters = innings === 1 ? TEAM_A_BATTERS : TEAM_B_BATTERS;
    const bowlers = innings === 1 ? TEAM_B_BOWLERS : TEAM_A_BOWLERS;

    let state = this.lineupByMatch.get(matchId);
    if (!state || state.cycle !== cycle || state.innings !== innings) {
      state = { cycle, innings, strikerIdx: 0, nonStrikerIdx: 1, nextBatIdx: 2 };
      this.lineupByMatch.set(matchId, state);
    }

    const batter = batters[state.strikerIdx % batters.length];
    const nonStriker = batters[state.nonStrikerIdx % batters.length];
    const bowler = bowlers[Math.floor(Math.random() * bowlers.length)];
    return { batter, nonStriker, bowler, state, batters };
  }

  private generateRandomBallInput(matchId: string, cycle: number, innings: number, currentOver: number): Required<Pick<BallInput, 'runsOffBat' | 'batter' | 'nonStriker' | 'bowler'>> & BallInput {
    const { batter, nonStriker, state } = this.pickLineup(matchId, cycle, innings);
    const bowlers = innings === 1 ? TEAM_B_BOWLERS : TEAM_A_BOWLERS;
    const bowler = bowlers[(currentOver - 1) % bowlers.length];

      const roll = Math.random();
    if (roll < 0.04) {
      return { runsOffBat: 0, extras: 1, extraType: 'wd', batter, nonStriker, bowler };
    }
    if (roll < 0.065) {
      const nbRuns = Math.random() < 0.35 ? 4 : Math.random() < 0.5 ? 1 : 0;
      return { runsOffBat: nbRuns, extras: 1, extraType: 'nb', batter, nonStriker, bowler };
    }
    if (roll < 0.09) {
      return { runsOffBat: 0, extras: Math.random() < 0.7 ? 1 : 2, extraType: 'lb', batter, nonStriker, bowler };
    }
    // Give Virat Kohli an extra aggressive batting profile & lower wicket chance in demo
    const isVirat = batter === 'Virat Kohli';
    const wicketThreshold = isVirat ? 0.12 : 0.165;
    if (roll < wicketThreshold) {
      const wicketType = WICKET_TYPES[Math.floor(Math.random() * WICKET_TYPES.length)];
      return {
        runsOffBat: 0,
        extraType: 'none',
        isWicket: true,
        wicketType,
        dismissedBatter: batter,
        batter,
        nonStriker,
        bowler,
      };
    }
    if (isVirat) {
      if (roll < 0.25) return { runsOffBat: 0, extraType: 'none', batter, nonStriker, bowler };
      if (roll < 0.48) return { runsOffBat: 1, extraType: 'none', batter, nonStriker, bowler };
      if (roll < 0.60) return { runsOffBat: 2, extraType: 'none', batter, nonStriker, bowler };
      if (roll < 0.84) return { runsOffBat: 4, extraType: 'none', batter, nonStriker, bowler };
      return { runsOffBat: 6, extraType: 'none', batter, nonStriker, bowler };
    }
    if (roll < 0.38) return { runsOffBat: 0, extraType: 'none', batter, nonStriker, bowler };
    if (roll < 0.67) return { runsOffBat: 1, extraType: 'none', batter, nonStriker, bowler };
    if (roll < 0.78) return { runsOffBat: 2, extraType: 'none', batter, nonStriker, bowler };
    if (roll < 0.81) return { runsOffBat: 3, extraType: 'none', batter, nonStriker, bowler };
    if (roll < 0.93) return { runsOffBat: 4, extraType: 'none', batter, nonStriker, bowler };
    // Rotate only after commit below — keep state clean
    void state;
    return { runsOffBat: 6, extraType: 'none', batter, nonStriker, bowler };
  }

  private rotateLineupAfterBall(matchId: string, result: CommitBallResult): void {
    const state = this.lineupByMatch.get(matchId);
    if (!state) return;

    if (result.ball.isWicket) {
      state.strikerIdx = Math.min(state.nextBatIdx, TEAM_A_BATTERS.length - 1);
      state.nextBatIdx += 1;
    } else if (result.ball.runsOffBat % 2 === 1) {
      [state.strikerIdx, state.nonStrikerIdx] = [state.nonStrikerIdx, state.strikerIdx];
    }

    if (result.overCompleted) {
      [state.strikerIdx, state.nonStrikerIdx] = [state.nonStrikerIdx, state.strikerIdx];
    }
  }

  /**
   * Commits one delivery, broadcasts it IMMEDIATELY (<20ms), and triggers
   * async non-blocking AI commentary, innings summary (G2), and push alerts (Bonus).
   */
  async deliverBall(matchId: string, override?: Partial<BallInput>): Promise<CommitBallResult> {
    const current = await this.db.getMatch(matchId);
    if (!current) {
      throw new Error(`Match '${matchId}' not found`);
    }

    const effectiveCycle = current.status === 'completed' ? current.currentCycle + 1 : current.currentCycle;
    const effectiveInnings =
      current.status === 'completed' ? 1 : current.status === 'innings_break' ? 2 : current.currentInnings;
    const effectiveOver =
      current.status === 'completed' || current.status === 'innings_break' ? 1 : current.currentOver;

    const generated = this.generateRandomBallInput(matchId, effectiveCycle, effectiveInnings, effectiveOver);
    const input = {
      runsOffBat: override?.runsOffBat ?? generated.runsOffBat,
      extras: override?.extras ?? generated.extras,
      extraType: override?.extraType ?? generated.extraType,
      isWicket: override?.isWicket ?? generated.isWicket,
      wicketType: override?.wicketType ?? generated.wicketType,
      dismissedBatter: override?.dismissedBatter ?? (override?.isWicket ? (override.batter ?? generated.batter) : generated.dismissedBatter),
      batter: override?.batter ?? generated.batter,
      nonStriker: override?.nonStriker ?? generated.nonStriker,
      bowler: override?.bowler ?? generated.bowler,
    };

    const result = await this.db.commitBall(matchId, input);
    this.rotateLineupAfterBall(matchId, result);

    const scoreboard = buildScoreboard(result.match);

    if (result.cycleReset) {
      await this.pubsub.publish(matchId, {
        type: 'cycle_reset',
        matchId,
        cycle: result.match.currentCycle,
        scoreboard,
      });
    }

    // 1. LIVE FAN-OUT FIRST — NEVER wait on AI!
    await this.pubsub.publish(matchId, {
      type: 'ball',
      matchId,
      seq: result.ball.seq,
      ball: result.ball,
      scoreboard,
    });

    // 2. Live prediction scoring broadcast
    if (result.overCompleted && result.leaderboard) {
      await this.pubsub.publish(matchId, {
        type: 'prediction_scored',
        matchId,
        innings: result.overCompleted.innings,
        over: result.overCompleted.over,
        actualRuns: result.overCompleted.actualRuns,
        winningBucket: result.overCompleted.winningBucket,
        leaderboard: result.leaderboard,
      });
    }

    // 3. Fire-and-forget async AI commentary (1 request per ball, queued + backoff + fallback)
    this.enqueueCommentary(matchId, result.ball);

    // 4. Fire-and-forget G2 innings summary (3 highlights)
    if (result.inningsCompleted) {
      this.enqueueInningsSummary(matchId, result);
    }

    // 5. Fire-and-forget Bonus Web Push notification on wickets
    if (result.ball.isWicket) {
      void this.pushService.notifyWicket(result.ball);
    }

    return result;
  }

  private enqueueCommentary(matchId: string, ball: CommitBallResult['ball']): void {
    void generateBallCommentary(this.aiProvider, this.aiQueue, ball)
      .then(async ({ text, source }) => {
        await this.db.updateBallCommentary(matchId, ball.seq, text, source);
        await this.pubsub.publish(matchId, {
          type: 'commentary',
          matchId,
          seq: ball.seq,
          text,
          source,
        });
      })
      .catch((err) => {
        const msg = String(err);
        if (msg.includes('database is not open') || msg.includes('Topology is closed') || msg.includes('Client must be connected')) {
          return;
        }
        console.error('Commentary pipeline error:', err);
      });
  }

  private enqueueInningsSummary(matchId: string, result: CommitBallResult): void {
    const info = result.inningsCompleted;
    if (!info) return;
    void (async () => {
      try {
        const cycleBalls = await this.db.getCycleBalls(matchId, result.match.currentCycle);
        const facts = buildMatchFacts(result.match, cycleBalls);
        const { highlights, source } = await generateInningsSummary(
          this.aiProvider,
          this.aiQueue,
          info.battingTeam,
          info.scoreText,
          facts,
          info.innings,
        );
        const summary = await this.db.saveInningsSummary({
          matchId,
          cycle: result.match.currentCycle,
          innings: info.innings,
          battingTeam: info.battingTeam,
          scoreText: info.scoreText,
          highlights,
          source,
        });
        await this.pubsub.publish(matchId, {
          type: 'innings_summary',
          matchId,
          summary,
        });
      } catch (err) {
        console.error('Innings summary pipeline error:', err);
      }
    })();
  }
}

export class BallSimulator {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(
    private readonly pipeline: BallPipeline,
    private readonly matchId: string,
    private readonly intervalMs: number,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.ticking) return;
      this.ticking = true;
      this.pipeline
        .deliverBall(this.matchId)
        .catch((err) => console.error(`Simulator error (${this.matchId}):`, err))
        .finally(() => {
          this.ticking = false;
        });
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
