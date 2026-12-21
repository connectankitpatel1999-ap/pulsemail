<p align="center">
  <img src="docs/images/pulsemail-banner.jpg" alt="PulseMail — Enterprise Bulk Sending, Sequencing & Deliverability Autopilot" width="100%" />
</p>

# PulseMail — Bulk Email, Sequencing & Deliverability Autopilot Platform

> **Portfolio copy.** Client branding has been replaced with the fictional "Northwind" brand (`northwind-demo.com`), and every address in the code and tests is a placeholder. No real customer data, keys or contacts are included.

**PulseMail** is an enterprise-ready, in-house email outreach and deliverability platform built with **React, TypeScript, Express, PostgreSQL (Prisma ORM), and Redis/BullMQ**. It combines high-volume campaign dispatch, AI-assisted template creation, multi-step follow-up sequences, inbound reply triage, daily warm-up slicing, an automated deliverability circuit breaker, and an async lead verification pipeline behind strict role-based security and sandbox guards.

---

## Key Capabilities

### 1. Scalable Campaign Dispatch & Multi-Provider Delivery
- **Chunked BullMQ Dispatch:** Materializes large audiences (100k+ leads) in bounded paginated batches (`queue.addBulk`) with deterministic job IDs and a reconciliation sweeper (`reconcileQueuedLogs`) to prevent HTTP request timeouts and duplicate sends.
- **Provider-Agnostic Adapters:** Switch seamlessly via `.env` (`EMAIL_PROVIDER`) between **SMTP**, **Brevo**, **Resend**, **Infobip v3**, and **AWS SES** with attachment streaming (`Cloudinary` / stored attachments / SES raw MIME).
- **Rate Limiting & Quota Protection:** Combines BullMQ per-second throttling with atomic Redis hourly/daily window caps and queue pause/resume scheduling—eliminating retry thundering herds.
- **Hard Sandbox Mode:** `EMAIL_MODE=sandbox` strictly enforces rerouting to `SANDBOX_REDIRECT_EMAIL` (or local Mailpit) and blocks accidental production leaks at startup and runtime.

### 2. Phase 3 Autopilot Engine (`AutopilotPage`)
![PulseMail Autopilot & Circuit Breaker Pipeline](docs/images/autopilot-pipeline.jpg)

- **Multi-Step Sequences:** Chain ordered `EMAIL` and `WAIT` steps with business-day delay calculation (skipping weekends), full email threading (`Message-ID`, `In-Reply-To`, `References`, `Re:` subject formatting), and global auto-stop on reply, bounce, unsubscribe, or complaint.
- **Inbound Reply Detection & Triage:** Ingests replies via authenticated webhooks (`POST /api/webhooks/inbound-reply`) and native TLS/TCP IMAP polling (`pollImapInbox`), matches headers against `SendLog.providerMessageId` / `SequenceEnrollment`, classifies replies (`POSITIVE`, `OOO`, `UNSUBSCRIBE`, `NEUTRAL`), auto-suppresses unsubscribes, and alerts on positive leads.
- **Daily Warm-Up & Deliverability Circuit Breaker:** Dispatches configurable daily warm-up volume ramps across prioritized segments while monitoring rolling 24-hour bounce (`>2%`), complaint (`>0.1%`), and provider balance thresholds—automatically pausing queues/sequences/warm-ups on trips until an **Admin** approves reset.
- **Async Lead Verification Pipeline:** Processes bulk email/CSV batches in BullMQ using RFC syntax + DNS MX checks plus optional **MillionVerifier** or **ZeroBounce** API integration, auto-routing `verified_valid` contacts to eligible lists and `risky`/`invalid` addresses to quarantine lists.

### 3. Security, Analytics & Workspace Governance
- **Hardened Security & RBAC:** Strict `ADMIN`-only guards on live launches, sequence enrollment, warm-up execution, suppression deletion, and breaker resets; failed-login & webhook rate limiting; XSS HTML sanitization (`sanitize-html`) on templates; and HMAC Svix (Resend), RSA (AWS SNS), IP allowlist (Infobip), and `x-webhook-secret` verification.
- **SQL Analytics & Cost Telemetry:** PostgreSQL `GROUP BY` / `COUNT(*) FILTER` / `date_trunc` aggregations in `analyticsService.ts` paired with background Infobip telemetry/balance sync (`providerSync.ts`).
- **One-Click Unsubscribe Compliance:** Visible clickable unsubscribe footers auto-injected when omitted, backed by HMAC-SHA256 tokens and RFC 8058 `List-Unsubscribe-Post` headers.
- **AI Template Studio & Brand Signatures:** Google Gemini template generation (`templateGenerator.ts`) with automatic brand signature enforcement (`Best Regards, Team ...`).

---

## System Architecture

![PulseMail System Architecture](docs/images/system-architecture.jpg)

| Layer | Technologies | Responsibilities |
|---|---|---|
| **Frontend** | React 18, TypeScript, Vite, Tailwind CSS, Lucide Icons | Dashboard, Campaigns, Automation Bot, Autopilot Engine, Templates, Audiences, Validator, Suppressions, Logs |
| **API Server** | Node.js, Express, Zod, Helmet, Express Rate Limit | REST API, JWT Auth & RBAC, HTML Sanitization, Signed Unsubscribe & Webhook Ingestion |
| **Worker Engine** | BullMQ, IORedis (`worker.ts`) | Chunked campaign dispatch, sequence step scheduling, daily warm-up slicing, IMAP polling, breaker checks, lead verification |
| **Database** | PostgreSQL, Prisma ORM | Campaigns, Contacts, SendLogs, WebhookEvents, Sequences, InboundReplies, WarmupPlans, CircuitBreakerState, VerificationBatches |

---

