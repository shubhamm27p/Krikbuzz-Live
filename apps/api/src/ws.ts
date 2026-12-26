import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { buildScoreboard, type WsMessage } from '@krikbuzz/shared';
import { config } from './config.js';
import type { DatabaseStore } from './db/index.js';
import type { PubSubBus } from './pubsub.js';

const MAX_REPLAY_BUFFER = 500;

interface ClientSession {
  socket: WebSocket;
  matchId: string;
  mode: 'replaying' | 'live';
  lastBallSeq: number;
  buffer: WsMessage[];
  isAlive: boolean;
}

/**
 * Raw WebSocket hub implementing zero-gap, zero-duplicate reconnect replay:
 *  1. Register socket in the match room in 'replaying' mode BEFORE querying DB.
 *  2. Buffer all live pub/sub messages arriving during the DB replay query.
 *  3. Stream missed balls strictly after `since`, ordered by `seq ASC`.
 *  4. Drain buffered messages with `seq > lastBallSeq`, then switch to 'live'.
 *
 * Also broadcasts across multiple instances via Redis Pub/Sub (G1).
 */
export class MatchWebSocketHub {
  private wss: WebSocketServer;
  private rooms = new Map<string, Set<ClientSession>>();
  private unsubscribeBus: () => void;
  private pingTimer: NodeJS.Timeout;

