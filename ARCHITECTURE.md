# StreamX Architecture

## Runtime flow

```text
Browser ── Cognito hosted UI (OAuth 2.0 authorization code + PKCE)
   │
   ├── HTTP API + JWT authorizer ── Lambda ── DynamoDB / IVS / CloudWatch / S3
   ├── API Gateway WebSocket ────── Lambda ── DynamoDB connections
   ├── RTMPS publish ────────────── Amazon IVS channel ── HLS playback
   ├── media PUT (short lived signed URL) ── private S3 ── CloudFront OAC
   └── processed microphone audio ── Cognito temporary credentials ── Amazon Transcribe (optional)
```

## Code map

- `apps/web`: React 19, TypeScript, Vite, and Tailwind. `App.tsx` lazy-loads routes. `services/productData.ts` selects local mock data or authenticated APIs from build/runtime configuration.
- `packages/video-engine`: a persistent Canvas compositor and audio analyzer. The compositor supplies one continuous program stream while scenes change.
- `packages/shared` and `packages/validation`: shared product types and payload validation.
- `packages/aws-clients`: local mock and browser-to-backend provider interfaces. Browser code does not receive long-lived AWS keys.
- `backend/src/functions/apiHandler.ts`: HTTP routes for broadcasts, stream keys, media upload signing, polls, votes, IVS health, and metrics.
- `backend/src/functions/websocketHandler.ts`: authenticated WebSocket connect/disconnect, owner-only caption publishing, and fan-out to current room connections.
- `infrastructure/cdk`: Cognito, HTTP/WebSocket APIs, Lambda, IVS permissions, DynamoDB, private S3 and CloudFront origins, budget alerts, and runtime config deployment.

## Data and access boundaries

- A broadcast record stores its IVS channel and stream-key ARN, but not the stream-key value. Only the broadcast owner can retrieve that value.
- Viewer-facing broadcast, poll, and current stream-health reads are public. Creating broadcasts, managing polls, voting, lifecycle changes, analytics, media signing, and WebSocket sessions require a Cognito access token.
- Votes use a DynamoDB transaction to record one vote per account and increment the selected option atomically.
- Media PUT URLs expire after five minutes. Uploaded objects are served through a CloudFront origin access control; the S3 bucket blocks public access.
- Live stream presence comes from IVS `GetStream`. Audience metrics come from the IVS `ConcurrentViews` CloudWatch series. Playback errors, audio presence, resolution, and frame rate are reported as unavailable where no reliable source is configured.
- Production captions use the authenticated host's processed microphone audio and short-lived Cognito identity-pool credentials. The CDK stack grants `transcribe:StartStreamTranscription` only when `ENABLE_TRANSCRIBE=true`; otherwise the production Studio disables captions. The current implementation transcribes English (US).

## DynamoDB tables

The stack provisions broadcasts, polls, votes, viewer sessions, stream metrics, transcripts, and WebSocket connections. Broadcast, poll, vote, and connection records are used by the current runtime. The session, application-metric, and transcript tables are reserved for future retention/analytics work; IVS audience data currently comes directly from CloudWatch.

## Important constraints

- The current deployment uses the generated CloudFront domain. A custom domain, ACM certificate, WAF policy, and DNS are not provisioned.
- The WebSocket API uses Cognito access tokens during connection setup. Realtime messages only allow server-originated poll/status changes and broadcaster-originated transcript events.
- Production readiness still requires deploying into a real AWS account and exercising camera/microphone permissions, IVS ingest/playback, email verification, media uploads, and multi-viewer polling in that region.
