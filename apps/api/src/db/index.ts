import { scorePrediction, type BallInput, type PredictionBucket } from '@krikbuzz/shared';
import { hashPassword } from '../auth.js';
import { config } from '../config.js';
import { MongoStore } from './mongo.js';
import { PostgresStore } from './postgres.js';
import { SqliteStore } from './sqlite.js';
import type { DatabaseStore } from './types.js';

export * from './types.js';

export async function createDatabase(opts?: { databaseUrl?: string; sqlitePath?: string }): Promise<DatabaseStore> {
  const databaseUrl = opts?.databaseUrl ?? config.databaseUrl;
  const sqlitePath = opts?.sqlitePath ?? config.sqlitePath;

  let store: DatabaseStore;
  if (/^mongodb(?:\+srv)?:\/\//i.test(databaseUrl)) {
    store = new MongoStore(databaseUrl, config.mongodbDbName);
  } else if (/^postgres(?:ql)?:\/\//i.test(databaseUrl)) {
    store = new PostgresStore(databaseUrl);
  } else {
    store = new SqliteStore(sqlitePath);
  }
  await store.init();
  return store;
}

export async function seedDatabase(store: DatabaseStore): Promise<void> {
  const existingAdmin = await store.findUserByEmail(config.adminEmail);
  if (!existingAdmin) {
    await store.createUser({
      email: config.adminEmail,
      passwordHash: await hashPassword(config.adminPassword),
      name: config.adminName,
      role: 'admin',
    });
  }

  await store.ensureMatch({
    id: 'demo',
    title: 'India Blue vs India Red',
    teamA: 'India Blue',
    teamB: 'India Red',
    oversLimit: config.demoOversLimit,
  });
}

const DEMO_FANS = [
  { email: 'aarav.demo@krikbuzz.live', name: 'Aarav Sharma', picks: ['11+', '11+'] as [PredictionBucket, PredictionBucket] },
  { email: 'priya.demo@krikbuzz.live', name: 'Priya Patel', picks: ['11+', '6-10'] as [PredictionBucket, PredictionBucket] },
  { email: 'rohan.demo@krikbuzz.live', name: 'Rohan Verma', picks: ['6-10', '11+'] as [PredictionBucket, PredictionBucket] },
  { email: 'sneha.demo@krikbuzz.live', name: 'Sneha Iyer', picks: ['6-10', '6-10'] as [PredictionBucket, PredictionBucket] },
  { email: 'kabir.demo@krikbuzz.live', name: 'Kabir Nair', picks: ['0-5', '6-10'] as [PredictionBucket, PredictionBucket] },
];

