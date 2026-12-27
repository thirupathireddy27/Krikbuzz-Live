# Krikbuzz Live

Krikbuzz Live is a full-stack cricket platform for live match scores, replayable ball-by-ball updates, fan predictions, chat, leaderboards, and data-grounded match AI.

## Architecture

```mermaid
flowchart LR
    Browser[React frontend] -->|REST| Nginx[Nginx / reverse proxy]
    Browser -->|Native WebSocket| Nginx
    Nginx -->|HTTP| Backend[Express backend instances]
    Nginx -->|Upgrade /ws| Backend
    Backend --> Postgres[(PostgreSQL)]
    Backend --> Redis[(Redis Pub/Sub and rate limits)]
    Backend --> Gemini[Google Gemini]
    Backend --> Simulator[Demo match simulator]
    Simulator -->|Postgres advisory lock| Postgres
```

PostgreSQL is the source of truth. Redis distributes real-time events and rate-limit state across backend instances. The demo simulator uses a PostgreSQL advisory lock so only one instance generates the demo match.
Committed ball events are published to match-specific Redis channels such as
`krikbuzz:balls:demo`. Each backend instance subscribes only to channels for
match rooms that have local WebSocket clients. Redis Pub/Sub is transient
fan-out; PostgreSQL replay remains the durable source for reconnects.

## Tech stack

- Frontend: React 18, Vite, TypeScript, Tailwind CSS, React Query, React Router
- Backend: Node.js, Express, TypeScript, native `ws`
- Database: PostgreSQL 17, Prisma
- Cache and messaging: Redis 7
- AI: Google Gemini API
- Deployment: Docker, Docker Compose, Nginx

## Features

- Live matches and match centre scoreboards
- Transactional ball scoring with extras and wickets
- Replayable WebSocket ball feed
- Realtime fan chat and Redis rate limiting
- Over predictions and deterministic leaderboard
- Gemini moderation and data-grounded Ask Match
- Async cricket commentary jobs
- FAN and ADMIN authentication
- Responsive and accessible frontend

## Folder structure

```text
krikbuzz-live/
  apps/
    frontend/
      src/
      Dockerfile
      nginx.conf
    backend/
      prisma/
      src/
      Dockerfile
  packages/shared/
  docs/
  docker-compose.yml
  docker-compose.prod.yml
  .env.production.example
```

## Local installation

Requirements:

- Node.js 22+
- npm 10+
- PostgreSQL and Redis, or Docker

```sh
npm install
cp .env.example .env
cp apps/backend/.env.example apps/backend/.env
cp apps/frontend/.env.example apps/frontend/.env
docker compose up -d postgres redis
npm run db:generate
npm run db:deploy
npm run db:seed
npm run dev
```

Frontend: `http://localhost:5173`

Backend: `http://localhost:3000`

WebSocket: `ws://localhost:3000/ws?matchId=demo&since=0`

## Environment variables

### Root

| Variable            | Description                    |
| ------------------- | ------------------------------ |
| `POSTGRES_DB`       | PostgreSQL database name       |
| `POSTGRES_USER`     | PostgreSQL application user    |
| `POSTGRES_PASSWORD` | PostgreSQL password            |
| `REDIS_PASSWORD`    | Redis authentication password  |
| `POSTGRES_PORT`     | Local loopback PostgreSQL port |
| `REDIS_PORT`        | Local loopback Redis port      |

### Backend

| Variable                       | Description                                           |
| ------------------------------ | ----------------------------------------------------- |
| `DATABASE_URL`                 | Prisma PostgreSQL connection string                   |
| `REDIS_URL`                    | Redis connection string                               |
| `JWT_SECRET`                   | Secret of at least 32 bytes; never expose publicly    |
| `JWT_ACCESS_TOKEN_TTL_SECONDS` | Access token lifetime                                 |
| `CORS_ORIGIN`                  | Comma-separated production origins                    |
| `GEMINI_API_KEY`               | Server-only Google Gemini API key                     |
| `GEMINI_MODEL`                 | Gemini model ID; recommended: `gemini-3.5-flash-lite` |
| `PG_POOL_MAX`                  | PostgreSQL pool maximum                               |
| `LOG_DIR`                      | Optional persistent application log directory         |

Never commit `.env` or real API keys.

## Database setup

```sh
npm run db:validate
npm run db:generate
npm run db:migrate -- --name <migration-name>
npm run db:deploy
npm run db:seed
```

Production deployments should use `npm run db:deploy`, not interactive migrations.

## Docker

Development services:

```sh
docker compose up -d
docker compose down
```

Production template:

