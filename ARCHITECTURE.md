# StreamX Architecture

## Runtime flow

```text
Browser ── Cognito hosted UI (OAuth 2.0 authorization code + PKCE)
   │
   ├── HTTP API + JWT authorizer ── Lambda ── DynamoDB / IVS / CloudWatch / S3
   ├── API Gateway WebSocket ────── Lambda ── DynamoDB connections / chat / transcripts
   ├── IVS stream state events ──── EventBridge ── Lambda ── broadcast status (LIVE ⇄ INTERRUPTED)
   ├── RTMPS publish ────────────── Amazon IVS channel ── HLS playback
   ├── media PUT (short lived signed URL) ── private S3 ── CloudFront OAC
   └── processed microphone audio ── Cognito temporary credentials ── Amazon Transcribe (optional)
```

## Code map

- `apps/web`: React 19, TypeScript, Vite, and Tailwind. `App.tsx` lazy-loads routes. `services/productData.ts` selects local mock data or authenticated APIs from build/runtime configuration.
- `packages/video-engine`: a persistent Canvas compositor and audio analyzer. The compositor supplies one continuous program stream while scenes change.
- `packages/shared` and `packages/validation`: shared product types and payload validation.
- `packages/aws-clients`: local mock and browser-to-backend provider interfaces. Browser code does not receive long-lived AWS keys.
- `backend/src/functions/apiHandler.ts`: HTTP routes for broadcasts, stream keys, media upload signing, polls, votes, chat history and moderation, admin, IVS health, metrics and transcripts. It also exports `ivsEventHandler`, the EventBridge target for IVS stream state changes.
- `backend/src/functions/websocketHandler.ts`: WebSocket connect/disconnect (signed-in via subprotocol token, or receive-only anonymous), live chat with per-connection rate limiting, owner-only caption publishing and saving, and fan-out to current room connections.
- `infrastructure/cdk`: Cognito, HTTP/WebSocket APIs, Lambda, IVS permissions, DynamoDB, private S3 and CloudFront origins, budget alerts, and runtime config deployment.

## Data and access boundaries

- A broadcast record stores its IVS channel and stream-key ARN, but not the stream-key value. Only the broadcast owner can retrieve that value.
- Viewer-facing broadcast, poll, chat-history and stream-health reads are public, and signed-out viewers may hold a receive-only WebSocket. Creating broadcasts, managing polls, voting, chatting, lifecycle changes, analytics, transcripts and media signing require a Cognito access token. Admin routes require the Cognito `admins` group.
- Votes use a DynamoDB transaction to record one vote per account and increment the selected option atomically.
- Media PUT URLs expire after five minutes. Uploaded objects are served through a CloudFront origin access control; the S3 bucket blocks public access.
- Live stream presence and ingest health come from IVS `GetStream`; resolution, frame rate, bitrate and audio come from `GetStreamSession`. Analytics use the IVS `ConcurrentViews`, `IngestVideoBitrate` and `IngestFramerate` CloudWatch series. Interruptions and reconnections are counted from IVS stream events. Playback errors are reported as unavailable.
- Production captions use the authenticated host's processed microphone audio and short-lived Cognito identity-pool credentials. The CDK stack grants `transcribe:StartStreamTranscription` only when `ENABLE_TRANSCRIBE=true`; otherwise the production Studio disables captions. The current implementation transcribes English (US).

## DynamoDB tables

The stack provisions broadcasts, polls, votes, chat messages (7-day TTL), transcripts, and WebSocket connections (2-hour TTL). All tables use on-demand billing, point-in-time recovery, and are retained if the stack is deleted. IVS audience data comes directly from CloudWatch.

## Important constraints

- The current deployment uses the generated CloudFront domain. A custom domain, ACM certificate, WAF policy, and DNS are not provisioned.
- The WebSocket API verifies Cognito access tokens during connection setup. Clients may only send chat (signed in), keep-alive pings, and captions (owner); poll and status events are server-originated.
- CloudFront adds HSTS, `X-Content-Type-Options`, `X-Frame-Options: DENY` and a referrer policy. A Content-Security-Policy is not set yet: it must be tested against a live deployment because the IVS SDKs load workers and WebAssembly from AWS domains.
- Production readiness still requires deploying into a real AWS account and exercising camera/microphone permissions, IVS ingest/playback, email verification, media uploads, and multi-viewer polling in that region.
