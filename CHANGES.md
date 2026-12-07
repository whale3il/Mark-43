# CHANGES - frontend (cumulative; round 2 coordinated with the backend)

Round 2 additions (see `readme.md` and the backend `CHANGES.md`):
- `src/services/apiClient.ts`, `staff-portal/src/services/staffApiClient.ts` - send `X-WhalesVault-Portal` so shared routes know which session is acting.
- `src/services/ablyService.ts` - realtime client generalised (custom channel/token query, extra events), `createInboxRealtime` for the private inbox; conversation channel now carries `conversation:closed/assigned`.
- `src/services/callService.ts` (new), `customerCallService.ts` (new), `staff-portal/src/services/staffCallService.ts` (new), `src/components/support/CallOverlay.tsx` (new) - WebRTC audio/video: incoming/outgoing, accept/reject, mute, camera, hang-up, Ably signaling, backend-supplied STUN/TURN.
- `src/App.tsx`, `staff-portal/src/StaffApp.tsx` - inbox push (assignment/closure/messages/calls without refresh), overlay mounted globally, server-side unread, polling slowed to a safety net.
- `src/components/SupportView.tsx`, `staff-portal/src/pages/StaffConversationsPage.tsx` - call buttons are real (placeholder/"signaling readiness" modals removed), closure push.
- `src/services/supportNormalizers.ts` - `unreadCount` from backend; `ASSIGNED` treated as active.
- `staff-portal/src/services/staffPortalService.ts` - removed obsolete `initiateCallSession` stub.
- `src/components/support/AiChatWorkspace.tsx` - fixed pre-existing union-type compile errors (no behaviour change).
- Added `readme.md`.

---
# CHANGES - customer/staff communication integration (frontend only)

No backend, Prisma, Admin Portal or banking files were touched. Not verified end-to-end against the real backend or Ably (see "Verification").

## Added
- `src/services/supportNormalizers.ts` - pure Prisma -> frontend normalizers shared by both portals (messages, attachments/voice notes, receipts -> status, conversations; WAITING->pending, ACTIVE->active, CLOSED->resolved), idempotent `mergeMessages` (dedupe + ordering, never downgrades status), `applyReceipts`.

## Modified
- `src/types/support.ts` - optional fields only (attachment/voice ids, senderId, createdAt, pending, assignedStaffId, closedAt, historyLoaded, messageCount).
- `src/services/apiClient.ts` - base URL from `VITE_API_URL`/`VITE_API_BASE_URL`, default `http://localhost:5000/api`; `buildApiUrl`; HTTP `status` on errors.
- `src/services/supportService.ts` - real create/list/history/send (`{content}`)/attachments (multipart `file`)/attachment URL/typing/receipts/close. Removed fake-success fallbacks for conversation update, transfer and staff availability (no backend routes). Ticket/dashboard fallbacks unchanged.
- `src/services/ablyService.ts` - rewritten: per-conversation token-auth clients (`/ably/token?conversationId=`), channel `support:conv-{id}`, events `message:new`/`typing`/`message:receipt`, presence, reconnect resync, no browser key, no direct publish, no local loopback. Still exports `ablyService` and `AblyPresenceMember`.
- `src/components/SupportView.tsx` - history load, dedupe, typing (REST), delivered/read receipts, real file upload, real MediaRecorder voice notes, signed-URL open/play, "End session" button, waiting banner, closed-state composer, closed chats not counted active, pending->saved message flow, in-flight guard against duplicate inquiries, opening message via `POST .../messages`.
- `src/components/support/CustomerWelcomeModal.tsx` - copy only: manual specialist is a preference; backend decides assignment.
- `src/App.tsx` - inbox refresh now merges (keeps history), polls every 15 s; staff directory refreshed every 30 s.
- `staff-portal/src/services/staffPortalService.ts` - Prisma normalization, no mock conversations, `GET/POST` messages with `{content}`, whisper blocked (backend would deliver it to the customer), attachments/receipts/typing/close/attachment URL, `GET/PATCH` availability normalized (`activeChats` -> `activeChatsCount`). Shared `/support` calls never trigger sign-out on 401.
- `staff-portal/src/services/staffAblyService.ts` - rewritten: one token-scoped connection per open assigned conversation; invented `staff:{id}` channel removed; typing via REST.
- `staff-portal/src/services/staffAuthService.ts` - reads `availability/activeChats/maxChats/department` from `staff.profile` (the real sign-in shape).
- `staff-portal/src/context/StaffAuthContext.tsx` - syncs availability/capacity from `GET /api/staff/availability` after sign-in.
- `staff-portal/src/StaffApp.tsx` - merge-based conversation refresh + 10 s polling (no global assignment channel exists); removed a data-reload side effect that ran inside a `setTickets` updater; functional patch handler.
- `staff-portal/src/pages/StaffConversationsPage.tsx` - history fetch, live connection for every open assigned chat (independent handling), functional patches (no stale closures), receipts, typing, attachments, voice notes, close session, polling fallback when push is unavailable, whisper refused. "Resolved" status = close; other status changes are refused (not backed).
- `staff-portal/src/config/staffConfig.ts` - restored the `cannedResponses` key that `staffPortalService` already referenced (pre-existing compile error).

## Deleted
- `src/services/ablyService.ts.new` - obsolete copy containing simulated staff replies.
- `src/services/suppportservce.ts` - unreferenced duplicate using the old `{text}` contract.

## Verification (what was and was not run)
- Sandbox has no network/`node_modules`: the real `tsc && vite build` could NOT be run. A stubbed type-check (React typed, other packages `any`) was diffed against the original: no new errors from these changes.
- Normalizer tests (backend-shaped fixtures) and request-contract tests (mocked fetch: URLs, bodies, multipart `file`, credentials, 409 handling, no fake success) passed.
- Not tested: live Ably, real backend, browser UI, MediaRecorder. Hook order: `CustomerWelcomeModal` and `StaffPortalShell` call all hooks before early returns - no violation found.

## Remaining backend gaps
1. Staff cookie is `Path=/api/staff`, so it is not sent to `/api/ably/token` or `/api/support/*`: staff realtime, typing, receipts, attachments and close will likely fail until the cookie path is `/api` (or those routes accept staff cookies). Staff messaging works via `/api/staff/*` + polling.
2. No `/api/staff/me`: staff session cannot be restored on refresh (re-sign-in required; history persists).
3. Close publishes no Ably event and closed conversations still accept messages; the other side learns by polling.
4. No assignment channel: late assignment is seen via polling. Create endpoint ignores the chosen specialist.
5. No endpoints for message edit/delete/reactions, internal notes, or non-close status changes; no voice duration or unread counts (voice duration is encoded in the file name; unread is client-side).
