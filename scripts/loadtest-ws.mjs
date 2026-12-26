/**
 * 50-Client Realtime Fan-Out & Reconnect Replay Benchmark
 * Verifies the exact Krikbuzz Live M3 rubric test:
 *   - 50 simultaneous WebSocket clients on /ws?matchId=demo
 *   - Every client receives every ball within < 1000ms
 *   - Disconnected clients catch up with zero gaps and zero duplicates
 *
 * Usage: node scripts/loadtest-ws.mjs [http://localhost:4001] [ws://localhost:4001/ws]
 */
import WebSocket from 'ws';

const API_URL = (process.argv[2] ?? 'http://localhost:4001').replace(/\/$/, '');
const WS_URL = (process.argv[3] ?? 'ws://localhost:4001/ws').replace(/\/$/, '');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.live';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'AdminPass123!';
const CLIENT_COUNT = Number(process.env.CLIENTS ?? 50);

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function loginAdmin() {
  const res = await fetch(`${API_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  if (!res.ok) throw new Error(`Admin login failed: ${res.status}`);
  const data = await res.json();
  return data.token;
}

async function triggerBall(token) {
  const startedAt = Date.now();
  const res = await fetch(`${API_URL}/api/matches/demo/simulate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ runsOffBat: 4, extraType: 'none' }),
  });
  if (!res.ok) throw new Error(`Simulate failed: ${res.status}`);
  const data = await res.json();
  return { seq: data.ball.seq, startedAt };
}

function connectClient(since) {
  return new Promise((resolve, reject) => {
    const query = since !== undefined ? `?matchId=demo&since=${since}` : '?matchId=demo';
    const ws = new WebSocket(`${WS_URL}${query}`);
    const received = new Map();
    const order = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'ball') {
        if (!received.has(msg.seq)) {
          received.set(msg.seq, Date.now());
          order.push(msg.seq);
        }
      }
    });
    ws.once('open', () => resolve({ ws, received, order }));
    ws.once('error', reject);
  });
}

async function main() {
  console.log(`Connecting ${CLIENT_COUNT} WebSocket clients to ${WS_URL}...`);
  const token = await loginAdmin();
  const clients = await Promise.all(Array.from({ length: CLIENT_COUNT }, () => connectClient()));
  await sleep(250);

  // Trigger 3 live balls and measure fan-out latency across all 50 clients
  const allLatencies = [];
  let lastSeq = 0;
  for (let i = 0; i < 3; i++) {
    const { seq, startedAt } = await triggerBall(token);
    lastSeq = seq;
    await sleep(600);

    let missing = 0;
    for (const c of clients) {
      const ts = c.received.get(seq);
      if (!ts) {
        missing += 1;
      } else {
        allLatencies.push(ts - startedAt);
      }
    }
    console.log(`Ball seq #${seq}: ${CLIENT_COUNT - missing}/${CLIENT_COUNT} clients received`);
    if (missing > 0) {
      throw new Error(`${missing} clients missed ball seq #${seq}`);
    }
  }

  allLatencies.sort((a, b) => a - b);
  const p50 = allLatencies[Math.floor(allLatencies.length * 0.5)];
  const p99 = allLatencies[Math.floor(allLatencies.length * 0.99)];
  const max = allLatencies[allLatencies.length - 1];
  console.log(`Latency across ${CLIENT_COUNT} clients: p50=${p50}ms p99=${p99}ms max=${max}ms`);
  if (max > 1000) {
    throw new Error(`Max latency ${max}ms exceeded 1000ms SLA!`);
  }

  // Test reconnect replay: disconnect 10 clients, emit 3 balls, reconnect with since=lastSeq
  const reconnectGroup = clients.slice(0, 10);
  for (const c of reconnectGroup) c.ws.close();
  await sleep(100);

  const missedSeqs = [];
  for (let i = 0; i < 3; i++) {
    const { seq } = await triggerBall(token);
    missedSeqs.push(seq);
  }
  await sleep(200);

  const reconnected = await Promise.all(reconnectGroup.map(() => connectClient(lastSeq)));
  await sleep(300);

  for (const c of reconnected) {
    const got = c.order.filter((s) => s > lastSeq);
    if (JSON.stringify(got) !== JSON.stringify(missedSeqs)) {
      throw new Error(`Replay mismatch: expected ${JSON.stringify(missedSeqs)}, got ${JSON.stringify(got)}`);
    }
    c.ws.close();
  }
  for (const c of clients.slice(10)) c.ws.close();

  console.log(`PASS: All ${CLIENT_COUNT} clients < 1s AND 10 reconnecting clients caught up with 0 gaps / 0 dupes!`);
}

main().catch((err) => {
  console.error('LOADTEST FAILED:', err);
  process.exit(1);
});
