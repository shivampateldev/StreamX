# StreamX API

The HTTP API uses a Cognito JWT authorizer for writes and broadcaster-specific operations. Send the Cognito access token as `Authorization: Bearer <token>`. Broadcast details and poll reads are public so a viewer link can be opened without signing in.

## HTTP endpoints

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/broadcasts` | Signed in | List the current user's broadcasts |
| `POST` | `/broadcasts` | Signed in | Create an IVS channel and broadcast record |
| `GET` | `/broadcasts/{broadcastId}` | Public | Read viewer-safe broadcast details |
| `GET` | `/broadcasts/{broadcastId}/health` | Public | Read current IVS status and live viewer count |
| `POST` | `/broadcasts/{broadcastId}/start` | Owner | Mark a successfully published IVS stream live |
| `POST` | `/broadcasts/{broadcastId}/stop` | Owner | Stop IVS ingest and end the broadcast |
| `POST` | `/ivs/stream-key` | Owner | Retrieve the channel's stream key for the publisher |
| `POST` | `/media/upload-url` | Signed in | Create a five-minute presigned S3 PUT URL and CloudFront URL |
| `GET` | `/broadcasts/{broadcastId}/polls` | Public | List a broadcast's polls |
| `POST` | `/polls` | Owner | Create a poll with 2–6 unique options |
| `POST` | `/polls/{pollId}/vote` | Signed in | Cast one atomic vote per account |
| `POST` | `/polls/{pollId}/close` | Owner | Close an active poll |
| `GET` | `/broadcasts/{broadcastId}/metrics` | Signed in | Read recent IVS concurrent-view metrics |

`POST /media/upload-url` accepts `contentType` for JPEG, PNG, WebP, GIF, MP4, WebM, or QuickTime media. Upload the binary body to the returned `uploadUrl` with the same `Content-Type`; use the returned `mediaUrl` in the broadcast UI.

## WebSocket

Connect to the deployed WebSocket URL with `broadcastId` and a Cognito access token query parameter. Keep the URL private; the token is only used for the WebSocket handshake.

| Event | Direction | Meaning |
| --- | --- | --- |
| `POLL_CREATED` | Server → room | A broadcaster published a poll |
| `POLL_UPDATED` | Server → room | A vote changed poll totals |
| `POLL_CLOSED` | Server → room | A broadcaster closed a poll |
| `BROADCAST_STATUS` | Server → room | Broadcast lifecycle changed |
| `TRANSCRIPT` | Broadcaster → server → room | Owner-published caption segment from the configured transcription provider |
| `PING` / `PONG` | Client ↔ server | Connection liveness check |

The server rejects client-originated poll events and caption events from viewers/non-owners.
