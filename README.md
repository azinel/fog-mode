# Fog Mode

**Cloud-native railway connection risk monitoring and alerting platform for Indian Railways.**

Fog Mode tracks multi-leg rail connections using live data from the [RailCore API](https://ir.railcore.tech/v1), normalizes ambiguous feed semantics (distinguishing confirmed live updates from predicted, estimated, or stale timings), evaluates transfer feasibility with a fail-safe risk engine, and dispatches deduplicated alerts through Amazon SNS when a connection's risk state changes.

---

## Table of Contents

- [Key Features](#key-features)
- [System Architecture](#system-architecture)
- [End-to-End Monitoring & Alerting Flow](#end-to-end-monitoring--alerting-flow)
- [Connection Risk Engine](#connection-risk-engine)
- [DynamoDB Single-Table Design](#dynamodb-single-table-design)
- [Repository Structure](#repository-structure)
- [API Reference](#api-reference)
- [Frontend Architecture](#frontend-architecture)
- [Configuration & Environment Variables](#configuration--environment-variables)
- [Local Development](#local-development)
- [Testing](#testing)
- [AWS Infrastructure & Deployment](#aws-infrastructure--deployment)
- [CI/CD Pipelines](#cicd-pipelines)
- [Security & Reliability](#security--reliability)

---

## Key Features

- **Fail-safe connection risk engine** — Refuses to mark a connection `SAFE` on predicted, estimated, scheduled-only, stale, conflicting, or delay-missing data. Missing delays are never defaulted to `0`.
- **RailCore normalization layer** — Translates upstream train live, train schedule, and station board payloads into a unified normalized schema while preserving exact timing basis and freshness metadata.
- **Event-driven automated monitoring** — Runs as an AWS Lambda function (`arm64`, Node.js 22) triggered on a configurable Amazon EventBridge schedule (default: `rate(5 minutes)`), decoupled from the API service.
- **Distributed lease locking** — Uses a conditional DynamoDB lease item (`MONITORING_LOCK#CYCLE`) shared between Lambda and ECS to prevent overlapping monitoring cycles across compute targets.
- **Idempotent transitions & alerts** — Atomic DynamoDB `TransactWriteCommand` transactions prevent duplicate transition events and duplicate notifications across retries and concurrent executions.
- **Provider-independent notifications** — Delivers risk transition alerts via Amazon SNS in production or a local JSON file adapter during development, with deterministic UUIDv4 IDs and bounded retry logic.
- **Dual storage drivers** — Runs identically against local JSON files (`JOURNEY_STORAGE_DRIVER=file`) for zero-dependency local dev or Amazon DynamoDB single-table storage (`JOURNEY_STORAGE_DRIVER=dynamodb`) in AWS.
- **Product landing page + intelligence dashboard** — React 19 + Vite frontend with hash-based routing (`#/` and `#/app`) tailored for Amazon S3 static hosting.

---

## System Architecture

Production runs in AWS `ap-southeast-2`. The Express API runs in **ECS Express Mode** with `MONITORING_ENABLED=false` and `MONITORING_SCHEDULER_MODE=external` so scheduled checks execute exclusively inside AWS Lambda while manual triggers remain available via HTTP.

```mermaid
flowchart TD
    User["User Browser"] --> S3["Amazon S3 Static Hosting<br/>(fog-mode-frontend)<br/>React 19 + Vite<br/>Landing (#/) and Dashboard (#/app)"]
    S3 -->|"HTTPS /api/v1 & /health"| ECS["Amazon ECS Express Mode<br/>(fog-mode-api)<br/>Node.js 22 + Express 5<br/>Docker (linux/amd64, port 3000)"]

    EB["Amazon EventBridge Rule<br/>(rate(5 minutes))"] -->|"Scheduled Event<br/>(MaxRetryAttempts: 0)"| Lambda["AWS Lambda<br/>(fog-mode-monitoring-prod-monitoring)<br/>Node.js 22 (arm64, 256 MB, 60 s)<br/>src/lambda/monitoring.handler"]

    ECS -->|"GET /trains/*, /stations/*"| RailCore["RailCore API<br/>(ir.railcore.tech/v1)"]
    Lambda -->|"Per-cycle cached<br/>GET /trains/*, /stations/*"| RailCore

    Secrets["AWS Secrets Manager<br/>(fog-mode/railcore)"] -.->|"RAILCORE_KEY"| ECS
    Secrets -.->|"RAILCORE_KEY"| Lambda

    ECS -->|"Journeys, Events,<br/>Notifications, Cycle Lock"| DDB["Amazon DynamoDB<br/>Single Table: fog-mode-data<br/>(+ GSI1)"]
    Lambda -->|"Journeys, Events,<br/>Notifications, Cycle Lock"| DDB

    ECS -->|"sns:Publish<br/>(manual runs / retries)"| SNS["Amazon SNS Topic<br/>(Fog Mode Alerts)"]
    Lambda -->|"sns:Publish<br/>(scheduled transitions)"| SNS

    ECS -.->|"Structured JSON Logs"| CW["Amazon CloudWatch Logs<br/>(secret-redacted)"]
    Lambda -.->|"Structured JSON Logs<br/>(30-day retention)"| CW
```

### Architecture Highlights

| Layer | Technology | Responsibility |
| --- | --- | --- |
| **Frontend** | React 19, Vite 6, plain CSS design tokens | Product landing page (`#/`) and Connection Intelligence dashboard (`#/app`), hosted on S3 |
| **API Service** | Express 5, Node.js 22, Helmet, CORS, Docker | CRUD for journeys, live RailCore proxy, manual risk assessment, manual monitoring runs, notification listing & retries |
| **Scheduled Runner** | AWS Lambda (`arm64`), EventBridge, AWS SAM | Executes exactly one monitoring cycle per invocation using the same core services & repositories as the API |
| **Data Store** | Amazon DynamoDB single table (`fog-mode-data`) / local JSON | Stores journeys, risk transition events, notifications, uniqueness guards, and the distributed cycle lock |
| **Alerting** | Amazon SNS / local JSON delivery adapter | Publishes structured alert JSON with `MessageAttributes` (`notificationType`, `riskLevel`) |
| **Secrets & Logs** | AWS Secrets Manager, CloudWatch Logs | Injects `RAILCORE_KEY` without hardcoding; structured JSON logging redacts secrets |

---

## End-to-End Monitoring & Alerting Flow

Every monitoring cycle—whether triggered by EventBridge → Lambda, a local in-process interval timer, or `POST /api/v1/monitoring/run`—runs through the same `monitoring.service.js` pipeline:

```mermaid
sequenceDiagram
    autonumber
    participant Trigger as EventBridge / HTTP Trigger
    participant Mon as MonitoringService
    participant Lock as DynamoDB Cycle Lock
    participant DDB as DynamoDB / File Store
    participant Cache as Per-Cycle RailCore Cache
    participant RC as RailCore API
    participant Risk as ConnectionRiskService
    participant Notif as NotificationService
    participant SNS as Amazon SNS / Local Adapter

    Trigger->>Mon: runMonitoringCycle({ trigger, force })
    Mon->>Lock: Acquire lease (PutItem conditional, TTL)
    alt Lock already held
        Lock-->>Mon: acquired: false
        Mon-->>Trigger: { status: "SKIPPED", reason: "MONITORING_CYCLE_IN_PROGRESS" }
    else Lock acquired
        Lock-->>Mon: acquired: true
        Mon->>DDB: findAll({ monitoringStatus: "ACTIVE" })
        DDB-->>Mon: Active journeys
        loop For each active journey (within cycleTimeoutMs)
            Mon->>Cache: getTrainLive() / getStationLive()
            Note over Cache,RC: Deduplicates upstream calls<br/>shared across journeys in one cycle
            Cache->>RC: GET (X-RailCore-Key, AbortSignal.timeout)
            RC-->>Cache: Raw payload → normalized stop/feed metadata
            Cache-->>Mon: Normalized inbound & outbound data
            Mon->>Risk: evaluateConnectionRisk(inbound, outbound, minTransfer)
            Risk-->>Mon: { risk, availableMinutes, remainingBufferMinutes, confidence, reasons }
            alt Risk changed from previousRisk (direction != null)
                Mon->>DDB: TransactWrite transition event + EVENT_KEY uniqueness item
                opt Event recorded (not duplicate)
                    Mon->>Notif: notifyForTransitionEvent(event, journey)
                    Notif->>DDB: TransactWrite notification (deterministic UUIDv4) + DEDUPE item
                    loop Attempt up to 1 + NOTIFICATION_MAX_RETRIES
                        Notif->>SNS: Publish alert JSON + MessageAttributes
                        alt Success
                            SNS-->>Notif: { messageId, deliveredAt }
                            Notif->>DDB: Optimistic update → status: SENT
                        else Failure
                            Notif->>DDB: Optimistic update → PENDING / FAILED
                        end
                    end
                end
            end
            Mon->>DDB: Optimistic update journey (latestRisk, lastCheckedAt, version + 1)
        end
        Mon->>Lock: Release lease (DeleteItem where ownerId = cycleId)
        Mon-->>Trigger: Cycle summary (checked, transitions, failed, skipped)
    end
```

---

## Connection Risk Engine

`server/src/services/connectionRisk.service.js` evaluates transfer feasibility strictly on **normalized** RailCore payloads (raw upstream payloads containing keys like `station_code`, `delay_arrival_minutes`, `eta`, `sta`, etc. are explicitly rejected).

### Decision Flow

```mermaid
flowchart TD
    Start["Normalized Inbound & Outbound Legs"] --> Fresh{"Data stale, expired,<br/>or age > maxDataAgeMinutes (30m)?"}
    Fresh -- Yes --> Unk["UNKNOWN"]
    Fresh -- No --> Conflict{"Timing conflicts or<br/>transfer station mismatch?"}
    Conflict -- Yes --> Unk
    Conflict -- No --> Cancel{"Either train<br/>cancelled?"}
    Cancel -- Yes --> Missed["MISSED"]
    Cancel -- No --> Missing{"Missing delay, unknown timing,<br/>scheduled-only, or low confidence?"}
    Missing -- Yes --> Unk
    Missing -- No --> Avail{"availableMinutes < 0 OR<br/>(availableMinutes == 0 and required > 0)?"}
    Avail -- Yes --> Missed
    Avail -- No --> Buf{"remainingBufferMinutes <= 0?"}
    Buf -- Yes --> AtRisk["AT_RISK"]
    Buf -- No --> Live{"Both legs<br/>confirmed_live?"}
    Live -- No --> Unk
    Live -- Yes --> Safe["SAFE"]
```

### Classifications

| Dimension | Values |
| --- | --- |
| **Risk State** | `SAFE`, `AT_RISK`, `MISSED`, `UNKNOWN` |
| **Leg Timing Type** | `confirmed_live`, `estimated`, `predicted`, `scheduled`, `unknown` |
| **Confidence Level** | `high` (both `confirmed_live`), `medium` (unconfirmed/predicted/estimated), `low` (stale/conflicts/missing delay/scheduled/low confidence), `none` (unknown timing) |
| **Data Status** | `confirmed`, `unconfirmed`, `insufficient`, `conflicting`, `stale` |
| **Transition Direction** | `IMPROVEMENT` (→ `SAFE`, or `MISSED` → `AT_RISK`), `UNCERTAINTY` (→ `UNKNOWN`), `DETERIORATION` (other worsening changes) |

### Transition → Notification Mapping

| Condition | Notification Type | Title |
| --- | --- | --- |
| `newRisk === "MISSED"` | `CONNECTION_MISSED` | Connection missed |
| `direction === "IMPROVEMENT"` or `newRisk === "SAFE"` or `MISSED → AT_RISK` | `CONNECTION_RISK_IMPROVED` | Connection risk improved |
| `newRisk === "AT_RISK"` | `CONNECTION_AT_RISK` | Connection at risk |
| Fallback (e.g., transition to `UNKNOWN`) | `MONITORING_DATA_UNAVAILABLE` | Monitoring data unavailable |

---

## DynamoDB Single-Table Design

All production records live in one table (`fog-mode-data`) with one secondary index (`GSI1`):

| Entity | `PK` | `SK` | `GSI1PK` | `GSI1SK` | Purpose / Concurrency Guard |
| --- | --- | --- | --- | --- | --- |
| **Journey** | `JOURNEY#<id>` | `METADATA` | `DATE#<journeyDate>` | `COMPOSITE#<t1>#<t2>#<station>#<date>` | Optimistic locking via `version` on update; `GSI1` enforces active duplicate detection |
| **Monitoring Event** | `JOURNEY#<journeyId>` | `EVENT#<detectedAt>#<id>` | `MONITORING_EVENTS` | `<detectedAt>#<id>` | Written via `TransactWriteCommand` alongside uniqueness item |
| **Event Key Lock** | `EVENT_KEY#<eventKey>` | `UNIQUE` | — | — | Conditional `attribute_not_exists(PK)` prevents duplicate transitions |
| **Notification** | `NOTIFICATION#<id>` | `METADATA` | `JOURNEY#<journeyId>` | `NOTIFICATION#<eventTimestamp>#<id>` | Deterministic UUIDv4 derived from SHA-256 of `eventId`; optimistic locking via `version` |
| **Notification Dedupe Lock** | `NOTIFICATION_DEDUPE#<dedupeKey>` | `UNIQUE` | — | — | Conditional `attribute_not_exists(PK)` prevents duplicate alerts |
| **Monitoring Cycle Lock** | `MONITORING_LOCK#CYCLE` | `LOCK` | — | — | Distributed lease with `ownerId`, `expiresAtEpochMs`, and optional DynamoDB `ttl` |

---

## Repository Structure

```text
fog-mode/
├── .github/workflows/
│   ├── backend-deploy.yml          # CI/CD: test → Docker build/push ECR → ECS Express update
│   └── frontend-deploy.yml         # CI/CD: test → Vite build → S3 sync
├── client/                         # React 19 + Vite 6 frontend
│   ├── index.html
│   ├── vite.config.js              # Dev server (port 5173) + proxy to localhost:3000
│   ├── .env.example
│   ├── src/
│   │   ├── main.jsx                # Hash-based router (#/ LandingPage vs #/app App)
│   │   ├── App.jsx                 # Dashboard shell, state orchestration, actions
│   │   ├── api/client.js           # REST client for Fog Mode backend
│   │   ├── components/
│   │   │   ├── icons/RailIcons.jsx
│   │   │   ├── journeys/           # ConnectionTimeline, JourneyFormModal
│   │   │   ├── landing/            # LandingPage
│   │   │   ├── layout/             # Sidebar, Topbar
│   │   │   ├── ui/                 # RiskBadge, StateNotice, TimingBasisBadge
│   │   │   └── views/              # DashboardView, JourneysView, JourneyDetailView, NotificationsView
│   │   ├── styles/                 # tokens.css, global.css, dashboard.css, landing.css
│   │   └── utils/                  # routing.js and view helpers
│   └── tests/                      # apiClient, components, utils tests
├── infra/
│   ├── template.yaml               # AWS SAM template (EventBridge + Lambda + SNS + IAM)
│   └── samconfig.toml.example      # Example deployment config for ap-southeast-2
└── server/                         # Node.js 22 + Express 5 backend & Lambda code
    ├── Dockerfile                  # node:22-alpine, non-root user, /health HEALTHCHECK
    ├── .env.example
    ├── src/
    │   ├── server.js               # HTTP bootstrap, local scheduler hook, graceful shutdown
    │   ├── app.js                  # Dependency wiring, middleware, route registration
    │   ├── config/env.js           # Centralized, validated immutable config loader
    │   ├── lambda/
    │   │   ├── monitoring.js       # Lambda entry point (src/lambda/monitoring.handler)
    │   │   └── monitoring.handler.js
    │   ├── routes/                 # health, trains, stations, connections, journeys, monitoring, notifications
    │   ├── controllers/            # Express controllers
    │   ├── middleware/             # security, requestLogger, validate, errorHandler
    │   ├── services/
    │   │   ├── railcore.service.js
    │   │   ├── railcore.normalizer.js
    │   │   ├── connectionRisk.service.js
    │   │   ├── journey.service.js
    │   │   ├── monitoring.service.js
    │   │   ├── monitoring.scheduler.js
    │   │   ├── notification.service.js
    │   │   └── health.service.js
    │   ├── repositories/           # File & DynamoDB adapters + mappers + distributed lock
    │   ├── notifications/          # localNotification.adapter, snsNotification.adapter, snsClient
    │   └── utils/                  # asyncHandler, errors, logger (secret redaction)
    └── tests/                      # Unit & integration test suites + RailCore fixtures
```

---

## API Reference

All routes except `/health` are mounted under `/api/v1`. Request params, queries, and bodies are strictly validated (`allowUnknown: false`).

### Health & RailCore Proxy

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Service health check (also used by Docker `HEALTHCHECK`) |
| `GET` | `/api/v1/health` | Versioned health check |
| `GET` | `/api/v1/trains/:trainNumber/live` | Normalized live running status (`4–6` digit train number) |
| `GET` | `/api/v1/trains/:trainNumber/schedule` | Normalized train schedule |
| `GET` | `/api/v1/stations/:stationCode/live` | Normalized station live board (`1–8` alphanumeric chars, uppercased) |

### Connection Risk

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/v1/connections/risk` | Evaluate connection risk using normalized `{ inbound, outbound, minimumTransferMinutes?, maxDataAgeMinutes? }` **or** direct ISO timestamps `{ trainArrival, trainDeparture, minimumTransferMinutes? }` |

> Direct timestamp mode lacks live confirmation, delay, and freshness metadata, so positive buffers return `UNKNOWN` (negative/insufficient buffers return `MISSED`).

### Journeys

| Method | Path | Query / Body | Description |
| --- | --- | --- | --- |
| `POST` | `/api/v1/journeys` | `{ firstTrainNumber, connectingTrainNumber, interchangeStationCode, journeyDate, minimumTransferMinutes=10, monitoringStatus="ACTIVE" }` | Create a monitored journey |
| `GET` | `/api/v1/journeys` | `?monitoringStatus=ACTIVE\|PAUSED\|ARCHIVED&journeyDate=YYYY-MM-DD` | List journeys |
| `GET` | `/api/v1/journeys/:id` | `?includeRisk=true\|false` | Fetch a journey by UUID (optionally with fresh risk assessment) |
| `PATCH` | `/api/v1/journeys/:id` | Partial journey fields | Update journey or pause/resume/archive monitoring |
| `DELETE` | `/api/v1/journeys/:id` | — | Delete a journey |

### Monitoring

| Method | Path | Query / Body | Description |
| --- | --- | --- | --- |
| `POST` | `/api/v1/monitoring/run` | `{ force?: boolean }` (default `false`) | Manually trigger one monitoring cycle (`force: true` bypasses dedupe window) |
| `GET` | `/api/v1/monitoring/status` | — | Scheduler mode, running flag, and last cycle summary |
| `GET` | `/api/v1/monitoring/events` | `?journeyId=<uuid>&limit=1..500` | List recorded risk transition events |

### Notifications

| Method | Path | Query / Body | Description |
| --- | --- | --- | --- |
| `GET` | `/api/v1/notifications` | `?journeyId=<uuid>&status=PENDING\|SENT\|FAILED&type=<type>&limit=1..500` | List notifications |
| `GET` | `/api/v1/notifications/:id` | — | Fetch a single notification by UUID |
| `POST` | `/api/v1/notifications/:id/retry` | — | Retry delivery for a notification |

### Quick Examples

```bash
# Create a monitored journey
curl -X POST http://localhost:3000/api/v1/journeys \
  -H "Content-Type: application/json" \
  -d '{
    "firstTrainNumber": "12951",
    "connectingTrainNumber": "12301",
    "interchangeStationCode": "NDLS",
    "journeyDate": "2026-12-21",
    "minimumTransferMinutes": 15,
    "monitoringStatus": "ACTIVE"
  }'

# Trigger a monitoring cycle manually (bypassing dedupe window)
curl -X POST http://localhost:3000/api/v1/monitoring/run \
  -H "Content-Type: application/json" \
  -d '{ "force": true }'
```

---

## Frontend Architecture

The frontend uses lightweight **hash-based routing** (`client/src/utils/routing.js`) so it works cleanly on Amazon S3 static website hosting without server-side rewrite rules:

- `#/` (or `/`, section anchors) → **`LandingPage`** — Product overview and entry CTA
- `#/app` (and nested `#/app/...`) → **`App`** — Connection Intelligence dashboard with 4 views:
  - **Overview (`DashboardView`)** — Risk KPIs, monitoring health, recent notifications, quick actions
  - **My Journeys (`JourneysView`)** — Create, filter, edit, pause/resume, and delete monitored connections
  - **Journey Details (`JourneyDetailView`)** — Transfer buffer timeline, timing basis badges, reasoning, and monitoring audit log
  - **Notifications (`NotificationsView`)** — Risk transition alert history, delivery receipts, and manual retry controls

During development, Vite proxies `/api` and `/health` requests to `http://localhost:3000`.

---

## Configuration & Environment Variables

### Server (`server/src/config/env.js`)

| Variable | Default | Required When | Notes |
| --- | --- | --- | --- |
| `NODE_ENV` | `development` | — | `development`, `test`, or `production` |
| `PORT` | `3000` | — | Integer `1–65535` |
| `HOST` | `0.0.0.0` | — | Bind interface |
| `LOG_LEVEL` | `info` (`silent` in `test`) | — | `error`, `warn`, `info`, `debug`, `silent` |
| `CORS_ORIGIN` | `*` (`false` in `production`) | — | `*`, `false`, single origin, or comma-separated list |
| `JSON_BODY_LIMIT` | `100kb` | — | Format like `100kb` or `1mb` |
| `RAILCORE_BASE_URL` | `https://ir.railcore.tech/v1` | — | HTTP/HTTPS base URL |
| `RAILCORE_KEY` | — | `NODE_ENV !== "test"` | Sent as `X-RailCore-Key`; redacted from logs |
| `RAILCORE_TIMEOUT_MS` | `10000` | — | `100–60000` ms |
| `JOURNEY_STORAGE_DRIVER` | `file` | — | `file` or `dynamodb` |
| `JOURNEY_STORAGE_PATH` | `./data/journeys.json` | — | Used when driver is `file` |
| `AWS_REGION` | — | `dynamodb` or `sns` | e.g., `ap-southeast-2` |
| `DYNAMODB_TABLE_NAME` | — | `dynamodb` | Existing single table name (e.g., `fog-mode-data`) |
| `DYNAMODB_ENDPOINT` | — | — | Optional override (e.g., DynamoDB Local) |
| `MONITORING_ENABLED` | `false` | — | `true` / `false` (keep `false` in ECS production) |
| `MONITORING_SCHEDULER_MODE` | `local` (`external` in `production`) | — | `local` timer vs `external` (EventBridge + Lambda) |
| `MONITORING_INTERVAL_MS` | `60000` | — | `1000–86400000` ms (local timer mode) |
| `MONITORING_CYCLE_TIMEOUT_MS` | `30000` | — | `500–300000` ms |
| `MONITORING_DEDUPE_WINDOW_MS` | `0` | — | `0–3600000` ms |
| `MONITORING_LOCK_TTL_MS` | `max(cycleTimeout + 15000, 60000)` | — | `1000–3600000` ms (exceed Lambda timeout) |
| `MONITORING_EVENTS_PATH` | `./data/monitoring-events.json` | — | Used when driver is `file` |
| `NOTIFICATION_PROVIDER` | `local` | — | `local` or `sns` |
| `SNS_TOPIC_ARN` | — | `NOTIFICATION_PROVIDER=sns` | Valid Amazon SNS topic ARN |
| `NOTIFICATIONS_STORAGE_PATH` | `./data/notifications.json` | — | Used when driver is `file` |
| `LOCAL_NOTIFICATIONS_PATH` | `./data/delivered-notifications.json` | — | Delivery sink for `local` provider |
| `NOTIFICATION_MAX_RETRIES` | `2` | — | `0–5` retries after initial attempt |
| `NOTIFICATION_RETRY_DELAY_MS` | `50` | — | `0–10000` ms |

### Client (`client/.env.example`)

| Variable | Default | Notes |
| --- | --- | --- |
| `VITE_API_BASE_URL` | `""` | Leave empty in dev to use Vite's proxy to `http://localhost:3000`; set to the ECS API URL for production builds |

---

## Local Development

### Prerequisites

- Node.js **22+** and npm
- A RailCore API key (for live train/station lookups and monitoring cycles)

### 1. Start the backend

```bash
cd server
npm install
cp .env.example .env
# Set RAILCORE_KEY in .env (uses local JSON storage & local notification adapter by default)
npm run dev
```

The API listens on `http://localhost:3000` (health check: `http://localhost:3000/health`).

### 2. Start the frontend

```bash
cd client
npm install
cp .env.example .env
npm run dev
```

Open:
- Landing page: `http://localhost:5173/#/`
- Dashboard: `http://localhost:5173/#/app`

### 3. Build frontend for production

```bash
cd client
VITE_API_BASE_URL=https://<your-api-endpoint> npm run build
```

---

## Testing

Both packages use Node.js's built-in test runner (`node --test`):

```bash
# Backend unit & integration tests
cd server
npm test

# Frontend tests (install server deps first if running in a clean environment)
cd client
npm test
```

**Backend suites (`server/tests/`):** `app`, `connectionRisk`, `dynamodb`, `env`, `journeys`, `logger`, `monitoring`, `monitoringLambda`, `notifications`, `railcore.fixtures`, `railcore.normalizer`, `railcore.service`.

**Frontend suites (`client/tests/`):** `apiClient`, `components`, `utils`.

---

## AWS Infrastructure & Deployment

### Serverless Monitoring Stack (AWS SAM)

`infra/template.yaml` provisions the event-driven monitoring stack in `ap-southeast-2` **without creating or modifying the live DynamoDB table or Secrets Manager secret**:

- **AWS Lambda** (`MonitoringFunction`): `nodejs22.x`, `arm64`, 256 MB, 60 s timeout, `MaximumRetryAttempts: 0`, JSON CloudWatch Logs (30-day retention).
- **Amazon EventBridge Rule** (`MonitoringScheduleRule`): default `rate(5 minutes)`, `ScheduleState` defaults to `DISABLED` for safe rollout until the ECS service shares the DynamoDB lock.
- **Amazon SNS Topic** (`MonitoringAlertsTopic`): created if `SnsTopicArn` is empty and `NotificationProvider=sns`; optionally attaches least-privilege `sns:Publish` to an existing ECS task role via `EcsTaskRoleName`.
- **Least-privilege IAM** (`MonitoringFunctionRole`):
  - `logs:CreateLogStream`, `logs:PutLogEvents` scoped to the function log group
  - `dynamodb:GetItem`, `dynamodb:Scan`, `dynamodb:PutItem` scoped to `fog-mode-data`
  - `dynamodb:DeleteItem` restricted via `dynamodb:LeadingKeys: ["MONITORING_LOCK#CYCLE"]` so Lambda can only delete the cycle lock

```bash
cd infra
cp samconfig.toml.example samconfig.toml
sam build
sam deploy
```

### Backend Container (`server/Dockerfile`)

- Multi-layer `node:22-alpine` image running as non-root `node` user
- Defaults to `NODE_ENV=production`, `MONITORING_ENABLED=false`, `MONITORING_SCHEDULER_MODE=external`
- Built-in `HEALTHCHECK` against `http://127.0.0.1:3000/health`

---

## CI/CD Pipelines

GitHub Actions deploys automatically on pushes to `main` using **AWS OIDC** (`vars.AWS_ROLE_ARN`):

```mermaid
flowchart LR
    subgraph Backend["backend-deploy.yml (server/**)"]
        B1["npm ci & npm test<br/>(Node 22)"] --> B2["Docker build (linux/amd64)<br/>& push to Amazon ECR"]
        B2 --> B3["Describe current ECS<br/>primaryContainer & verify<br/>SNS/env/secret config"]
        B3 --> B4["Update ECS Express<br/>Gateway Service<br/>(fog-mode-api)"]
    end

    subgraph Frontend["frontend-deploy.yml (client/**, server/**)"]
        F1["npm ci (client + server)<br/>& npm test (Node 22)"] --> F2["Vite build<br/>(VITE_API_BASE_URL)"]
        F2 --> F3["aws s3 sync client/dist/<br/>s3://fog-mode-frontend/ --delete"]
    end
```

`backend-deploy.yml` intentionally inspects the live ECS `primaryContainer` configuration before updating the image tag, failing fast if required environment variables (`SNS_TOPIC_ARN`, `NOTIFICATION_PROVIDER=sns`, `MONITORING_ENABLED=false`, `MONITORING_SCHEDULER_MODE=external`), `awsLogsConfiguration`, or the `RAILCORE_KEY` secret mapping are missing.

---

## Security & Reliability

- **Secret protection** — `RAILCORE_KEY` is sourced from AWS Secrets Manager in production, validated centrally on boot, and scrubbed from structured JSON logs.
- **Strict request validation** — Express middleware validates all params, queries, and bodies, rejects unknown fields, disables `x-powered-by`, enforces `helmet` headers, configurable CORS, and JSON body size limits (`100kb` default).
- **Concurrency safety** — Distributed DynamoDB lease lock prevents overlapping cycles; optimistic locking (`version`) prevents lost updates on journeys and notifications; atomic `TransactWriteCommand` items enforce uniqueness on event keys and notification dedupe keys.
- **Timeouts & bounded retries** — Upstream RailCore calls use `AbortSignal.timeout`; monitoring cycles honor `MONITORING_CYCLE_TIMEOUT_MS`; Lambda & EventBridge disable async event retries (`MaximumRetryAttempts: 0`) to avoid stale replay storms; SNS delivery performs bounded retries (`NOTIFICATION_MAX_RETRIES`).
- **Graceful shutdown** — `server.js` handles `SIGINT`, `SIGTERM`, `unhandledRejection`, and `uncaughtException`, stops the local scheduler if running, and closes active HTTP connections with a 10 s forced-exit safeguard.
