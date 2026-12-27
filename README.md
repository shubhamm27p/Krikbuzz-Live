# Krikbuzz Live

Real-time, mobile-first cricket match centre with sub-second WebSocket fan-out, zero-gap reconnect replay, over predictions + live leaderboard, rate-limited & AI-moderated fan chat, non-blocking AI commentary, and grounded "Ask the Match" Q&A.

- **Live App (Vercel):** https://krikbuzz-live-ten-livid.vercel.app
- **Backend API & WS (Render):** https://krikbuzz-live-c4j1.onrender.com (`GET /api/health`)
- **Architecture & Trade-Offs:** See [ARCHITECTURE.md](./ARCHITECTURE.md)

## Feature Status

| Requirement | Feature | Status |
| --- | --- | --- |
| **M1** | Auth (signup/login, Bearer JWT, `scrypt`, server-enforced `fan`/`admin` roles) | Done |
| **M2** | Sequenced ball feed, legal-ball-only overs, exact CRR, always-live `demo` match | Done |
| **M3** | Raw WS `/ws?matchId=<id>&since=<seq>`, `< 1s` fan-out (`p99=26ms` @ 50 clients), zero-gap replay | Done |
| **M4** | Over predictions (`0-5`/`6-10`/`11+`), server lock, no duplicates, `10/3/0` scoring, leaderboard | Done |
| **M5** | Realtime fan chat, `5 msgs / 10s` rate limit (`429`), AI moderation (`422`) | Done |
| **M6** | Async once-per-ball AI commentary + grounded "Ask the Match" with numeric guard & caching | Done |
| **M7** | Mobile-first UI, loading/empty/error states, ARIA/keyboard basics, draggable mini scoreboard, 1st innings scorecard toggle | Done |
| **G1** | Multi-instance WS scaling via Redis Pub/Sub (`docker compose --profile scale up`) | Ready |
| **G2** | Innings summary with 3 highlights on innings end | Done |
| **Bonus** | Offline PWA scorecard, Voice "Ask the Match" (Web Speech API), Web Push wicket alerts (VAPID) | Done |

## Test Logins (Local Dev)

- **Fan account:** Sign up directly in the UI (or in local dev mode use seeded `aarav.demo@krikbuzz.live` / `DemoFan123!`).
- **Admin account (local dev default):** Configured via `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env` (default local dev: `admin@krikbuzz.live` / `AdminPass123!`; overridden to a strong secret in production).

## AI Usage & Cost-Control Log

- **Multi-provider routing with auto-failover:**
  - `commentary` / `moderation`: **Groq (`llama-3.1-8b-instant`)** → Cloudflare → Gemini → OpenRouter → Ollama → template/rule fallback
  - `ask` / `summary`: **Gemini (`gemini-2.5-flash`)** → Groq → OpenRouter → Ollama → Cloudflare → deterministic SQL/facts fallback
- **Quota optimizations:** 1 commentary call per ball (never per fan), bounded async queue with RPM window & exponential backoff, `(matchId, cycle, question, lastSeq)` answer cache, and deterministic numeric verification guard.
- **Development:** Built and audited with AI coding assistance (architecture design, code review, security audit, and test verification); all code reviewed, built, load-tested, and deployed live.

## Architecture Highlights

- **Monorepo**: `packages/shared` (scoring engine, prediction rules, Zod schemas), `apps/api` (Fastify + raw `ws` + simulator + AI queue), `apps/web` (React + Vite + Tailwind CSS + PWA).
- **Exact Raw WebSocket Contract**: Uses `ws` at `/ws?matchId=<id>&since=<seq>` (wire-compatible with standard WS test clients).
- **Triple-mode persistence (auto-detected from `DATABASE_URL`)**:
  - **MongoDB / MongoDB Atlas** when `DATABASE_URL` (or `MONGODB_URI`) starts with `mongodb://` or `mongodb+srv://`.
  - **PostgreSQL + Redis Pub/Sub** when `DATABASE_URL` starts with `postgres://` / `postgresql://` and `REDIS_URL` is set (`docker compose --profile scale up`).
  - **Built-in SQLite (`node:sqlite`) + in-process Pub/Sub** automatically when empty for zero-setup local dev & tests.