const DEMO_OPENING_BALLS: Array<Required<Pick<BallInput, 'runsOffBat' | 'batter' | 'nonStriker' | 'bowler'>> & BallInput & { commentary: string }> = [
  // Over 1 — Virat Kohli explodes against Vikram Deshmukh (22 runs)
  { runsOffBat: 4, extraType: 'none', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Vikram Deshmukh', commentary: 'FOUR! Vintage Virat Kohli cover drive races past extra cover!' },
  { runsOffBat: 6, extraType: 'none', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Vikram Deshmukh', commentary: 'SIX! High and handsome straight down the ground from Virat Kohli!' },
  { runsOffBat: 2, extraType: 'none', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Vikram Deshmukh', commentary: 'Driven firmly into the deep — Virat sprints back for two easy runs.' },
  { runsOffBat: 4, extraType: 'none', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Vikram Deshmukh', commentary: 'FOUR! Classic wristy flick off the pads through mid-wicket by Kohli!' },
  { runsOffBat: 0, extras: 1, extraType: 'wd', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Vikram Deshmukh', commentary: 'Wide! Vikram drifts down the leg side under pressure.' },
  { runsOffBat: 1, extraType: 'none', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Vikram Deshmukh', commentary: 'Quick single to mid-off — Virat keeps the scoreboard ticking.' },
  { runsOffBat: 4, extraType: 'none', batter: 'Rohit Sharma', nonStriker: 'Virat Kohli', bowler: 'Vikram Deshmukh', commentary: 'FOUR! Trademark Rohit Sharma pull shot crashes into the fence!' },
  // Over 2 — King Kohli dominates Arjun Mehta (18 runs, 1 wicket)
  { runsOffBat: 6, extraType: 'none', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Arjun Mehta', commentary: 'SIX! Pulled effortlessly over fine leg by Virat Kohli — crowd erupts!' },
  { runsOffBat: 4, extraType: 'none', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Arjun Mehta', commentary: 'FOUR! Threaded past backward point with pinpoint timing by Kohli!' },
  { runsOffBat: 6, extraType: 'none', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Arjun Mehta', commentary: 'MAXIMUM! Virat Kohli launches Arjun deep into the upper tier!' },
  { runsOffBat: 1, extraType: 'none', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Arjun Mehta', commentary: 'Sensible single after the big hit — Virat moves to 33* off just 9 balls!' },
  { runsOffBat: 0, extraType: 'none', isWicket: true, wicketType: 'caught', dismissedBatter: 'Rohit Sharma', batter: 'Rohit Sharma', nonStriker: 'Virat Kohli', bowler: 'Arjun Mehta', commentary: 'WICKET! Arjun strikes back — Rohit holes out at deep square leg!' },
  { runsOffBat: 1, extraType: 'none', batter: 'Suryakumar Yadav', nonStriker: 'Virat Kohli', bowler: 'Arjun Mehta', commentary: 'Suryakumar Yadav opens his account with a crisp clip to fine leg.' },
];

/**
 * Seeds showcase data for live demos ONLY (never called inside unit/contract tests).
 * Gives India Blue an exciting start with Virat Kohli leading on 33* (9),
 * a populated leaderboard across overs 1–2, and lively fan chat.
 */
export async function seedDemoShowcase(store: DatabaseStore): Promise<void> {
  const demo = await store.getMatch('demo');
  if (!demo || demo.nextSeq > 0) return;

  const passwordHash = await hashPassword('DemoFan123!');
  const fanUsers = [];
  for (const fan of DEMO_FANS) {
    let user = await store.findUserByEmail(fan.email);
    if (!user) {
      user = await store.createUser({
        email: fan.email,
        passwordHash,
        name: fan.name,
        role: 'fan',
      });
    }
    fanUsers.push({ user, picks: fan.picks });
  }

  for (const ball of DEMO_OPENING_BALLS) {
    const res = await store.commitBall('demo', ball);
    await store.updateBallCommentary('demo', res.ball.seq, ball.commentary, 'ai');
  }

  // Seed scored predictions for Over 1 (22 runs -> 11+) and Over 2 (18 runs -> 11+)
  for (const { user, picks } of fanUsers) {
    await store.seedScoredPrediction({
      matchId: 'demo',
      cycle: 1,
      userId: user.id,
      innings: 1,
      over: 1,
      bucket: picks[0],
      actualRuns: 22,
      winningBucket: '11+',
      points: scorePrediction(picks[0], '11+'),
    });
    await store.seedScoredPrediction({
      matchId: 'demo',
      cycle: 1,
      userId: user.id,
      innings: 1,
      over: 2,
      bucket: picks[1],
      actualRuns: 18,
      winningBucket: '11+',
      points: scorePrediction(picks[1], '11+'),
    });
  }

  const chatLines = [
    { idx: 0, text: 'KING KOHLI is on absolute fire today! 🔥' },
    { idx: 1, text: 'That straight six off Vikram was pure class!' },
    { idx: 2, text: 'Virat already on 33* off 9 balls!! Unbelievable hitting!' },
    { idx: 3, text: 'Great comeback wicket by Arjun to get Rohit.' },
    { idx: 4, text: 'Nailed 11+ on Over 1 and Over 2! Let’s gooo!' },
    { idx: 0, text: 'SKY is in with Virat — 90+ total loading in 5 overs!' },
  ];

  for (const line of chatLines) {
    const sender = fanUsers[line.idx].user;
    await store.createChatMessage({
      matchId: 'demo',
      userId: sender.id,
      userName: sender.name,
      text: line.text,
    });
  }
}
