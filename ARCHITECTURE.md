# Krikbuzz Live — Architecture

## 1. System Architecture Diagram

```mermaid
flowchart LR
  User["Browser / PWA Client (React 19 + Vite)"]
  SW["Service Worker + IndexedDB Cache"]
  API["Express REST API (server/src/app.js)"]
  WS["WebSocket Server (/ws, wsServer.js)"]
  Sim["Demo Match Simulator (matchSimulator.js)"]
  DB["Supabase PostgreSQL (Prisma 6)"]
  Redis["Redis Pub/Sub & Lock (Optional)"]
  Groq["Groq API (Primary AI)"]
  Gemini["Gemini API (Fallback AI)"]
  OpenCricket["OpenCricket API (Read-only Tools)"]

  User <--> SW
  User -->|"HTTPS /api/* (JWT Bearer)"| API
  User <-->|"WSS /ws (Subprotocol: krikbuzz-ws, JWT)"| WS
  API <--> DB
  Sim -->|"Transactional Fencing (createBallWithFencing)"| DB
  Sim -->|"broadcastBall / Commentary / Summary"| WS
  WS <-->|"Pub/Sub Events (optional)"| Redis
  Sim <-->|"Distributed Lease (optional)"| Redis
  API -->|"Ask / Moderation"| Groq
  Sim -->|"Async Commentary / Innings Summary"| Groq
  Groq -.->|"Retryable Failure Fallback"| Gemini
  API -->|"Tool Execution"| OpenCricket
```

---

## 2. Frontend & Backend Interactions

- **Frontend (`client/`):** React SPA served via Vercel (`client/vercel.json` SPA rewrites). Routes in `client/src/routes/AppRoutes.jsx` expose `/` (`LandingPage`), `/login`, `/signup`, `/predictions` (public read, authenticated submit), and `/match/demo` (wrapped in `<ProtectedRoute>`).
- **REST Layer (`server/src/routes/`):** Mounted under `/api`:
  - `/api/health` (`GET`)
  - `/api/auth` (`POST /signup`, `POST /login`, `GET /me`, `GET /admin-check`)
  - `/api/matches` (`GET /:id`, `POST /:id/simulate/start`, `POST /:id/simulate/stop`, predictions, leaderboard, chat, commentaries, ask/stream/history)
  - `/api/push` (`GET /vapid-public-key`, `GET /status`, `POST /subscribe`, `POST /unsubscribe`)
- **Database (`Supabase PostgreSQL` + `Prisma 6`):** Supabase is used strictly as managed PostgreSQL via `DATABASE_URL` (transaction pooler, port `6543`) and `DIRECT_URL` (migrations, port `5432`).

---

## 3. Database Data Model

Core models defined in `server/prisma/schema.prisma`:

```mermaid
erDiagram
  User ||--o{ Prediction : submits
  User ||--o{ ChatMessage : sends
  User ||--o{ AskMessage : asks
  User ||--o{ PushSubscription : registers
  Match ||--o{ Player : rosters
  Match ||--o{ Ball : records
  Match ||--o{ Prediction : scopes
  Match ||--o{ ChatMessage : hosts
  Match ||--o{ Commentary : generates
  Match ||--o{ AskMessage : stores
  Match ||--o{ InningsSummary : summarizes
  Ball ||--o| Commentary : triggers
```

- **`User`:** `id`, `name`, `email` (unique), `passwordHash`, `role` (`USER` | `ADMIN`).
- **`Match`:** `id` (e.g., `demo`), `title`, `teamA`, `teamB`, `status`, `simulatorEpoch`, `simulatorOwner`.
- **`Ball`:** `id`, `matchId`, `cycleNumber`, `innings`, `seq`, `over`, `ballNumber`, `runs`, `isWicket`, `isLegal`, `strikerId`, `nonStrikerId`, `bowlerId`, `dismissedPlayerId`. Unique `(matchId, seq)`.
- **`Prediction`:** `id`, `matchId`, `userId`, `cycleNumber`, `innings`, `over`, `bucket` (`0-5`, `6-10`, `11+`), `points`, `isScored`. Unique `(matchId, userId, cycleNumber, innings, over)`.
- **`ChatMessage`:** `id`, `matchId`, `userId`, `content`, `createdAt`.
- **`Commentary`:** `id`, `matchId`, `ballId` (unique nullable), `overRef`, `text`, `isAi`.
- Supporting models: `Player`, `AskMessage`, `InningsSummary`, `PushSubscription`, `WicketPushLog`.

---

## 4. Live Match Simulator & WebSocket Flow

