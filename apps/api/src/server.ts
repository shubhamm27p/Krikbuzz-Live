import { buildApp } from './app.js';
import { config, validateProductionConfig } from './config.js';
import { createDatabase, seedDatabase, seedDemoShowcase } from './db/index.js';
import { createPubSub } from './pubsub.js';
import { createChatRateLimiter } from './ratelimit.js';
import { BallSimulator } from './simulator.js';
import { MatchWebSocketHub } from './ws.js';

async function main() {
  validateProductionConfig();
  const db = await createDatabase();
  await seedDatabase(db);
  const shouldSeedShowcase =
    config.simulatorEnabled &&
    (process.env.NODE_ENV !== 'production' || process.env.SEED_DEMO_SHOWCASE === 'true');
  if (shouldSeedShowcase) {
    await seedDemoShowcase(db);
  }

  const pubsub = createPubSub(config.redisUrl);
  const rateLimiter = createChatRateLimiter(config.redisUrl, 5, 10_000);

  const { app, pipeline, aiQueue, aiProvider } = await buildApp({
    db,
    pubsub,
    rateLimiter,
  });

  // Ensure Fastify's underlying http.Server is ready before attaching raw ws hub
  await app.ready();
  const wsHub = new MatchWebSocketHub(app.server, db, pubsub);

  const simulator = config.simulatorEnabled
    ? new BallSimulator(pipeline, 'demo', config.simulatorIntervalMs)
    : null;

  await app.listen({ port: config.port, host: config.host });

  if (simulator) {
    // Emit one initial ball if match has no balls yet so the screen is instantly alive
    const demo = await db.getMatch('demo');
    if (demo && demo.nextSeq === 0) {
      await pipeline.deliverBall('demo');
    }
    simulator.start();
  }

  console.log(
    `Krikbuzz Live API listening on http://${config.host}:${config.port} ` +
      `(db=${db.driver}, pubsub=${pubsub.mode}, ai=${aiProvider.name}, simulator=${simulator ? `${config.simulatorIntervalMs}ms` : 'off'})`,
  );

  const shutdown = async () => {
    console.log('Shutting down Krikbuzz Live API...');
    simulator?.stop();
    aiQueue.stop();
    await wsHub.close();
    await app.close();
    await rateLimiter.close();
    await pubsub.close();
    await db.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
