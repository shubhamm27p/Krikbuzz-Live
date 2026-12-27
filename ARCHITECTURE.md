# Krikbuzz Live — Architecture

Real-time, mobile-first cricket match centre designed for sub-second ball fan-out, zero-gap reconnect replay, server-enforced fairness, and hallucination-resistant AI.

---

## 1. System Diagram

```mermaid
flowchart LR
  subgraph Client["Web Client (Vercel · React + Vite + PWA)"]
    UI["Scoreboard · Commentary · Predictions · Chat · Ask AI"]
    Mini["Draggable Mini Scoreboard & 1st Innings Card"]
    WSClient["WS Manager (lastSeq + backoff/jitter + dedupe)"]
  end

  subgraph Backend["API & Realtime Tier (Render · Fastify + raw ws)"]
    REST["REST API (/api/*)"]
    WSHub["Raw WS Hub (/ws?matchId&since)"]
    Sim["Ball Simulator (demo, 2.5s, monotonic seq)"]
    Queue["Async AI Queue (RPM + Concurrency + Backoff)"]
  end

  subgraph Data["Persistence & Messaging"]
    DB[("MongoDB Atlas / PostgreSQL / SQLite")]
    PubSub["Pub/Sub Bus (Redis / Local)"]
  end

  subgraph AI["Multi-Provider AI Router (Auto-Failover)"]
    Groq["Groq (Commentary & Moderation)"]
    Gemini["Gemini (Ask AI & Innings Summary)"]
    Fallback["Deterministic Templates & SQL Stats"]
  end

  UI -->|HTTPS + Bearer JWT| REST
  WSClient <-->|Raw WebSocket JSON| WSHub
  Sim -->|Commit ball + monotonic seq| DB
  Sim -->|Publish live event| PubSub
  PubSub -->|Serialize once & fan-out| WSHub
  REST <--> DB
  Sim -.->|Non-blocking| Queue
  Queue --> Groq
  Queue --> Gemini
  Queue -.->|On 429 / timeout| Fallback
  Queue -->|Save & publish commentary| PubSub
```

---

## 2. Data Model

All three database adapters (`MongoStore`, `PostgresStore`, `SqliteStore`) implement the same `DatabaseStore` contract with identical uniqueness and ordering guarantees:

| Collection / Table | Key Fields | Indexes / Constraints |
| --- | --- | --- |
| `users` | `id`, `email`, `passwordHash` (`scrypt`), `name`, `role` (`fan` \| `admin`), `createdAt` | `UNIQUE (email)` |
| `matches` | `id` (`demo`), `title`, `teamA`, `teamB`, `oversLimit`, `currentCycle`, `status`, `currentInnings`, `currentOver`, `legalBallsInOver`, `nextSeq`, `targetRuns`, `innings1*`, `innings2*` | Primary key `id` |
| `balls` | `id`, `matchId`, `cycle`, `seq`, `innings`, `over`, `ballInOver`, `isLegal`, `runsOffBat`, `extras`, `extraType`, `totalRuns`, `isWicket`, `wicketType`, `dismissedBatter`, `batter`, `nonStriker`, `bowler`, `scoreAfter`, `oversAfter`, `commentary`, `commentarySource` | `UNIQUE (matchId, seq)`, index `(matchId, cycle, seq)` |
| `predictions` | `id`, `matchId`, `cycle`, `userId`, `innings`, `over`, `bucket` (`0-5` \| `6-10` \| `11+`), `points`, `status`, `actualRuns`, `winningBucket` | `UNIQUE (matchId, cycle, userId, innings, over)` |
| `chat_messages` | `id`, `matchId`, `userId`, `userName`, `text`, `createdAt` | Index `(matchId, createdAt DESC)` |
| `innings_summaries` | `id`, `matchId`, `cycle`, `innings`, `battingTeam`, `scoreText`, `highlights`, `source` | `UNIQUE (matchId, cycle, innings)` |
| `push_subscriptions` | `id`, `userId`, `endpoint`, `p256dh`, `auth`, `createdAt` | `UNIQUE (endpoint)` |

### Monotonic `seq` Across Infinite Demo Loops
When the always-live `demo` match finishes, `currentCycle` increments and innings/over/runs/wickets reset, **while `nextSeq` keeps increasing forever**. Scoreboards, predictions, and Q&A stats are scoped to `currentCycle`, so reconnecting clients sending `since=<lastSeq>` never hit sequence collisions or skipped balls.

---

