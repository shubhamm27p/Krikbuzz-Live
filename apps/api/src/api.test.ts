import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildApp } from './app.js';
import { config } from './config.js';
import { createDatabase, seedDatabase, type DatabaseStore } from './db/index.js';
import { LocalPubSub } from './pubsub.js';
import { MemoryRateLimiter } from './ratelimit.js';
import { MatchWebSocketHub } from './ws.js';

interface TestEnv {
  url: string;
  wsUrl: string;
  db: DatabaseStore;
  close: () => Promise<void>;
}

async function setupEnv(): Promise<TestEnv> {
  const db = await createDatabase({ databaseUrl: '', sqlitePath: ':memory:' });
  await seedDatabase(db);
  const pubsub = new LocalPubSub();
  const rateLimiter = new MemoryRateLimiter(5, 10_000);
  // Keep automated tests deterministic & zero-cost (never consume live Groq/Gemini quota)
  const testAiProvider = {
    name: 'fallback' as const,
    isLiveLLM: false,
    generate: async () => {
      throw new Error('Disabled in tests');
    },
  };
  const { app, aiQueue } = await buildApp({ db, pubsub, rateLimiter, aiProvider: testAiProvider });
  await app.ready();
  const wsHub = new MatchWebSocketHub(app.server, db, pubsub);
  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  const port = new URL(address).port;

  return {
    url: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
    db,
    close: async () => {
      aiQueue.stop();
      await wsHub.close();
      await app.close();
      await rateLimiter.close();
      await pubsub.close();
      await db.close();
    },
  };
}

async function jsonReq(url: string, init?: RequestInit) {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const body = await res.json();
  return { status: res.status, body };
}

