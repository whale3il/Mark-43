# WhalesVault - Customer/Staff Communication: Operation & Interface Guide

Two projects: **frontend** (`nexus`, Vite/React: customer app `index.html`, staff portal `staff.html`, admin `admin.html`) and **backend** (`temp_backup`, Express + Prisma + PostgreSQL + Supabase + Ably).
Nothing in this delivery was run against a live database/Ably/browser (see "Verification status").

## 1. Run it
**Backend** (`temp_backup/`): copy `.env.example` to `.env` and fill it in, then `npm install`, `npx prisma generate`, start the server (`npm run dev` / your usual script). No schema change or migration is required by this delivery; do **not** run `prisma migrate reset`.
Required env: `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `ABLY_API_KEY`, the three `*_SESSION_ENCRYPTION_KEY`s, `FRONTEND_URL` and/or `FRONTEND_URLS` (comma-separated browser origins allowed with credentials; localhost:3000/5173 are always allowed).
On startup the server: ensures the **private** storage bucket (`SUPABASE_STORAGE_BUCKET`, default `support-attachments`) exists, corrects staff workload counters, and starts a 15 s queue sweeper.

**Frontend** (`nexus/`): `npm install`, `npm run dev`. API base URL: `VITE_API_URL` (origin or `.../api`), default `http://localhost:5000/api`. Customer and staff portals read the same variable.

**Calls**: STUN works with no setup (`STUN_URLS`, default Google STUN). For users behind strict NATs set `TURN_URLS` plus either `TURN_SECRET` (coturn `use-auth-secret`, short-lived per-user credentials) or `TURN_USERNAME`+`TURN_CREDENTIAL`. Credentials are returned only to the two call participants. Cameras/microphones need HTTPS or `localhost`.

## 2. How it works (operate)
**Staff:** sign in at the staff portal → set availability (Online/Busy/Away/Offline) → conversations assigned to you appear instantly (no refresh) → reply, send files / record voice notes, call (audio/video), close. Only **Online** staff with free capacity (`activeChats < maxChats`) receive customers; the least busy is chosen. Signing out sets you Offline (open chats stay yours). Page refresh keeps you signed in (`GET /api/staff/me`) and restores history.
**Customer:** sign in → Support → New Inquiry. If staff is free you are assigned immediately; otherwise the inquiry shows "Waiting for an available specialist" and is assigned automatically (oldest first) when capacity frees up. Your open waiting inquiry is reused instead of duplicated. "End session" closes it; history stays readable; a closed conversation accepts no messages, files or calls.
**Calls:** use the phone/video buttons in an assigned conversation. The other side gets an incoming-call dialog wherever they are in the app (answer / decline); in call: mute, camera on/off (video), hang up. Unanswered calls end after 45 s ("No answer").

## 3. Interfaces
Auth: HTTP-only cookies (separate customer and staff session cookies, both `Path=/api`). Shared routes need to know which session a request is for when both cookies exist in one browser: frontends send `X-WhalesVault-Portal: customer|staff` (CORS allows it).
| Purpose | Endpoint |
|---|---|
| Staff session restore | `GET /api/staff/me` |
| Availability | `GET/PATCH /api/staff/availability` → `{availability, activeChats, maxChats}` |
| Customer: directory/list/create/history/send | `GET /api/support/staff`, `GET/POST /api/support/conversations`, `GET/POST /api/support/conversations/:id/messages` |
| Staff: list/history/send | `GET /api/staff/conversations`, `GET/POST /api/staff/conversations/:id/messages` |
| Shared (both sessions) | `POST …/:id/typing {isTyping}`, `POST …/:id/receipts/(delivered\|read) {messageIds}`, `POST …/:id/attachments` (multipart `file`), `GET /api/support/attachments/:id/url` (60 s signed URL), `PATCH …/:id/close` |
| Calls | `POST /api/support/conversations/:id/calls {type: AUDIO\|VIDEO}`, `POST /api/support/calls/:callId/(accept\|reject\|end)`, `POST …/signal {type,payload}`, `GET …/:id/calls` |
| Ably token | `GET /api/ably/token?conversationId=<id>` (channel `support:conv-{id}`: subscribe+presence) and `?scope=inbox` (channel `inbox:user-{userId}`: subscribe only) |

Ably events - conversation channel: `message:new`, `typing`, `message:receipt`, `conversation:assigned`, `conversation:closed`, `call:*`. Inbox: `conversation:assigned|updated|closed|message`, `call:incoming|accepted|rejected|ended|signal`. Browsers never publish to Ably; everything is persisted by Express first. `conversation:list` responses include server-side `unreadCount` (messages from others with no read receipt by you).

## 4. Errors found and fixed (details in CHANGES.md)
1. Customer-only guard on the whole `/api/support` router blocked staff from every shared route (typing, receipts, attachments, close, calls).
2. Staff cookie `Path=/api/staff` was never sent to `/api/ably/token` or `/api/support/*`; both cookies now `/api` (legacy path cleared).
3. Staff access tokens never refreshed (staff lost API access after ~1 h) - now rotated safely.
4. No `/api/staff/me`: staff refresh logged them out - added.
5. Logout origin check accepted a single origin - now `FRONTEND_URL(S)`.
6. Create-conversation returned a made-up `ASSIGNED` status; frontend treated it as pending. Now the real `ACTIVE/WAITING`.
7. Assignment race: two concurrent requests could pick the same snapshot - serialized with a transaction advisory lock + conditional slot reservation.
8. Queue drained only when staff turned Online - now also on close, on a 15 s sweep, and counters self-heal.
9. Closed conversations still accepted messages, files and calls - rejected (409) and calls ended on close; close pushes events.
10. No push for assignment/closure/new messages - private inbox channel.
11. Staff history included soft-deleted messages; no unread counts; multer errors returned HTML 500; voice MIME with codec parameters rejected; bucket name hard-coded and never ensured private.
12. Frontend: no Ably token URL/`conversationId`, browser publish without capability, in-memory loopback duplicates, invented staff channel, whisper notes delivered to customers, `sender` object mis-parsed, availability read from the wrong field, side effect inside a state updater, missing `cannedResponses` config key and a union-type access in the AI concierge (both compile errors).

## 5. Verification status
Run: frontend stubbed TypeScript check (no new errors vs. original; 11 previous errors fixed); backend loose type-check; tests with fake Prisma for concurrent assignment/capacity/queue order (10 simultaneous requests, no oversell, busy/away/offline never assigned); ICE/TURN HMAC and origin tests; normalizer and request-contract tests.
**Not verified (not possible in the build environment: no network, no PostgreSQL/Express/Ably/browser):** real `npm run build`/`tsc`, the actual SQL (`FOR UPDATE`, advisory lock, workload reconcile), live Ably, Supabase storage, MediaRecorder, and WebRTC between two browsers (including TURN). Test these first, in this order: sign in both portals → assignment/queue → messages & receipts → attachment/voice note → close → call (two machines, one on a mobile network).
Known limits: message edit/delete/reactions, internal notes (whispers are refused rather than leaked) and non-close status changes have no backend; the DB migration history does not contain the support/staff tables (schema is evidently applied via `db push` / `schema_diff.sql`) - left untouched; call-ring timeout timers live in the server process (a stale-call sweep covers restarts); group calls are not supported.