- **Free-Tier Multi-Provider AI Router & Quota Protection**:
  - **Task routing with auto-failover**:
    - `commentary` / `moderation`: **Groq → Cloudflare Workers AI → Gemini → OpenRouter → Ollama → OpenAI**
    - `ask` / `summary`: **Gemini → Groq → OpenRouter → Ollama → Cloudflare → OpenAI**
  - **1 AI request per ball** (shared across all fans, never per fan), stored in DB, broadcast asynchronously over WS.
  - **Bounded AI request queue** with concurrency cap, RPM sliding window, and exponential backoff on `429`.
  - **Answer caching** for "Ask the Match" keyed by `(matchId, cycle, normalizedQuestion, lastSeq)`.
  - **Hallucination guardrails**: DB-first facts JSON + `temperature: 0` + numeric output verifier + deterministic SQL/template fallback.
- **Bonus Features Included**:
  - **Offline PWA scorecard** (`manifest.webmanifest`, `sw.js`, cached scoreboard snapshot).
  - **Voice "Ask the Match"** (Web Speech API mic + optional read-aloud toggle).
  - **Web Push alerts for wickets** (VAPID endpoints + service worker push handler).

## Quick Start (Zero-Config Local Dev)

```bash
npm install
npm run build
# Terminal 1: API + WS + always-live demo simulator (SQLite persistence)
npm run dev:api
# Terminal 2: Mobile-first PWA client
npm run dev:web
```

- Web App: `http://localhost:5173`
- API & WS: `http://localhost:4001` (`ws://localhost:4001/ws?matchId=demo`)
- Default seeded Admin: `admin@krikbuzz.live` / `AdminPass123!` (override via `.env`).

## Running with PostgreSQL + Redis + 2 Scaled WS Instances (G1)

Copy `.env.example` to `.env`, add your free **Groq** and/or **Gemini** API key(s), then:

```bash
# Postgres + Redis only
docker compose up -d

# Full G1 2-instance WS scale demo behind Nginx (port 3000)
docker compose --profile scale up --build
```

## API & WebSocket Contract

| Endpoint | Auth | Notes |
| --- | --- | --- |
| `GET /api/health` | Public | Returns `{ "status": "ok", ... }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `201` `{ token, user }` (always `fan`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `200` `{ token, user }` |
| `GET /api/matches` | Public | Lists matches including always-live `demo` |
| `GET /api/matches/:id/balls?since=<seq>` | Public | Every ball with `seq > since`, ascending |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Replays missed balls in order before live balls |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket: "0-5" \| "6-10" \| "11+" }` (locked once over starts, 1 per fan/over) |
| `GET /api/matches/:id/leaderboard` | Public | Live ranked standings (10 exact / 3 adjacent / 0 miss) |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` — rate limit `5 / 10s` (`429`), AI moderation (`422`) |
| `POST /api/matches/:id/ask` | Public | `{ question }` → `{ answer, cached, source }` |
| `POST /api/matches/:id/simulate` | Admin | `401` unauthenticated, `403` fan, `200` admin |

## Testing & Verification

```bash
# Unit tests (cricket math, extras, locking, scoring) + full API/WS contract tests
npm test

# 50-client <1s fan-out + 10-client reconnect replay benchmark (API must be running)
npm run test:load
```

## Walkthrough Notes

1. **Reconnect Replay**: Clients save `lastSeq` and reconnect to `/ws?matchId=demo&since=<lastSeq>`. The hub subscribes the socket in `replaying` mode **before** querying the DB, buffers live Pub/Sub messages, streams missed balls in ascending `seq` order, drains buffered events with `seq > lastBallSeq`, then switches to `live`.
2. **Preventing AI Hallucinations**: `buildMatchFacts()` computes exact batting, bowling, over, and fall-of-wicket stats deterministically from stored balls. The LLM receives only that JSON at `temperature: 0`, refuses out-of-scope queries, and every number in its reply is verified against the facts JSON before returning.
3. **100,000 Fans Bottlenecks**: Single-node WS serialization/NIC egress & thundering-herd reconnect queries hit first. Mitigate with horizontal WS pods + Redis Cluster/NATS Pub/Sub (serialize once per match per pod), CDN/Redis ring-buffer replay chunks, jittered exponential backoff, PgBouncer + read replicas, and shared O(1) per-ball AI commentary.
<img width="1920" height="1080" alt="image" src="https://github.com/user-attachments/assets/abf2a6e3-6c1c-4876-9627-210381fd00ec" />
