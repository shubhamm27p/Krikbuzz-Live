import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import {
  askSchema,
  buildInningsScorecard,
  buildMatchFacts,
  buildScoreboard,
  chatSchema,
  loginSchema,
  predictionSchema,
  pushSubscribeSchema,
  signupSchema,
  simulateSchema,
  type UserPublic,
} from '@krikbuzz/shared';
import { AskMatchService } from './ai/ask.js';
import { moderateChatMessage } from './ai/moderation.js';
import { createAIProvider, type AIProvider } from './ai/provider.js';
import { AIRequestQueue } from './ai/queue.js';
import { extractBearerToken, hashPassword, signToken, verifyPassword, verifyToken, type TokenPayload } from './auth.js';
import { config } from './config.js';
import { ConflictError, NotFoundError, type DatabaseStore } from './db/index.js';
import type { PubSubBus } from './pubsub.js';
import { PushService } from './push.js';
import { MemoryRateLimiter, type RateLimiter } from './ratelimit.js';
import { BallPipeline } from './simulator.js';

const ALLOWED_PUSH_HOST_SUFFIXES = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  '.notify.windows.com',
  '.push.apple.com',
];

function isAllowedPushEndpoint(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    return ALLOWED_PUSH_HOST_SUFFIXES.some((suffix) =>
      suffix.startsWith('.') ? host.endsWith(suffix) : host === suffix,
    );
  } catch {
    return false;
  }
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: TokenPayload;
  }
}

export interface AppContext {
  db: DatabaseStore;
  pubsub: PubSubBus;
  rateLimiter: RateLimiter;
  aiProvider?: AIProvider;
  aiQueue?: AIRequestQueue;
  pipeline?: BallPipeline;
  pushService?: PushService;
}

function toPublicUser(user: {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
  createdAt: string;
}): UserPublic {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    createdAt: user.createdAt,
  };
}

