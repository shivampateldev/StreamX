# StreamX API

The HTTP API uses a Cognito JWT authorizer for writes and broadcaster-specific operations. Send the Cognito access token as `Authorization: Bearer <token>`. Broadcast details, poll reads, chat history and stream health are public so a viewer link can be opened without signing in.

"Owner" means the broadcast's host. "Admin" means a member of the Cognito `admins` group.

## HTTP endpoints

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/broadcasts` | Signed in | List the current user's broadcasts |
| `POST` | `/broadcasts` | Signed in | Create an IVS channel and broadcast record (at most `MAX_OPEN_BROADCASTS` not-ended broadcasts per user, default 5) |
| `GET` | `/broadcasts/{broadcastId}` | Public | Read viewer-safe broadcast details |
| `DELETE` | `/broadcasts/{broadcastId}` | Owner | Delete an ended or not-yet-live broadcast, its IVS channel, polls, votes, chat, transcript and uploaded thumbnail |
| `GET` | `/broadcasts/{broadcastId}/health` | Public | IVS stream state, viewer count, ingest health, resolution, frame rate, bitrate, audio, interruption counts |
| `POST` | `/broadcasts/{broadcastId}/start` | Owner | Mark a successfully published IVS stream live |
| `POST` | `/broadcasts/{broadcastId}/stop` | Owner | Stop IVS ingest and end the broadcast (also from `INTERRUPTED`) |
| `POST` | `/ivs/stream-key` | Owner | Retrieve the channel's stream key and ingest endpoint for the publisher |
| `POST` | `/media/upload-url` | Signed in | Create a five-minute presigned S3 PUT URL (`contentType` and `size` required; images up to 5 MB, video up to 100 MB) |
| `GET` | `/broadcasts/{broadcastId}/polls` | Public | List a broadcast's polls |
| `POST` | `/polls` | Owner | Create a poll with 2–6 unique options |
| `POST` | `/polls/{pollId}/vote` | Signed in | Cast one atomic vote per account |
| `POST` | `/polls/{pollId}/close` | Owner | Close an active poll |
| `GET` | `/broadcasts/{broadcastId}/chat` | Public | The latest 50 chat messages, oldest first |
| `POST` | `/broadcasts/{broadcastId}/chat/delete` | Owner or admin | Remove a chat message (`{ "messageId": "..." }`) |
| `GET` | `/broadcasts/{broadcastId}/metrics` | Owner or admin | Per-minute IVS concurrent views, ingest bitrate and frame rate from CloudWatch |
| `GET` | `/broadcasts/{broadcastId}/transcript` | Owner or admin | Saved (final) caption lines, oldest first |
| `GET` | `/admin/broadcasts` | Admin | List every broadcast, newest first |
| `POST` | `/admin/broadcasts/{broadcastId}/end` | Admin | Force-end a live or interrupted broadcast |

`POST /media/upload-url` accepts JPEG, PNG, WebP, GIF, MP4, WebM, or QuickTime. Upload the body to the returned `uploadUrl` with the same `Content-Type` and `Content-Length`; use the returned `mediaUrl` as the broadcast thumbnail. A broadcast thumbnail must be one of your own uploads.

The stage throttles all routes (25 requests/s, burst 50), with tighter limits on `POST /broadcasts`, `POST /ivs/channels` and `POST /media/upload-url`.

## Broadcast status

`READY` → `LIVE` (host starts) → `ENDED` (host or admin ends). An EventBridge rule on IVS "Stream State Change" events moves a `LIVE` broadcast to `INTERRUPTED` when the stream drops and back to `LIVE` when the host reconnects; the host can also end an interrupted broadcast.

## WebSocket

Connect to the deployed WebSocket URL with a `broadcastId` query parameter. Signed-in users offer two subprotocols, `streamx.v1` and `auth.<Cognito access token>`; the server echoes `streamx.v1`. The token never goes in the URL. Signed-out viewers connect without subprotocols and only receive events.

| Event | Direction | Meaning |
| --- | --- | --- |
| `POLL_CREATED` / `POLL_UPDATED` / `POLL_CLOSED` | Server → room | Poll published, vote totals changed, poll closed |
| `BROADCAST_STATUS` | Server → room | Broadcast lifecycle changed |
| `CHAT_SEND` | Signed-in client → server | Send a chat message (1–300 characters, one per second per connection) |
| `CHAT_MESSAGE` | Server → room | A chat message (display name, host flag, text; no account IDs) |
| `CHAT_DELETED` | Server → room | The host or an admin removed a message |
| `CHAT_ERROR` | Server → sender | Why a chat message was refused |
| `TRANSCRIPT` | Owner → server → room | Caption segment; final segments are saved for the transcript |
| `PING` / `PONG` | Client ↔ server | Keep-alive (the client pings every 5 minutes) |

The server rejects client-originated poll and status events, and caption events from anyone but the owner. Chat is kept for 7 days (DynamoDB TTL).
