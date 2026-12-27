# Krikbuzz Live

A real-time cricket match centre where users can follow live cricket scores, ball-by-ball commentary, predict match outcomes, interact with other fans, and use AI-powered cricket assistance.

> **Current Status:** Phase 1 — Project Foundation

---

## 1. Project Overview

Krikbuzz Live is structured as a clean, modular monorepo with independent frontend (`client/`) and backend (`server/`) applications. Phase 1 establishes the core architecture, UI foundation, Express API server, health endpoint, and Supabase PostgreSQL + Prisma schema skeleton.

---

## 2. Technology Stack

### Frontend (`client/`)
- **React.js** (JavaScript)
- **Vite**
- **Tailwind CSS**
- **React Router DOM**
- **Axios**
- **Lucide React**

### Backend (`server/`)
- **Node.js** (ES Modules)
- **Express.js**
- **dotenv**
- **cors**
- **Prisma ORM**

### Database
- **Supabase PostgreSQL** (via Prisma ORM)

---

## 3. Folder Structure

```text
krikbuzz-live/
├── client/
│   ├── public/
│   ├── src/
│   │   ├── assets/
│   │   ├── components/
│   │   │   ├── common/
│   │   │   ├── layout/
│   │   │   └── ui/
│   │   ├── context/
│   │   ├── hooks/
│   │   ├── layouts/
│   │   ├── pages/
│   │   ├── routes/
│   │   ├── services/
│   │   ├── utils/
│   │   ├── App.jsx
│   │   ├── index.css
│   │   └── main.jsx
│   ├── index.html
│   ├── package.json
│   └── vite.config.js
├── server/
│   ├── prisma/
│   │   └── schema.prisma
│   ├── src/
│   │   ├── config/
│   │   ├── controllers/
│   │   ├── middleware/
│   │   ├── routes/
│   │   ├── services/
│   │   ├── utils/
│   │   ├── app.js
│   │   └── server.js
│   └── package.json
├── docs/
├── .env.example
├── .gitignore
├── package.json
└── README.md
```

---

## 4. Prerequisites

- **Node.js** `>= 20.x` (tested on `v22.x`)
- **npm** `>= 10.x`
- A **Supabase** project (for PostgreSQL database connectivity in upcoming phases)

---

## 5. Installation Instructions

From the project root:

```bash
npm run install:all
```

Or install each workspace individually:

```bash
npm install
npm --prefix server install
npm --prefix client install
```

---

## 6. Supabase Project Setup

1. Create a new project in [Supabase](https://supabase.com/).
2. Navigate to **Project Settings → Database**.
3. Copy two PostgreSQL connection strings:
   - **Connection Pooler (Transaction mode, port `6543`)** → use as `DATABASE_URL` (append `?pgbouncer=true` if required by your connection string).
   - **Direct Connection (port `5432`)** → use as `DIRECT_URL` (used by Prisma for schema migrations).
4. **Do not** use Supabase Auth or Supabase Realtime—Krikbuzz Live uses Supabase strictly as its managed PostgreSQL database via Prisma ORM.

---

## 7. Environment Variable Configuration

Copy `.env.example` to `.env` at the project root (or inside `server/`):

```bash
cp .env.example .env
```

Fill in the values:

```env
PORT=5000
NODE_ENV=development
CLIENT_URL=http://localhost:5173
ENABLE_DEMO_SIMULATOR=false

DATABASE_URL=
DIRECT_URL=

VITE_API_URL=http://localhost:5000/api
```

> **Production Note (Render):** Set `ENABLE_DEMO_SIMULATOR=true` on the Render backend service so only production runs the demo match simulator against Supabase. Leave `ENABLE_DEMO_SIMULATOR=false` (or unset) locally so local development cannot overwrite production's simulator fencing epoch.

> **Security Note:** Never commit `.env` files to version control, and never expose database credentials using `VITE_` variables.

---

## 8. How to Run Frontend and Backend

### Run both concurrently (recommended)
```bash
npm run dev
```

### Run individually
```bash
# Frontend only (http://localhost:5173)
npm run client

# Backend only (http://localhost:5000)
npm run server
```

---

## 9. Health Endpoint Testing

Verify the Express backend is running:

```bash
curl http://localhost:5000/api/health
```

Expected response (`200 OK`):

```json
{
  "status": "ok"
}
```

You can also visit `http://localhost:5173/match/demo` in the browser to verify frontend-to-backend communication via the built-in health check panel.

---

## 10. Current Phase 1 Limitations

- **Authentication** (`/login`, `/signup`) displays UI placeholders only; JWT and password hashing are not yet implemented.
- **Match Centre** (`/match/demo`) is a development placeholder; live scoreboards and demo match preview use static data.
- **Database migrations** have not been executed yet; `schema.prisma` contains the initial model skeletons awaiting valid Supabase credentials.
- **Future API routes** (`/api/auth`, `/api/matches`, predictions, leaderboard, chat, AI assistant) are documented in `server/src/routes/index.js` but not yet implemented.

---

## 11. Planned Development Phases

1. **Phase 2:** User authentication (JWT with `jsonwebtoken`, password hashing with `bcryptjs`, role management) & Supabase Prisma migrations.
2. **Phase 3:** Match management, live scoreboard, ball-by-ball commentary, and real-time WebSocket updates (`ws`).
3. **Phase 4:** Community predictions, fan leaderboard, and live fan chat.
4. **Phase 5:** AI-generated commentary and "Ask the Match" assistant powered by the Gemini API, plus Redis Pub/Sub scaling.