## Directory Structure

```text
pulsemail-email-sender/
├── .env.example
├── docker-compose.yml            # Local PostgreSQL 16, Redis 7, and Mailpit
├── render.yaml                   # Render blueprint (API + dedicated Worker + Static Web)
├── package.json
├── docs/images/                  # README hero banner & architecture diagrams
├── backend/
│   ├── prisma/
│   │   ├── schema.prisma
│   │   ├── seed.ts
│   │   └── migrations/           # Initial schema through 20261208000000_phase3_autopilot_engine
│   ├── src/
│   │   ├── app.ts                # Express app & route mounting
│   │   ├── index.ts              # API server entrypoint (optional embedded worker)
│   │   ├── worker.ts             # Dedicated standalone BullMQ worker entrypoint
│   │   ├── config/env.ts         # Zod-validated environment configuration
│   │   ├── middleware/           # auth.ts (JWT/RBAC), rateLimit.ts, errorHandler.ts
│   │   ├── providers/            # smtp, rest (Brevo/Resend/Infobip), ses, sandbox guard
│   │   ├── queue/                # campaignQueue.ts, rateLimiter.ts, connection.ts
│   │   ├── routes/               # campaigns, autopilot, automation, webhooks, reports, auth, etc.
│   │   └── services/             # sequenceEngine, inboundReplies, warmupAndBreaker, leadVerificationPipeline, analyticsService, etc.
│   └── tests/                    # Automated unit & integration tests (`node:test`)
└── frontend/
    └── src/
        ├── components/           # Layout, Modals, Notification Bell (delayed ignore/undo), StatusBadge
        ├── lib/api.ts            # Fetch wrapper, auth header, tab prefetching
        └── pages/                # AutopilotPage, CampaignsPage, AutomationBotPage, DashboardPage, TemplatesPage, etc.
```

---

## Local Development Setup

### 1. Configure Environment
```powershell
Copy-Item .env.example .env
Copy-Item .env.example backend/.env
```
Update `DATABASE_URL` and `REDIS_URL` (use Docker Compose below for local services, or Neon/Upstash URLs).

### 2. Start Local Infrastructure (Optional Docker Compose)
```bash
docker compose up -d
```
- PostgreSQL: `localhost:5432`
- Redis: `localhost:6379`
- Mailpit SMTP (`localhost:1025`) & Web Inbox ([http://localhost:8025](http://localhost:8025))

### 3. Install, Migrate & Seed
```bash
npm --prefix backend install
npm --prefix frontend install

npm --prefix backend run db:generate
npm --prefix backend run db:migrate
npm --prefix backend run db:seed
```
Default seeded admin credentials come from `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` in `.env`.

### 4. Run Servers
```bash
# Terminal 1: Backend API (+ embedded worker when EMBEDDED_WORKER=true)
npm run dev:backend

# Terminal 2: Separate BullMQ worker (required when EMBEDDED_WORKER=false)
npm run dev:worker

# Terminal 3: Frontend Vite server (http://localhost:5173)
npm run dev:frontend
```

---

## Key Environment Variables

See [`.env.example`](.env.example) for the complete reference:

- **Core & Auth:** `NODE_ENV`, `PORT`, `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `UNSUBSCRIBE_SECRET`, `APP_BASE_URL`, `FRONTEND_URL`, `CORS_ORIGIN`, `TRUST_PROXY`
- **Providers & Sandbox:** `EMAIL_MODE` (`sandbox` | `production`), `SANDBOX_REDIRECT_EMAIL`, `EMAIL_PROVIDER` (`smtp` | `brevo` | `resend` | `infobip` | `ses`), `REST_API_KEY`, `REST_API_BASE_URL`, `SMTP_*`, `AWS_*`
- **Rate Limits & Worker:** `RATE_LIMIT_PER_SECOND`, `RATE_LIMIT_PER_HOUR`, `RATE_LIMIT_PER_DAY`, `WORKER_CONCURRENCY`, `EMBEDDED_WORKER`
- **Webhooks:** `WEBHOOK_SECRET`, `RESEND_WEBHOOK_SECRET`, `AWS_SNS_TOPIC_ARN`, `INFOBIP_WEBHOOK_ALLOWLIST`
- **Autopilot (IMAP, Verifiers & Circuit Breaker):**
  - `IMAP_HOST`, `IMAP_PORT`, `IMAP_SECURE`, `IMAP_USER`, `IMAP_PASS`, `IMAP_MAILBOX`
  - `MILLIONVERIFIER_API_KEY`, `ZEROBOUNCE_API_KEY`
  - `BREAKER_BOUNCE_THRESHOLD` (`0.02`), `BREAKER_COMPLAINT_THRESHOLD` (`0.001`), `BREAKER_MIN_BALANCE` (`100`), `BREAKER_MIN_SAMPLE` (`20`)

---

## Testing & Verification

```bash
# Run full backend unit & integration suite (86 tests)
npm --prefix backend test

# Typecheck backend & frontend
backend/node_modules/.bin/tsc -p backend/tsconfig.json --noEmit
frontend/node_modules/.bin/tsc -p frontend/tsconfig.json --noEmit

# Production builds
npm run build:backend
npm run build:frontend
```

---

## Cloud Deployment (Render Blueprint)

[`render.yaml`](render.yaml) provisions three decoupled services so free-tier web sleep never interrupts scheduled sequences, warm-ups, or background queues:
1. **`pulsemail-api`** — Express API (`EMBEDDED_WORKER=false`), auto-runs `prisma migrate deploy` on boot.
2. **`pulsemail-worker`** — Always-on Node background worker (`npm run start:worker`).
3. **`pulsemail-web`** — Static Vite bundle (`frontend/dist`) with SPA rewrite rules.