```sh
cp .env.production.example .env.production
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

The production Compose file:

- Publishes PostgreSQL and Redis only on the private Compose network
- Runs migrations before backend startup
- Runs frontend through Nginx
- Adds JSON log rotation
- Uses named volumes for database and Redis data
- Applies backend and frontend health checks
- Supports multiple backend instances

## API documentation

Import [docs/Krikbuzz-Live.postman_collection.json](docs/Krikbuzz-Live.postman_collection.json).

Core endpoints:

| Method | Path                                        | Authentication | Purpose                            |
| ------ | ------------------------------------------- | -------------- | ---------------------------------- |
| GET    | `/api/health`                               | None           | Health check                       |
| POST   | `/api/auth/signup`                          | None           | Create FAN account                 |
| POST   | `/api/auth/login`                           | None           | Receive JWT                        |
| GET    | `/api/matches`                              | None           | List matches                       |
| GET    | `/api/matches/:id`                          | None           | Match details and score            |
| GET    | `/api/matches/:id/balls?since=0`            | None           | Replay ordered deliveries          |
| POST   | `/api/matches/:id/predictions`              | FAN JWT        | Submit over prediction             |
| GET    | `/api/matches/:id/leaderboard`              | None           | Ranked predictions                 |
| POST   | `/api/matches/:id/chat`                     | FAN JWT        | Send moderated chat                |
| GET    | `/api/matches/:id/chat?limit=50`            | None           | Chat history                       |
| POST   | `/api/matches/:id/ask`                      | FAN JWT        | Ask grounded match question        |
| GET    | `/api/matches/:id/innings/:innings/summary` | None           | Retrieve generated innings summary |
| POST   | `/api/matches/:id/simulate`                 | ADMIN JWT      | Start demo simulation              |

Protected requests use `Authorization: Bearer <token>`.

## WebSocket event documentation

Endpoint:

```text
ws://localhost:3000/ws?matchId=demo&since=0
```

Ball event:

```json
{ "type": "ball", "seq": 1, "ball": {} }
```

Commentary event:

```json
{ "type": "commentary", "matchId": "demo", "seq": 1, "commentary": "..." }
```

Chat event:

```json
{ "type": "chat", "matchId": "demo", "message": {} }
```

Clients persist the last successfully received sequence and reconnect with `since=<sequence>`. The server reconciles replay and live events to prevent duplicates and gaps.

## Progressive Web App

For local development, set `VITE_WS_URL=ws://localhost:3000/ws`.
For a deployed frontend, set `VITE_BACKEND_DOMAIN` to the public Railway
backend domain or set `VITE_WS_URL` to the exact `wss://` WebSocket URL.
Set `VITE_API_BASE_URL` to the same backend origin when REST calls must not
use the frontend origin.

The frontend is installable through `manifest.webmanifest` and registers
`sw.js` in production builds. The service worker precaches the app shell and
caches fetched same-origin static assets. The latest match scorecard is stored
in local storage separately from live state.

When offline, the match centre restores the latest cached scorecard and shows
an explicit "Offline" / "Cached" indicator. Cached scores are never shown with
a live badge. Returning online immediately starts the WebSocket reconnection
flow and reconnects using the persisted last sequence so missed PostgreSQL
balls are replayed.

## Test instructions

```sh
npm test
npm run test:typecheck
npm run typecheck
npm run lint
npm run format:check
npm run build
```

See [docs/FINAL_TEST_REPORT.md](docs/FINAL_TEST_REPORT.md) for executed and unresolved checks.

## Deployment

1. Create a strong JWT secret and database/Redis passwords.
2. Set `CORS_ORIGIN` to exact HTTPS frontend domains.
3. Set `GEMINI_API_KEY` only in the backend secret store.
4. Use TLS termination and HTTPS/WSS at the public reverse proxy.
5. Run database migrations before starting backend instances.
6. Start at least two backend instances for Redis Pub/Sub verification.
7. Configure the public proxy to preserve `Upgrade` and `Connection` headers.
8. Configure health checks for `/api/health` and frontend `/health`.
9. Configure log retention and monitoring.

### Gemini and secret rotation

Use `gemini-3.5-flash-lite`, the low-cost model selected for cricket
commentary, moderation, and intent classification. Commentary jobs only call
Gemini for selected important deliveries; normal deliveries use deterministic
verified-fact commentary. This does not replace secret rotation.

Before public use, rotate the PostgreSQL password, Redis password, Gemini API
key, and JWT secret. Remove the old values from Railway, local shells, and
history, then update the backend environment. Existing JWTs signed with the old
JWT secret will stop working after rotation. Demo database credentials must not
be reused outside local development.

## Demo login credentials

Local development only:

| Role  | Email                  | Password         |
| ----- | ---------------------- | ---------------- |
| FAN   | `fan@krikbuzz.local`   | `fan-demo-123`   |
| ADMIN | `admin@krikbuzz.local` | `admin-demo-123` |

Do not use these credentials outside local development.
