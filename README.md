# Krikbuzz Live

A real-time cricket match centre featuring a live ball-by-ball match simulator, WebSocket score streaming with sequence replay, over-by-over fan predictions and leaderboard, moderated live fan chat, AI commentary, an AI "Ask the Match" assistant, offline PWA scorecard caching, and Web Push wicket alerts.

---

## 1. Project Overview & Key Features

### Implemented
- **Authentication & Role-Based Access Control:** JWT authentication (`bcryptjs` password hashing, `jsonwebtoken`) with `USER` and `ADMIN` roles enforced on protected REST endpoints and WebSocket upgrades.
- **Live Demo Match & Scoreboard (`/match/demo`):** Ball-by-ball simulator (`demo` match) persisting deliveries with monotonically increasing `seq`, cycle isolation (`cycleNumber`), active striker/non-striker/bowler stats, legal overs, Current Run Rate (CRR), and second-innings Required Run Rate (RRR).
- **Real-Time WebSocket Streaming (`/ws`):** Authenticated WebSocket connections (`['krikbuzz-ws', token]` subprotocol) with per-match rooms, `since=<seq>` missed-ball replay, and Redis Pub/Sub multi-instance fan-out.
- **Over Predictions & Leaderboard (`/predictions`):** Fans predict runs buckets (`0-5`, `6-10`, `11+`) before each over starts; locked at over start, scored on over completion (`10` pts exact, `3` pts adjacent, `0` pts otherwise), with cumulative per-match leaderboards.
- **Moderated Live Fan Chat:** Persistent per-match chat with sliding-window rate limiting (5 messages per 10 seconds) and synchronous AI moderation (HTTP `422` for blocked messages).
- **AI Match Features:**
  - Asynchronous ball-by-ball AI commentary (`Commentary`) that never blocks ball persistence or score broadcasts.
  - Conversational "Ask the Match" assistant with SSE token streaming, persistent per-user/per-match history (`AskMessage`), grounded tool calling, and Groq primary / Gemini fallback inference.
  - Asynchronous AI Innings Summaries (`InningsSummary`) with 3 highlights per completed innings.
- **Offline PWA & Wicket Push Alerts:** Service worker app-shell caching, IndexedDB offline scorecard fallback, and VAPID Web Push notifications when wickets are persisted.
- **Simulator Ownership Guard:** `ENABLE_DEMO_SIMULATOR` boot flag plus PostgreSQL fencing (`simulatorEpoch` / `simulatorOwner`) and optional Redis distributed locking.

### Partially Implemented / Scoped
- **External Cricket Data (OpenCricket API):** Backend `openCricket.service.js` and AI read-only tools are implemented within Starter-plan endpoint limits; the dedicated Real Matches UI was intentionally removed so the web app focuses on the Demo Live Match experience.

### Planned
- **Multi-Match Live Ingestion:** Extending live simulation/ingestion UI and match switching beyond the `demo` match.

---

## 2. Technology Stack

- **Frontend (`client/`):** React 19 (JavaScript), Vite 6, Tailwind CSS 4, React Router DOM 7, Axios, Lucide React.
- **Backend (`server/`):** Node.js (ES Modules), Express 4, `ws` (WebSockets), `ioredis`, `web-push`, `bcryptjs`, `jsonwebtoken`, `dotenv`, `cors`.
- **Database & ORM:** Supabase PostgreSQL with Prisma ORM 6 (`@prisma/client`).
- **AI Providers:** Groq (`openai/gpt-oss-120b` primary) and Google Gemini (`gemini-flash-lite-latest` fallback).
- **Deployment:** Vercel (frontend) and Render (persistent Node.js web service for Express + WebSockets).

---

## 3. Local Setup Instructions

### Prerequisites
- **Node.js** `>= 20.x`
- **npm** `>= 10.x`
- A **Supabase** PostgreSQL project (`DATABASE_URL` pooler port `6543` and `DIRECT_URL` direct port `5432`)

### Installation & Database Setup
```bash
npm run install:all
```

Generate the Prisma client and seed the demo match and fictional player rosters:
```bash
npm --prefix server run prisma:generate
npm --prefix server run prisma:seed
```

### Running Locally
```bash
# Run backend (http://localhost:5000) and frontend (http://localhost:5173) concurrently
npm run dev
```

Or run individually:
```bash
npm run server
npm run client
```

