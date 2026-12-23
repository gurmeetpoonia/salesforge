# Deploying SalesForge on Railway

Five services in one Railway project: **Postgres**, **Redis**, **backend**, **scraper**, **frontend**.
Never commit real values. Set every secret in the Railway dashboard (Variables tab).

## 1. Databases
- New -> Database -> PostgreSQL, and New -> Database -> Redis.
- (Optional) Keep using Neon instead of Railway Postgres: just paste the Neon URL into `DATABASE_URL` / `DIRECT_URL` below.

## 2. backend (Docker, root directory `backend`)
Settings -> Custom Start Command: `sh -c "npx prisma migrate deploy && node server.js"`
Healthcheck path: `/api/health`

| Variable | Value |
|---|---|
| `PORT` | `3000` |
| `NODE_ENV` | `production` |
| `JWT_SECRET` | `openssl rand -hex 32` |
| `DATABASE_URL`, `DIRECT_URL` | `${{Postgres.DATABASE_URL}}` |
| `REDIS_URL` | `${{Redis.REDIS_URL}}` |
| `SCRAPER_API_URL` | `http://scraper.railway.internal:8000` |
| `FRONTEND_URL`, `API_URL` | the frontend's public URL, e.g. `https://xxxx.up.railway.app` |
| `GOOGLE_CLIENT_ID` | your Google OAuth client id |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | as in your local `.env` |
| `SMTP_HOST/PORT/SECURE/USER/PASS`, `EMAIL_FROM` | as in your local `.env` |
| `IMAP_HOST/PORT/USER/PASS` | as in your local `.env` (reply detection) |

The backend does not need a public domain; the frontend reaches it over the private network.

## 3. scraper (Docker, root directory empty = repo root)
Variable `RAILWAY_DOCKERFILE_PATH` = `scraper/Dockerfile.with-tool`, plus `PORT` = `8000`,
`SCRAPER_ENGINE`, `APOLLO_API_KEY`, `SERPER_API_KEY` (as in `.env.example`). No public domain.

## 4. frontend (Docker, root directory `frontend`)
| Variable | Value |
|---|---|
| `BACKEND_URL` | `http://backend.railway.internal:3000` (use the backend service private name) |
| `DNS_RESOLVER` | `[fd12::10]` (Railway private DNS; needed so nginx follows backend redeploys) |
| `VITE_GOOGLE_CLIENT_ID` | your Google OAuth client id (build-time) |

Settings -> Networking -> Generate Domain. Put that URL into the backend's `FRONTEND_URL` / `API_URL`.
nginx listens on Railway's `PORT` automatically; `/api/*` is proxied to the backend.

## 5. Google login
Google Cloud Console -> OAuth client -> Authorized JavaScript origins: add the frontend's Railway URL.

## Notes
- Service names above (`backend`, `scraper`, `Postgres`, `Redis`) must match the names in your Railway project, or change the URLs.
- Redeploy the frontend after changing `VITE_GOOGLE_CLIENT_ID` (it is baked in at build time).
- Railway is paid after the trial credit; the scraper (Chromium) is the heaviest service.