1. **Startup Gating (`server.js` → `startConfiguredDemoSimulator`):**
   - Controlled explicitly by `ENABLE_DEMO_SIMULATOR === 'true'` in `server/src/config/env.js`.
   - When disabled (default in local development), `startConfiguredDemoSimulator()` exits without claiming `simulatorEpoch` or starting timers, preventing local instances from hijacking production's Supabase `Match` row.
2. **Ownership & Fencing (`matchSimulator.js` + `ball.service.js`):**
   - If `REDIS_URL` is configured, `acquireSimulatorLock` acquires a TTL lease and renews it periodically.
   - `claimSimulatorEpoch(matchId, instanceId)` increments `Match.simulatorEpoch` and sets `Match.simulatorOwner`.
   - Every 3 seconds, `tickDemoSimulator()` persists a delivery via `createBallWithFencing()`, which locks the `Match` row (`SELECT ... FOR UPDATE`) and aborts with `STALE_SIMULATOR_LEASE` if `simulatorEpoch` or `simulatorOwner` changed.
3. **WebSocket Upgrade & Event Fan-Out (`wsServer.js` & `useMatchWebSocket.js`):**
   - Clients connect to `/ws?matchId=demo&since=<lastSeq>` using subprotocol `['krikbuzz-ws', jwt]`.
   - `wsServer.js` validates the JWT on HTTP `upgrade`, replays missed persisted `Ball` rows where `seq > since` in ascending order (buffering live arrivals during replay), and fans out `ball`, `chat`, `commentary`, and `innings_summary` events locally and via Redis Pub/Sub (`publishMatchEvent`).

---

## 5. Authentication & Authorization Flow

- **Signup/Login:** Passwords are hashed with `bcryptjs`; `POST /api/auth/login` issues a signed JWT (`JWT_SECRET`, `JWT_EXPIRES_IN`).
- **REST Authorization:** `authenticate` middleware verifies `Authorization: Bearer <token>` and attaches `req.user`; `requireAdmin` enforces `role === 'ADMIN'` (used on `/api/auth/admin-check` and `/api/matches/:id/simulate/start|stop`).
- **WebSocket Authorization:** `extractWsToken()` reads the JWT from the `Sec-WebSocket-Protocol` header (`['krikbuzz-ws', token]`) so tokens are never placed in query strings; invalid or missing tokens are rejected with `HTTP 401` during upgrade.

---

## 6. AI Integration & Fallback Architecture

- **Provider Routing (`aiProvider.service.js`):**
  - Primary inference uses Groq (`groq.service.js`, `openai/gpt-oss-120b`).
  - On retryable errors (`429`, `502`, `503`, `504`, `AI_TIMEOUT`, `AI_RATE_LIMITED`, `AI_UPSTREAM_ERROR`, `AI_UNAVAILABLE`, `GROQ_NOT_CONFIGURED`), it falls back automatically to Gemini (`gemini.service.js`, `gemini-flash-lite-latest`).
  - `createDeduplicatedToolExecutor` caches tool results per turn so fallback never re-executes identical tool calls.
- **Tool Calling (`cricketTools.service.js`):**
  - Grounded match tools: `get_demo_live_match_state`, `get_demo_team_roster`, `get_user_match_predictions`, `get_match_prediction_leaderboard`.
  - External cricket tools (OpenCricket): `search_cricket_matches`, `get_match_details`, `get_match_scorecard`, `search_cricket_players`, `get_player_profile`, `get_team_profile`, `get_competition_standings`, `get_competition_leaderboard`, `get_api_capabilities`.
- **Non-Blocking Guarantees:** Ball commentary (`commentary.service.js`), innings summaries (`inningsSummary.service.js`), and wicket push notifications (`push.service.js`) run asynchronously after ball persistence and never delay score delivery.

---

## 7. Technical Trade-Offs & Known Limitations

- **Single-Match Demo Scope:** The live simulator and UI target the `demo` match (`cycleNumber` isolates repeated demo cycles without deleting historical balls).
- **Shared Database Without Shared Redis:** When local dev and Render point to the same Supabase database without a shared Redis instance, `ENABLE_DEMO_SIMULATOR` must remain `false` locally so local startups do not invalidate Render's `simulatorEpoch`.
- **Synchronous Chat Moderation Latency:** Chat moderation runs before persistence to block abusive messages with HTTP `422`, which adds bounded AI latency (`GEMINI_MODERATION_TIMEOUT_MS`) to chat submissions.
- **OpenCricket Plan Limits:** External cricket tools are constrained to Starter-plan endpoints and cached to respect provider rate limits.