---

## 4. Required Environment Variables

Copy `.env.example` to `.env` at the repository root (or `server/.env` / `client/.env`) and populate the values. Never commit `.env` files or expose backend secrets with a `VITE_` prefix.

### Backend (`server/` / root `.env`)
- **Server & Auth:** `PORT`, `NODE_ENV`, `CLIENT_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`
- **Database:** `DATABASE_URL` (Supabase pooler), `DIRECT_URL` (Supabase direct connection for Prisma)
- **Simulator:** `ENABLE_DEMO_SIMULATOR` (`false` locally when sharing Supabase with production; `true` on the Render production backend)
- **AI Providers:** `GROQ_API_KEY`, `GROQ_MODEL`, `GROQ_TIMEOUT_MS`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_TIMEOUT_MS`, `GEMINI_MODERATION_TIMEOUT_MS`, `GEMINI_RETRY_MAX`, `ASK_HISTORY_MAX_TURNS`
- **OpenCricket (optional):** `CRICKET_API_KEY`, `CRICKET_API_BASE_URL`, `CRICKET_API_PLAN`, `CRICKET_API_TIMEOUT_MS`
- **Redis Scaling (optional):** `REDIS_URL`, `REDIS_CHANNEL_PREFIX`, `SIMULATOR_LOCK_TTL_MS`
- **Web Push (optional):** `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`

### Frontend (`client/.env` / Vercel)
- `VITE_API_URL` (e.g., `http://localhost:5000/api` locally; Render `/api` URL in production)
- `VITE_WS_URL` (optional; derived from `VITE_API_URL` if unset, or set explicitly to `ws://localhost:5000` / `wss://<render-host>`)

See [.env.example](.env.example) for the full variable list and defaults.

---

## 5. Test Login Instructions

`server/prisma/seed.js` seeds only the `demo` match and fictional team rosters—no default user accounts or passwords are pre-seeded in the database.

To test authenticated features locally or in production:
1. Open `/signup` (or call `POST /api/auth/signup` with `{ "name": "...", "email": "...", "password": "..." }`) to create a `USER` account.
2. Sign in at `/login` (or `POST /api/auth/login`) to receive a JWT and access `/match/demo`, predictions submission, chat, and Ask the Match.

---

## 6. AI Usage Log

| Feature | Primary Provider | Fallback Provider | Behavior & Grounding |
| --- | --- | --- | --- |
| **Ask the Match** (`POST /api/matches/:id/ask`, `/ask/stream`) | Groq (`openai/gpt-oss-120b`) | Gemini (`gemini-flash-lite-latest`) | Uses tool calling (`get_demo_live_match_state`, `get_demo_team_roster`, `get_user_match_predictions`, `get_match_prediction_leaderboard`, and OpenCricket tools) with per-turn tool deduplication. Refuses speculative future predictions or unavailable data. |
| **Ball-by-Ball AI Commentary** | Groq | Gemini | Runs asynchronously after a ball is persisted; bounded retries with DB-level `ballId` uniqueness. Never blocks score broadcasts. |
| **AI Innings Summary** | Groq | Gemini | Generates 3 grounded highlights when an innings completes (`InningsSummary`), deduplicated per `(matchId, cycleNumber, innings)`. |
| **Chat Moderation** | Configured AI moderation (`moderation.service.js`) | Fail-safe handling on timeout | Runs synchronously before persisting chat messages; rejects abusive content with HTTP `422`. |

Fallback to Gemini triggers **only** on retryable provider failures (`429`, `502`, `503`, `504`, `AI_TIMEOUT`, `AI_RATE_LIMITED`, `AI_UPSTREAM_ERROR`, `AI_UNAVAILABLE`, `GROQ_NOT_CONFIGURED`).

---

## 7. Test & Build Commands

The project uses Node's built-in test runner (`node --test`) and Vite for production builds:

```bash
# Backend tests (run individual suites sequentially)
node --test server/tests/simulator_enable_flag.test.js
node --test server/tests/phase3_2.test.js
node --test server/tests/phase3_4.test.js
node --test server/tests/phase3_5.test.js

# Frontend tests
node --test client/tests/predictions_ws.test.js
node --test client/tests/navigation_predictions_cleanup.test.js

# Production frontend build & Prisma schema validation
npm --prefix client run build
npm --prefix server run prisma:validate
```
