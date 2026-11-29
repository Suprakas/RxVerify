# RxVerify

Prescription upload and pharmacist verification, built with the MERN stack.

Customers upload a photo or PDF of a prescription. A pharmacist **claims** it (which locks it so nobody else reviews it at the same time), checks it against an AI reading of the file, and approves it, rejects it, or asks for more information. The customer can then correct their order and send it back. Every step is recorded in an audit trail and pushed to everyone involved in real time.

**Live demo:** https://rxverify-prod.netlify.app

| Role | Email | Password |
| --- | --- | --- |
| Pharmacist | `priya@rxverify.dev` | `Demo@2026` |
| Pharmacist | `rahul@rxverify.dev` | `Demo@2026` |
| Admin | `admin@rxverify.dev` | `Demo@2026` |
| Customer | register your own account | |

> This is a demo project: please upload **sample prescriptions only**, never real medical documents. The API runs on Render's free plan and sleeps when idle, so the first request can take about 50 seconds.

![Pharmacist review screen](docs/screenshots/pharmacist-review.png)

### Try the full flow in 2 minutes

1. Register as a customer and upload a sample prescription, entering one medicine with a wrong dosage.
2. In a private window, sign in as Priya and **Claim** it. The customer's status changes live.
3. The AI cross-check flags the wrong dosage. Choose **Needs info** and explain what to fix.
4. As the customer, correct the pre-filled order and send it back.
5. Sign in as Rahul, claim it, check the audit trail of what changed, and **Approve**.

## Features

**Customer**
- Register and sign in (JWT access token + httpOnly refresh cookie)
- Upload a prescription (JPG, PNG, WEBP or PDF) with patient, doctor, issue date and a list of medicines
- Track status live and see the full history
- When the pharmacist asks for more information, correct the pre-filled order (patient, doctor, date, medicines), attach a new file if needed, and send it back

**Pharmacist**
- Review queue (oldest first) with Open / My reviews / Decided views
- Claim a prescription to lock it; the lock expires automatically if the pharmacist walks away
- Approve, reject or request more info, with a required reason the customer can read
- AI cross-check: medicines read from the uploaded file are compared with what the customer entered, row by row: **Matches**, **Dosage differs**, **Quantity differs**, **Not found on file**, **Not entered by customer**
- Audit trail that shows exactly what a customer changed on resubmit (for example `Montelukast: 5 mg × 10 → 10 mg × 10`)

**Admin**
- Dashboard with counts by status, approval rate and average time to decision
- Create pharmacist accounts, deactivate or reactivate users (deactivation signs them out everywhere)

## Tech stack

| Layer | Choice |
| --- | --- |
| Frontend | React 19, Vite, React Router v8 (data mode, route middleware), Redux Toolkit + RTK Query, React Hook Form + Zod, Chart.js, Socket.io client |
| Styling | Plain CSS with design tokens; one stylesheet per component |
| Backend | Node.js 22, Express 5, Mongoose 9, Zod, Multer, Socket.io, JWT, bcrypt, Helmet, express-rate-limit |
| Database | MongoDB (Atlas in production) |
| File storage | Local disk in development, Cloudinary private assets in production |
| AI (optional) | Google Gemini (free tier) or OpenAI, with JSON-schema structured output |
| Testing | Jest, Supertest, mongodb-memory-server, React Testing Library |
| CI/CD | GitHub Actions; Netlify (web) + Render (API) |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React app<br/>RTK Query cache]
  end
  subgraph API[Express API]
    MW[Auth + role middleware<br/>Zod validation]
    SVC[Prescription service<br/>status machine + claim lock]
    SOCK[Socket.io]
    SWEEP[Lock sweeper]
  end
  DB[(MongoDB)]
  FILES[(File storage<br/>local / Cloudinary private)]
  AI[Gemini / OpenAI<br/>optional]

  UI -- REST + Bearer token --> MW --> SVC
  SVC --> DB
  SVC --> FILES
  SVC -. background .-> AI
  SVC -- "prescription:updated" --> SOCK -- push --> UI
  SWEEP --> DB
```

In production the site is served by Netlify, which proxies `/api` to the Render API so the browser sees a single origin. Socket.io connects to Render directly.

The server only pushes "prescription X changed" over the socket. The client marks the matching RTK Query cache entries as stale and refetches through the REST API, so all permission checks stay in one place.

### Status flow

```mermaid
stateDiagram-v2
  [*] --> SUBMITTED
  SUBMITTED --> IN_REVIEW: pharmacist claims (lock)
  IN_REVIEW --> SUBMITTED: released / lock expired
  IN_REVIEW --> APPROVED
  IN_REVIEW --> REJECTED
  IN_REVIEW --> NEEDS_INFO
  NEEDS_INFO --> SUBMITTED: customer corrects and resubmits
  APPROVED --> [*]
  REJECTED --> [*]