export async function buildApp(ctx: AppContext): Promise<{
  app: FastifyInstance;
  pipeline: BallPipeline;
  aiQueue: AIRequestQueue;
  aiProvider: AIProvider;
  pushService: PushService;
}> {
  const app = Fastify({ logger: false, bodyLimit: 32 * 1024 });

  // Baseline security headers (M3)
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('Permissions-Policy', 'geolocation=(), camera=(), payment=()');
    if (process.env.NODE_ENV === 'production') {
      reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    return payload;
  });

  // Tighten CORS: only allow credentials when explicit origin allowlist is configured (H3)
  const explicitOrigins =
    config.corsOrigin === '*'
      ? null
      : config.corsOrigin
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

  await app.register(cors, {
    origin: explicitOrigins ?? '*',
    credentials: Boolean(explicitOrigins),
  });

  // Secondary IP-based rate limiters to protect auth, AI quota, and push subscriptions (H2)
  const authRateLimiter = new MemoryRateLimiter(20, 60_000);
  const askRateLimiter = new MemoryRateLimiter(30, 60_000);
  const pushRateLimiter = new MemoryRateLimiter(10, 60_000);
  app.addHook('onClose', async () => {
    await Promise.all([authRateLimiter.close(), askRateLimiter.close(), pushRateLimiter.close()]);
  });

  const aiProvider = ctx.aiProvider ?? createAIProvider();
  const aiQueue =
    ctx.aiQueue ??
    new AIRequestQueue({
      maxConcurrency: config.aiMaxConcurrency,
      maxRpm: config.aiMaxRpm,
      maxRetries: config.aiMaxRetries,
    });
  const pushService = ctx.pushService ?? new PushService(ctx.db);
  const pipeline = ctx.pipeline ?? new BallPipeline(ctx.db, ctx.pubsub, aiProvider, aiQueue, pushService);
  const askService = new AskMatchService(aiProvider, aiQueue, config.aiAskCacheTtlMs);

  const requireAuth = async (req: FastifyRequest, reply: FastifyReply) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      return reply.code(401).send({ error: 'Authentication required' });
    }
    const payload = verifyToken(token);
    if (!payload) {
      return reply.code(401).send({ error: 'Invalid or expired token' });
    }
    req.user = payload;
  };

  const requireAdmin = async (req: FastifyRequest, reply: FastifyReply) => {
    await requireAuth(req, reply);
    if (reply.sent) return;
    if (req.user?.role !== 'admin') {
      return reply.code(403).send({ error: 'Admin access required' });
    }
  };

  // --- Health (minimal public payload, L1) ---
  app.get('/api/health', async () => ({
    status: 'ok',
  }));

  app.get('/api/admin/health', { preHandler: [requireAdmin] }, async () => ({
    status: 'ok',
    db: ctx.db.driver,
    pubsub: ctx.pubsub.mode,
    aiProvider: aiProvider.name,
    aiQueue: aiQueue.getStats(),
  }));

  // --- Auth (M1) ---
  app.post('/api/auth/signup', async (req, reply) => {
    const rl = await authRateLimiter.check(`signup:${req.ip}`);
    if (!rl.allowed) {
      reply.header('Retry-After', String(rl.retryAfterSeconds));
      return reply.code(429).send({ error: 'Too many signup attempts. Please try again shortly.' });
    }
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
    }
    try {
      const passwordHash = await hashPassword(parsed.data.password);
      // Security: signup ALWAYS assigns role 'fan' — never trusts client-provided role
      const user = await ctx.db.createUser({
        email: parsed.data.email,
        passwordHash,
        name: parsed.data.name,
        role: 'fan',
      });
      const publicUser = toPublicUser(user);
      const token = signToken(publicUser);
      return reply.code(201).send({ token, user: publicUser });
    } catch (err) {
      if (err instanceof ConflictError) {
        return reply.code(409).send({ error: err.message });
      }
      throw err;
    }
  });

  app.post('/api/auth/login', async (req, reply) => {
    const rl = await authRateLimiter.check(`login:${req.ip}`);
    if (!rl.allowed) {
      reply.header('Retry-After', String(rl.retryAfterSeconds));
      return reply.code(429).send({ error: 'Too many login attempts. Please try again shortly.' });
    }
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
    }
    const user = await ctx.db.findUserByEmail(parsed.data.email);
    if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
      return reply.code(401).send({ error: 'Invalid email or password' });
    }
    const publicUser = toPublicUser(user);
    const token = signToken(publicUser);
    return reply.code(200).send({ token, user: publicUser });
  });

  app.get('/api/auth/me', { preHandler: [requireAuth] }, async (req, reply) => {
    const user = await ctx.db.findUserById(req.user!.sub);
    if (!user) return reply.code(404).send({ error: 'User not found' });
    return { user: toPublicUser(user) };
  });

  // --- Matches & Balls (M2) ---
  app.get('/api/matches', async () => {
    const matches = await ctx.db.listMatches();
    return {
      matches: matches.map((m) => ({
        ...m,
        scoreboard: buildScoreboard(m),
      })),
    };
  });

  app.get<{ Params: { id: string } }>('/api/matches/:id', async (req, reply) => {
    const match = await ctx.db.getMatch(req.params.id);
    if (!match) return reply.code(404).send({ error: 'Match not found' });
    const [cycleBalls, summaries] = await Promise.all([
      ctx.db.getCycleBalls(match.id, match.currentCycle),
      ctx.db.getInningsSummaries(match.id, match.currentCycle),
    ]);
    return {
      match,
      scoreboard: buildScoreboard(match),
      facts: buildMatchFacts(match, cycleBalls),
      innings1Scorecard: buildInningsScorecard(cycleBalls, 1, match.teamA, match.teamB),
      innings2Scorecard: buildInningsScorecard(cycleBalls, 2, match.teamB, match.teamA),
      summaries,
    };
  });

  app.get<{ Params: { id: string }; Querystring: { since?: string; limit?: string } }>(
    '/api/matches/:id/balls',
    async (req, reply) => {
      const match = await ctx.db.getMatch(req.params.id);
      if (!match) return reply.code(404).send({ error: 'Match not found' });

      const since = req.query.since !== undefined ? Number(req.query.since) : 0;
      const limit = req.query.limit !== undefined ? Math.min(1000, Math.max(1, Number(req.query.limit))) : 500;
      const balls = await ctx.db.getBallsSince(req.params.id, Number.isFinite(since) ? since : 0, limit);
      return {
        balls,
        scoreboard: buildScoreboard(match),
      };
    },
  );

  // --- Predictions & Leaderboard (M4) ---
  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/predictions',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const parsed = predictionSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid prediction' });
      }
      try {
        const prediction = await ctx.db.createPrediction({
          matchId: req.params.id,
          userId: req.user!.sub,
          innings: parsed.data.innings,
          over: parsed.data.over,
          bucket: parsed.data.bucket,
        });
        return reply.code(201).send({ prediction });
      } catch (err) {
        if (err instanceof NotFoundError) return reply.code(404).send({ error: err.message });
        if (err instanceof ConflictError) return reply.code(409).send({ error: err.message });
        throw err;
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/matches/:id/predictions/me',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const match = await ctx.db.getMatch(req.params.id);
      if (!match) return reply.code(404).send({ error: 'Match not found' });
      const predictions = await ctx.db.getUserPredictions(req.params.id, req.user!.sub, match.currentCycle);
      return { predictions };
    },
  );

  app.get<{ Params: { id: string } }>('/api/matches/:id/leaderboard', async (req, reply) => {
    const match = await ctx.db.getMatch(req.params.id);
    if (!match) return reply.code(404).send({ error: 'Match not found' });
    const leaderboard = await ctx.db.getLeaderboard(req.params.id);
    return { leaderboard };
  });

  // --- Fan Chat (M5: Rate Limit 5/10s + AI Moderation HTTP 422) ---
  app.get<{ Params: { id: string } }>('/api/matches/:id/chat', async (req, reply) => {
    const match = await ctx.db.getMatch(req.params.id);
    if (!match) return reply.code(404).send({ error: 'Match not found' });
    const messages = await ctx.db.getRecentChat(req.params.id, 50);
    return { messages };
  });

  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/chat',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const match = await ctx.db.getMatch(req.params.id);
      if (!match) return reply.code(404).send({ error: 'Match not found' });

      const parsed = chatSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid message' });
      }

      // Rate limit: 5 messages per 10 seconds per user per match
      const rl = await ctx.rateLimiter.check(`chat:${req.params.id}:${req.user!.sub}`);
      if (!rl.allowed) {
        reply.header('Retry-After', String(rl.retryAfterSeconds));
        return reply.code(429).send({
          error: `Rate limit exceeded. Wait ${rl.retryAfterSeconds}s before sending another message.`,
          retryAfterSeconds: rl.retryAfterSeconds,
        });
      }

      // AI moderation (rule-based pre-check + LLM classifier)
      const mod = await moderateChatMessage(aiProvider, aiQueue, parsed.data.text);
      if (!mod.allowed) {
        return reply.code(422).send({
          error: 'Message blocked by moderation',
          reason: mod.reason ?? 'Abusive content detected',
          source: mod.source,
        });
      }

      const message = await ctx.db.createChatMessage({
        matchId: req.params.id,
        userId: req.user!.sub,
        userName: req.user!.name,
        text: parsed.data.text,
      });

      await ctx.pubsub.publish(req.params.id, {
        type: 'chat',
        matchId: req.params.id,
        message,
      });

      return reply.code(201).send({ message, moderation: { allowed: true, source: mod.source } });
    },
  );

  // --- Ask the Match (M6b: DB-first facts + caching + numeric guardrail) ---
  app.post<{ Params: { id: string } }>('/api/matches/:id/ask', async (req, reply) => {
    const rl = await askRateLimiter.check(`ask:${req.ip}`);
    if (!rl.allowed) {
      reply.header('Retry-After', String(rl.retryAfterSeconds));
      return reply.code(429).send({ error: 'Too many questions. Please wait a moment.' });
    }
    const match = await ctx.db.getMatch(req.params.id);
    if (!match) return reply.code(404).send({ error: 'Match not found' });

    const parsed = askSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid question' });
    }

    const cycleBalls = await ctx.db.getCycleBalls(match.id, match.currentCycle);
    const facts = buildMatchFacts(match, cycleBalls);
    const res = await askService.ask(parsed.data.question, facts);
    return reply.code(200).send(res);
  });

  // --- Admin Simulator Endpoint ---
  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/simulate',
    { preHandler: [requireAdmin] },
    async (req, reply) => {
      const match = await ctx.db.getMatch(req.params.id);
      if (!match) return reply.code(404).send({ error: 'Match not found' });

      const parsed = simulateSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid simulate payload' });
      }

      const count = parsed.data?.count ?? 1;
      const results = [];
      for (let i = 0; i < count; i++) {
        const res = await pipeline.deliverBall(req.params.id, parsed.data);
        results.push(res.ball);
      }
      const latestMatch = (await ctx.db.getMatch(req.params.id))!;
      return reply.code(200).send({
        ball: results[results.length - 1],
        balls: results,
        scoreboard: buildScoreboard(latestMatch),
      });
    },
  );

  // --- Web Push (Bonus) ---
  app.get('/api/push/vapid-public-key', async () => ({
    enabled: pushService.enabled,
    publicKey: pushService.getPublicKey(),
  }));

  app.post('/api/push/subscribe', async (req, reply) => {
    const rl = await pushRateLimiter.check(`push:${req.ip}`);
    if (!rl.allowed) {
      reply.header('Retry-After', String(rl.retryAfterSeconds));
      return reply.code(429).send({ error: 'Too many push subscription requests.' });
    }
    const parsed = pushSubscribeSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid push subscription' });
    }
    if (!isAllowedPushEndpoint(parsed.data.endpoint)) {
      return reply.code(400).send({ error: 'Push endpoint must use HTTPS on a supported push service host' });
    }
    const token = extractBearerToken(req.headers.authorization);
    const user = token ? verifyToken(token) : null;
    await ctx.db.upsertPushSubscription({
      userId: user?.sub ?? null,
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
    });
    return reply.code(201).send({ subscribed: true });
  });

  return { app, pipeline, aiQueue, aiProvider, pushService };
}
