# StreamX — API Documentation

## REST Endpoints (Production API Gateway)
- `POST /ivs/channels` — Provision an IVS Low-Latency channel (Broadcaster only).
- `POST /ivs/stream-key` — Retrieve stream key (Owner-only, Cognito JWT required).
- `POST /broadcasts/:id/start` — Transition broadcast to `LIVE`.
- `POST /broadcasts/:id/stop` — Transition broadcast to `ENDED`.
- `GET /broadcasts/:id/health` — Fetch stream health telemetry.
- `GET /broadcasts/:id/metrics` — Fetch CloudWatch/DynamoDB viewer metrics.

## WebSocket Events
- `POLL_CREATED` — Broadcasted when a new poll is published.
- `POLL_UPDATED` — Broadcasted when a viewer submits a vote.
- `POLL_CLOSED` — Broadcasted when the broadcaster closes a poll.
- `TRANSCRIPT` — Live caption segment.
- `BROADCAST_STATUS` — `LIVE` / `ENDED` state transitions.