```

## Key design decisions

- **One pharmacist per prescription.** Claiming is a single atomic `findOneAndUpdate` whose filter only matches a free prescription (or one whose lock expired). If two pharmacists click at the same moment, MongoDB applies the updates one at a time; the second no longer matches and gets `409 Conflict`. There is no "check, then write" gap. A test fires ten claims at once and expects exactly one winner.
- **Decisions use the same pattern.** Only the pharmacist holding a live lock can change the status; the rule lives in the update filter.
- **A server-side status machine** (`server/src/services/statusMachine.js`) lists every legal transition. Anything else returns 409, whatever the UI sends.
- **Expired locks.** Claim treats an expired lock as free (correctness). A background sweeper also puts expired reviews back to `SUBMITTED` (display + audit trail).
- **Private files.** Uploads are checked by size, declared type *and* their first bytes (magic numbers), stored outside any public folder (or as Cloudinary private assets), and streamed only through an authorized route with `Cache-Control: private, no-store`. Customers get a 404 (not 403) for other people's prescriptions, so ids can't be probed.
- **Auth.** Short-lived access token kept in memory (never localStorage); refresh token in an httpOnly, SameSite=Strict cookie, rotated on every refresh. Logout and deactivation bump a `tokenVersion`, which revokes all refresh tokens. RTK Query retries once after a silent refresh, and concurrent 401s share one refresh call.
- **Route middleware.** React Router v8 middleware restores the session and enforces roles before a page renders, so a protected page never flashes. Each page is a lazy-loaded chunk.
- **Customers correct, not just re-upload.** After "needs info", `PUT /:id/resubmit` accepts any mix of corrected details, a new file and a message. Only the fields that were sent change, the update is validated like a new prescription, a resubmit that changes nothing is refused, and the audit entry lists every change. The AI only re-reads the prescription when a new file arrives.
- **The AI never blocks the review.** Gemini's free tier is often busy, so each request has a 30-second timeout, busy answers (500/503) are retried with short waits and then sent to a lighter fallback model, and a rate limit (429) is reported as "limit reached, try later" instead of retried. Jobs still pending when the server restarts are picked up again on startup.
- **AI is advisory only.** Extraction runs in the background after upload (Gemini or OpenAI, chosen by `AI_PROVIDER`), returns a strict JSON schema, and only writes the `aiExtraction` field. If the provider's free limit is reached, only the suggestion fails; the review works normally and can be re-run later. It never changes a status. Pharmacists see a side-by-side comparison; customers never see it. It is off unless `AI_EXTRACTION_ENABLED=true`.

## Screenshots

| | |
| --- | --- |
| ![Customer list](docs/screenshots/customer-list.png) | ![Upload form](docs/screenshots/customer-upload.png) |
| ![Pharmacist queue](docs/screenshots/pharmacist-queue.png) | ![Admin dashboard](docs/screenshots/admin-dashboard.png) |
| ![AI cross-check](docs/screenshots/ai-cross-check.png) | ![Customer correcting the order](docs/screenshots/customer-needs-info.png) |

## Getting started

### Prerequisites
- Node.js 22.22 or newer (`.nvmrc` included)
- MongoDB running locally, or a free MongoDB Atlas cluster

### 1. API

```bash
cd server
cp .env.example .env        # set MONGO_URI if you use Atlas
npm install
npm run seed                # demo accounts, password: Password123
npm run dev                 # http://localhost:5000
```

Demo accounts: `admin@rxverify.dev`, `priya@rxverify.dev`, `rahul@rxverify.dev` (pharmacists), `carol@rxverify.dev` (customer).

### 2. Web app

```bash
cd client
npm install
npm run dev                 # http://localhost:5173 (proxies /api and /socket.io to :5000)
```

Tip: open two browsers (or one private window), sign in as Priya and Rahul, and both click **Claim** on the same prescription. Only one gets it.

## Environment variables (server)

| Variable | Default | Purpose |
| --- | --- | --- |
| `MONGO_URI` | `mongodb://127.0.0.1:27017/rxverify` | Database connection |
| `TRUST_PROXY` | `1` | Proxies in front of the API; use `2` on Render behind the Netlify proxy |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Allowed origins for CORS and Socket.io (comma-separated) |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | dev values | Required in production |
| `ACCESS_TOKEN_TTL` / `REFRESH_TOKEN_DAYS` | `15m` / `7` | Token lifetimes |
| `COOKIE_SECURE` | `true` in production | Send the refresh cookie over HTTPS only |
| `LOCK_MINUTES` | `10` | How long a claim lasts |
| `LOCK_SWEEP_SECONDS` | `60` | How often expired locks are released |
| `MAX_UPLOAD_MB` | `5` | Upload size limit |
| `STORAGE_DRIVER` | `local` | `local` or `cloudinary` |
| `CLOUDINARY_*` | | Needed when `STORAGE_DRIVER=cloudinary` |
| `AI_EXTRACTION_ENABLED` | `false` | Turn the AI cross-check on |
| `AI_PROVIDER` | `openai` | `gemini` (free tier, key from aistudio.google.com/apikey) or `openai` |
| `AI_API_KEY`, `AI_MODEL` | | Key for the chosen provider; model defaults to `gemini-flash-latest` / `gpt-5-mini`. A stable version such as `gemini-3.5-flash` is less often busy |
| `AI_FALLBACK_MODEL` | `gemini-flash-lite-latest` | Gemini model tried once when the main one stays busy; `none` turns it off |
| `AI_TIMEOUT_MS` | `30000` | Each AI request is cut off after this long |