describe('Krikbuzz Live contract & integration', () => {
  let env: TestEnv;

  beforeEach(async () => {
    env = await setupEnv();
  });

  afterEach(async () => {
    await env.close();
  });

  it('health endpoint returns { status: "ok" }', async () => {
    const res = await jsonReq(`${env.url}/api/health`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('enforces signup/login auth and admin-only simulate', async () => {
    // Fan signup (ignores role injection!)
    const signup = await jsonReq(`${env.url}/api/auth/signup`, {
      method: 'POST',
      body: JSON.stringify({
        email: 'fan@test.com',
        password: 'password123',
        name: 'Asha Fan',
        role: 'admin',
      }),
    });
    expect(signup.status).toBe(201);
    expect(signup.body.user.role).toBe('fan');
    expect(typeof signup.body.token).toBe('string');

    // Duplicate email rejected
    const dup = await jsonReq(`${env.url}/api/auth/signup`, {
      method: 'POST',
      body: JSON.stringify({ email: 'fan@test.com', password: 'password123', name: 'Asha 2' }),
    });
    expect(dup.status).toBe(409);

    // Unauthenticated simulate -> 401
    const unauth = await jsonReq(`${env.url}/api/matches/demo/simulate`, { method: 'POST', body: '{}' });
    expect(unauth.status).toBe(401);

    // Fan simulate -> 403
    const forbidden = await jsonReq(`${env.url}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${signup.body.token}` },
      body: '{}',
    });
    expect(forbidden.status).toBe(403);

    // Admin login & simulate -> 200
    const adminLogin = await jsonReq(`${env.url}/api/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword }),
    });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.user.role).toBe('admin');

    const sim = await jsonReq(`${env.url}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminLogin.body.token}` },
      body: JSON.stringify({ runsOffBat: 4, extraType: 'none' }),
    });
    expect(sim.status).toBe(200);
    expect(sim.body.ball.seq).toBe(1);
    expect(sim.body.scoreboard.runs).toBe(4);
  });

  it('replays missed balls in order before live balls on WebSocket reconnect', async () => {
    const admin = await jsonReq(`${env.url}/api/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword }),
    });
    const authHeader = { Authorization: `Bearer ${admin.body.token}` };

    // Simulate 4 balls
    for (let i = 0; i < 4; i++) {
      await jsonReq(`${env.url}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: authHeader,
        body: JSON.stringify({ runsOffBat: 1, extraType: 'none' }),
      });
    }

    // REST replay contract
    const rest = await jsonReq(`${env.url}/api/matches/demo/balls?since=1`);
    expect(rest.status).toBe(200);
    expect(rest.body.balls.map((b: { seq: number }) => b.seq)).toEqual([2, 3, 4]);

    // WS reconnect with since=1
    const receivedSeqs: number[] = [];
    const ws = new WebSocket(`${env.wsUrl}?matchId=demo&since=1`);

    await new Promise<void>((resolve, reject) => {
      ws.on('open', async () => {
        // Trigger a live ball immediately as well
        setTimeout(() => {
          void jsonReq(`${env.url}/api/matches/demo/simulate`, {
            method: 'POST',
            headers: authHeader,
            body: JSON.stringify({ runsOffBat: 6, extraType: 'none' }),
          });
        }, 40);
      });
      ws.on('message', (data) => {
        const msg = JSON.parse(String(data)) as { type: string; seq?: number };
        if (msg.type === 'ball' && typeof msg.seq === 'number') {
          receivedSeqs.push(msg.seq);
          if (receivedSeqs.length === 4) resolve();
        }
      });
      ws.on('error', reject);
      setTimeout(() => reject(new Error(`Timed out; got seqs: ${receivedSeqs.join(',')}`)), 4000);
    });

    ws.close();
    expect(receivedSeqs).toEqual([2, 3, 4, 5]);
  });

  it('handles predictions locking, uniqueness, scoring (10/3/0), and leaderboard', async () => {
    const fan1 = await jsonReq(`${env.url}/api/auth/signup`, {
      method: 'POST',
      body: JSON.stringify({ email: 'f1@test.com', password: 'password123', name: 'Exact Fan' }),
    });
    const fan2 = await jsonReq(`${env.url}/api/auth/signup`, {
      method: 'POST',
      body: JSON.stringify({ email: 'f2@test.com', password: 'password123', name: 'Adj Fan' }),
    });
    const fan3 = await jsonReq(`${env.url}/api/auth/signup`, {
      method: 'POST',
      body: JSON.stringify({ email: 'f3@test.com', password: 'password123', name: 'Miss Fan' }),
    });
    const admin = await jsonReq(`${env.url}/api/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword }),
    });

    // Place predictions for innings 1, over 1 (expected 6 runs => bucket 6-10)
    expect(
      (
        await jsonReq(`${env.url}/api/matches/demo/predictions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${fan1.body.token}` },
          body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
        })
      ).status,
    ).toBe(201);

    // Double prediction blocked
    expect(
      (
        await jsonReq(`${env.url}/api/matches/demo/predictions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${fan1.body.token}` },
          body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }),
        })
      ).status,
    ).toBe(409);

    await jsonReq(`${env.url}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fan2.body.token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }),
    });

    // Bowl 1 ball => over 1 is now locked!
    await jsonReq(`${env.url}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.body.token}` },
      body: JSON.stringify({ runsOffBat: 1, extraType: 'none' }),
    });

    const lockedAttempt = await jsonReq(`${env.url}/api/matches/demo/predictions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fan3.body.token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
    });
    expect(lockedAttempt.status).toBe(409);

    // Finish remaining 5 legal balls with 1 run each (total 6 runs => bucket '6-10')
    for (let i = 0; i < 5; i++) {
      await jsonReq(`${env.url}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${admin.body.token}` },
        body: JSON.stringify({ runsOffBat: 1, extraType: 'none' }),
      });
    }

    const lb = await jsonReq(`${env.url}/api/matches/demo/leaderboard`);
    expect(lb.status).toBe(200);
    expect(lb.body.leaderboard[0]).toMatchObject({ name: 'Exact Fan', points: 10, exactHits: 1 });
    expect(lb.body.leaderboard[1]).toMatchObject({ name: 'Adj Fan', points: 3, adjacentHits: 1 });
  });

  it('rate limits chat at 5 messages / 10s and blocks abuse with HTTP 422', async () => {
    const fan = await jsonReq(`${env.url}/api/auth/signup`, {
      method: 'POST',
      body: JSON.stringify({ email: 'chat@test.com', password: 'password123', name: 'Chatter' }),
    });
    const headers = { Authorization: `Bearer ${fan.body.token}` };

    // Abusive message -> 422 (counted by rate limit slot 1)
    const abuse = await jsonReq(`${env.url}/api/matches/demo/chat`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'you are an idiot' }),
    });
    expect(abuse.status).toBe(422);

    // Next 4 clean messages pass (slots 2..5)
    for (let i = 0; i < 4; i++) {
      const ok = await jsonReq(`${env.url}/api/matches/demo/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ text: `Great shot ${i + 1}!` }),
      });
      expect(ok.status).toBe(201);
    }

    // 6th message inside 10s -> 429
    const limited = await jsonReq(`${env.url}/api/matches/demo/chat`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'Too fast!' }),
    });
    expect(limited.status).toBe(429);
  });

  it('answers grounded match questions, caches repeated ones, and refuses out-of-scope prompts', async () => {
    const admin = await jsonReq(`${env.url}/api/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword }),
    });
    await jsonReq(`${env.url}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin.body.token}` },
      body: JSON.stringify({ runsOffBat: 6, extraType: 'none', batter: 'V. Kohli', bowler: 'J. Bumrah' }),
    });

    const q1 = await jsonReq(`${env.url}/api/matches/demo/ask`, {
      method: 'POST',
      body: JSON.stringify({ question: 'Who is the top scorer?' }),
    });
    expect(q1.status).toBe(200);
    expect(q1.body.answer).toContain('V. Kohli');
    expect(q1.body.answer).toContain('6');
    expect(q1.body.cached).toBe(false);

    // Repeat identical question at same seq -> served from cache!
    const q1Cached = await jsonReq(`${env.url}/api/matches/demo/ask`, {
      method: 'POST',
      body: JSON.stringify({ question: 'who is the top scorer?' }),
    });
    expect(q1Cached.status).toBe(200);
    expect(q1Cached.body.cached).toBe(true);

    // Out-of-scope refusal
    const refusal = await jsonReq(`${env.url}/api/matches/demo/ask`, {
      method: 'POST',
      body: JSON.stringify({ question: 'What is the weather forecast tomorrow?' }),
    });
    expect(refusal.status).toBe(200);
    expect(refusal.body.source).toBe('refusal');
  });

  it('enforces security headers, minimal public health, admin health, and push SSRF allowlist', async () => {
    const healthRes = await fetch(`${env.url}/api/health`);
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(healthRes.headers.get('x-frame-options')).toBe('DENY');
    const healthBody = await healthRes.json();
    expect(healthBody).toEqual({ status: 'ok' });

    // Admin health requires admin token
    const adminHealthUnauth = await jsonReq(`${env.url}/api/admin/health`);
    expect(adminHealthUnauth.status).toBe(401);

    const admin = await jsonReq(`${env.url}/api/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword }),
    });
    const adminHealthOk = await jsonReq(`${env.url}/api/admin/health`, {
      headers: { Authorization: `Bearer ${admin.body.token}` },
    });
    expect(adminHealthOk.status).toBe(200);
    expect(adminHealthOk.body.db).toBe('sqlite');

    // Blind SSRF blocked on push subscribe
    const ssrfAttempt = await jsonReq(`${env.url}/api/push/subscribe`, {
      method: 'POST',
      body: JSON.stringify({
        endpoint: 'http://169.254.169.254/latest/meta-data/',
        keys: { p256dh: 'abc', auth: 'def' },
      }),
    });
    expect(ssrfAttempt.status).toBe(400);

    const validPush = await jsonReq(`${env.url}/api/push/subscribe`, {
      method: 'POST',
      body: JSON.stringify({
        endpoint: 'https://fcm.googleapis.com/fcm/send/example-token-123',
        keys: { p256dh: 'abc', auth: 'def' },
      }),
    });
    expect(validPush.status).toBe(201);
  });
});