  constructor(
    server: HttpServer,
    private readonly db: DatabaseStore,
    private readonly pubsub: PubSubBus,
  ) {
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

    const allowedOrigins =
      config.corsOrigin === '*'
        ? null
        : new Set(
            config.corsOrigin
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
          );

    server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      // Enforce Origin allowlist for browser clients when CORS_ORIGIN is restricted (H3)
      const origin = req.headers.origin;
      if (allowedOrigins && origin && !allowedOrigins.has(origin)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit('connection', ws, req);
      });
    });

    this.wss.on('connection', (ws, req) => {
      this.handleConnection(ws, req).catch((err) => {
        console.error('WS connection handler error:', err);
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1011, 'Internal server error');
        }
      });
    });

    // Fan-out messages received from Pub/Sub (local or Redis across pods)
    this.unsubscribeBus = this.pubsub.subscribe((matchId, message) => {
      this.broadcastLocal(matchId, message);
    });

    // Heartbeat to prune dead mobile connections
    this.pingTimer = setInterval(() => {
      for (const clients of this.rooms.values()) {
        for (const client of clients) {
          if (!client.isAlive) {
            clients.delete(client);
            client.socket.terminate();
            continue;
          }
          client.isAlive = false;
          if (client.socket.readyState === WebSocket.OPEN) {
            client.socket.ping();
          }
        }
      }
    }, 25_000);
    this.pingTimer.unref?.();
  }

  getClientCount(matchId?: string): number {
    if (matchId) return this.rooms.get(matchId)?.size ?? 0;
    let total = 0;
    for (const set of this.rooms.values()) total += set.size;
    return total;
  }

  private addToRoom(client: ClientSession): void {
    let room = this.rooms.get(client.matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(client.matchId, room);
    }
    room.add(client);
  }

  private removeFromRoom(client: ClientSession): void {
    const room = this.rooms.get(client.matchId);
    if (!room) return;
    room.delete(client);
    if (room.size === 0) {
      this.rooms.delete(client.matchId);
    }
  }

  private sendRaw(client: ClientSession, serialized: string): void {
    if (client.socket.readyState === WebSocket.OPEN) {
      client.socket.send(serialized);
    }
  }

  private broadcastLocal(matchId: string, message: WsMessage): void {
    const room = this.rooms.get(matchId);
    if (!room || room.size === 0) return;

    // Serialize once per match message — crucial at high fan counts!
    const serialized = JSON.stringify(message);

    for (const client of room) {
      if (client.mode === 'replaying') {
        if (client.buffer.length >= MAX_REPLAY_BUFFER) {
          client.buffer = [];
          client.socket.close(1008, 'Replay buffer overflow — please reconnect');
          room.delete(client);
          continue;
        }
        client.buffer.push(message);
        continue;
      }

      if (message.type === 'ball') {
        if (message.seq <= client.lastBallSeq) continue;
        client.lastBallSeq = message.seq;
      }

      this.sendRaw(client, serialized);
    }
  }

  private async handleConnection(ws: WebSocket, req: IncomingMessage): Promise<void> {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const matchId = (url.searchParams.get('matchId') ?? '').trim();
    const sinceParam = url.searchParams.get('since');
    const parsedSince = sinceParam !== null ? Number(sinceParam) : null;
    const hasSince = parsedSince !== null && Number.isFinite(parsedSince);
    const sinceSeq = hasSince ? Math.max(0, Math.floor(parsedSince)) : 0;

    if (!matchId) {
      ws.close(1008, 'Missing matchId query parameter');
      return;
    }

    const match = await this.db.getMatch(matchId);
    if (!match) {
      ws.close(1008, `Unknown matchId: ${matchId}`);
      return;
    }

    const client: ClientSession = {
      socket: ws,
      matchId,
      mode: 'replaying',
      lastBallSeq: sinceSeq,
      buffer: [],
      isAlive: true,
    };

    // Register BEFORE DB queries so no live event published mid-query can ever be lost
    this.addToRoom(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });
    ws.on('close', () => this.removeFromRoom(client));
    ws.on('error', () => this.removeFromRoom(client));

    // Fetch missed balls & snapshot context in parallel
    const [missedBalls, leaderboard, recentChat, summaries] = await Promise.all([
      hasSince ? this.db.getBallsSince(matchId, sinceSeq, 1000) : Promise.resolve([]),
      this.db.getLeaderboard(matchId),
      this.db.getRecentChat(matchId, 40),
      this.db.getInningsSummaries(matchId, match.currentCycle),
    ]);

    if (ws.readyState !== WebSocket.OPEN) {
      this.removeFromRoom(client);
      return;
    }

    const latestMatch = (await this.db.getMatch(matchId)) ?? match;
    const latestScoreboard = buildScoreboard(latestMatch);

    // 1. Stream all missed balls strictly in ascending seq order BEFORE any live ball
    for (const ball of missedBalls) {
      if (ball.seq <= client.lastBallSeq) continue;
      client.lastBallSeq = ball.seq;
      const msg: WsMessage = {
        type: 'ball',
        matchId,
        seq: ball.seq,
        ball,
        scoreboard: latestScoreboard,
      };
      this.sendRaw(client, JSON.stringify(msg));
    }

    // 2. If client connected fresh without `since`, track latest seq on snapshot so live balls continue smoothly
    if (!hasSince) {
      client.lastBallSeq = latestScoreboard.lastSeq;
    }

    const snapshot: WsMessage = {
      type: 'snapshot',
      matchId,
      scoreboard: latestScoreboard,
      leaderboard,
      recentChat,
      summaries,
    };
    this.sendRaw(client, JSON.stringify(snapshot));

    // 3. Drain live events that arrived while replaying, deduplicating by seq
    const buffered = client.buffer;
    client.buffer = [];
    for (const msg of buffered) {
      if (msg.type === 'ball') {
        if (msg.seq <= client.lastBallSeq) continue;
        client.lastBallSeq = msg.seq;
      }
      this.sendRaw(client, JSON.stringify(msg));
    }

    // 4. Transition to live streaming
    client.mode = 'live';
  }

  async close(): Promise<void> {
    clearInterval(this.pingTimer);
    this.unsubscribeBus();
    for (const clients of this.rooms.values()) {
      for (const client of clients) {
        client.socket.close(1001, 'Server shutting down');
      }
    }
    this.rooms.clear();
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
  }
}