Client: `VITE_API_URL` (empty = same origin) and `VITE_SOCKET_URL` (your API URL in production).

## Testing

```bash
cd server && npm test        # unit + integration (in-memory MongoDB, downloaded on first run)
cd client && npm test        # React Testing Library
```

Server tests cover auth and token revocation, role checks, upload validation, every status transition, concurrent claims (2 and 10 at once), lock expiry and takeover, the sweeper, resubmit rules and change tracking, audit visibility, admin actions, and AI extraction with fake OpenAI and Gemini clients (busy retries, fallback model and rate limits). Client tests cover route guards, forms, the upload component, the queue, the decision flow, the resubmit form and the medicine comparison against a mocked API.

## Deployment

1. **MongoDB Atlas:** create a free cluster, allow access from anywhere (Render has no fixed IP), and use a separate database for production (for example `/rxverify-prod` in the connection string).
2. **Cloudinary:** one folder (`CLOUDINARY_FOLDER`) and a separately named, revocable API key per project.
3. **Render (API):** new Web Service from the `server` folder. Build `npm ci`, start `npm start`, health check `/api/health`. Set `NODE_ENV=production`, `NODE_VERSION=22.22.0`, `TRUST_PROXY=2`, `COOKIE_SECURE=true`, `MONGO_URI`, both JWT secrets, `CLIENT_ORIGIN=https://<your-site>.netlify.app`, `STORAGE_DRIVER=cloudinary` with the Cloudinary keys (Render's disk is temporary), and the AI settings. Create the demo accounts once from your machine: set `MONGO_URI` (production database) and `SEED_PASSWORD` in the shell, then run `npm run seed`.
4. **Netlify (web):** base directory `client`, build `npm run build`, publish `client/dist`. Set `VITE_SOCKET_URL=https://<your-api>.onrender.com`. Edit `client/public/_redirects` so `/api/*` points at your Render URL. This proxy keeps the API on the same origin as the site, so the SameSite=Strict refresh cookie works. `VITE_*` values are built into the bundle, so redeploy after changing them.

## API reference

| Method | Route | Role |
| --- | --- | --- |
| POST | `/api/auth/register`, `/login`, `/refresh`, `/logout` | public |
| GET | `/api/auth/me` | any signed-in |
| GET | `/api/config` | public |
| POST | `/api/prescriptions` (multipart) | customer |
| GET | `/api/prescriptions/mine` | customer |
| PUT | `/api/prescriptions/:id/resubmit` (multipart; corrected details and/or a new file) | customer, only in `NEEDS_INFO` |
| GET | `/api/prescriptions/queue?view=open\|mine\|decided\|all` | pharmacist, admin |
| POST | `/api/prescriptions/:id/claim`, `/release`, `/extract` | pharmacist |
| PATCH | `/api/prescriptions/:id/status` | pharmacist holding the lock |
| GET | `/api/prescriptions/:id`, `/:id/file`, `/:id/audit` | owner, pharmacist, admin |
| GET | `/api/admin/stats`, `/api/admin/users` | admin |
| POST | `/api/admin/pharmacists` | admin |
| PATCH | `/api/admin/users/:id` | admin |

## Project structure

```
rxverify/
├── client/                    React app
│   └── src/
│       ├── app/               store, RTK Query base API (silent refresh), toasts
│       ├── routes/            route objects + middleware guards
│       ├── features/          auth, prescriptions, queue (review), admin
│       ├── components/        FileUpload, FilePreview, Timeline, StatusBadge, ...
│       ├── hooks/             useRealtime (Socket.io), useAuthorizedFile
│       └── styles/            tokens.css, global.css
├── server/                    Express API
│   ├── src/
│   │   ├── services/          prescriptionService, statusMachine, storage/, ai/
│   │   ├── middleware/        auth, validate, upload, errorHandler
│   │   ├── models/            User, Prescription, AuditLog
│   │   ├── routes/ controllers/ validation/ socket/
│   │   └── server.js          HTTP + Socket.io + lock sweeper
│   ├── scripts/seed.js
│   └── tests/                 unit/ and integration/
└── .github/workflows/ci.yml
```

## License

MIT