## 3. Core Flows & Correctness Guarantees

### A. Zero-Gap, Zero-Duplicate Reconnect Replay
When a client connects to `/ws?matchId=demo&since=<seq>`:
1. Register socket in the match room in **`replaying`** mode **before** querying the database.
2. Buffer any live Pub/Sub messages arriving mid-query (capped at `500` msgs to prevent memory DoS).
3. Stream persisted balls strictly matching `seq > since` ordered `seq ASC`.
4. Send current `snapshot` (scoreboard, leaderboard, recent chat, innings summaries).
5. Drain buffered live events strictly where `seq > lastBallSeq`, then switch socket to **`live`**.
6. The client also tracks `lastSeqRef` and deduplicates any event with `seq <= lastSeqRef`.

### B. Hallucination-Proof AI ("Ask the Match" & Commentary)
1. **Non-blocking commentary**: Ball commits and WS broadcasts happen first (`< 30ms`). Commentary runs asynchronously once **per ball** (O(1) LLM calls regardless of fan count) through `AIRequestQueue` with concurrency limits, RPM sliding window, exponential backoff on `429`, and rich template fallback.
2. **DB-first Q&A**: `buildMatchFacts()` computes exact batting, bowling, over, and fall-of-wicket stats deterministically. The LLM receives only that JSON at `temperature: 0` inside `<user_question>` delimiters.
3. **Cache & numeric guardrail**: Answers are cached per `(matchId, cycle, normalizedQuestion, lastSeq)`. Every number in an LLM answer is checked against the facts JSON; ungrounded responses fall back to a deterministic SQL/facts reply. Out-of-scope questions are refused immediately.

### C. Predictions & Fan Chat
- **Predictions**: 1-indexed `(innings, over)`. Server locks any over once `legalBallsInOver > 0` (HTTP `409`). `UNIQUE` index blocks double predictions. Scored atomically when the 6th legal ball completes (`10` exact / `3` adjacent / `0` miss) and broadcast live.
- **Chat**: Sliding-window rate limit (`5 messages / 10s` per user per match → HTTP `429`). Fast rule-based pre-check + AI moderation classifier block abuse with HTTP `422`.

---

## 4. Key Trade-Offs & Design Decisions

| Decision | Trade-Off & Rationale |
| --- | --- |
| **Raw `ws` instead of Socket.IO** | Fewer built-in conveniences (rooms/ack wrappers), but exact wire compatibility with native WebSocket test clients at `/ws?matchId=<id>&since=<seq>` and lower per-socket overhead. |
| **Triple DB adapter (`MongoDB` / `Postgres` / `SQLite`)** | Slightly more code to maintain, but lets local dev/CI run zero-config on `node:sqlite`, production run on MongoDB Atlas, and G1 scaling demo run on PostgreSQL + Redis without changing business logic. |
| **Bearer JWT in `localStorage` + strict security headers** | Matches the required `Authorization: Bearer` API contract cleanly; mitigated with zero unsafe DOM sinks, `HS256` pinning, `24h` TTL, `scrypt` password hashing, IP rate limiting, and explicit `CORS_ORIGIN` + WS `Origin` validation. |
| **In-memory AI answer cache & rate-limit queue** | Zero extra infrastructure needed on single-node free tiers; swap to Redis (`REDIS_URL`) when running multiple pods so limits and Pub/Sub stay globally consistent. |
| **Shared once-per-ball commentary** | Slight delay (`~1–2s`) on commentary line arrival after the ball, in exchange for **never blocking the live score** and **O(1) AI cost** at any audience size. |

---

## 5. What Breaks First at 100,000 Fans (and How to Scale)

1. **Single-node WS fan-out & NIC egress** — Serialize each ball JSON once per pod (already done in `ws.ts`), horizontally scale stateless WS pods behind an L4/L7 load balancer, and fan out via Redis Cluster / NATS JetStream.
2. **Thundering-herd reconnect storms** — After brief network drops, 100k clients reconnecting simultaneously slam DB reads. Mitigate with jittered exponential backoff (already on client) and serve hot replay windows from a Redis ring buffer / CDN-cached chunks.
3. **Database write contention & reads** — Cache leaderboard and `MatchFacts` per ball in Redis; put PgBouncer / read replicas in front of DB reads.
4. **Hot chat rooms & LLM quotas** — Batch/throttle chat fan-out (`250ms` ticks) or shard chat rooms ("rooms of 500 fans"); commentary remains O(1) per ball regardless of viewer count.
