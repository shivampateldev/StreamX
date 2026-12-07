# StreamX Deployment Guide

## Prerequisites

- Node.js 22 or newer and npm.
- An AWS account and a deployment role with CDK bootstrap, CloudFormation, IAM, Cognito, IVS, API Gateway, Lambda, DynamoDB, S3, CloudFront, CloudWatch, and Budgets access.
- A globally unique Cognito prefix if the generated default is already taken.
- An alert email address for AWS Budgets.

## Build and synthesize

From the repository root:

```powershell
npm install
npm run lint
npm run typecheck
npm test
npm run build
$env:BUDGET_ALERT_EMAIL = "you@example.com"
$env:CDK_DEFAULT_REGION = "us-east-1"
$env:CDK_DEFAULT_ACCOUNT = "123456789012"
npm run cdk:synth
```

Synthesis writes the CloudFormation template to `infrastructure/cdk/cdk.out`; it does not create AWS resources.

| Variable | Default | Purpose |
| --- | --- | --- |
| `CDK_DEFAULT_REGION` | `us-east-1` | Target region. **The existing StreamX deployment is in `ap-southeast-2`**: set this to update it, otherwise a second stack is created in `us-east-1`. |
| `CDK_DEFAULT_ACCOUNT` | from your AWS profile | Target account. |
| `BUDGET_ALERT_EMAIL` | none | Email for the $20/month budget alerts (25/50/80/100%). |
| `MAX_OPEN_BROADCASTS` | `5` | Broadcasts a user may have that are not ended (each holds an IVS channel). |
| `WEB_ORIGIN` | none | Extra comma-separated origins (for example `http://localhost:5173`) allowed for CORS, S3 uploads and Cognito redirects. Only the CloudFront URL is trusted when unset. |
| `COGNITO_DOMAIN_PREFIX` | generated (`streamx-streamxstack`) | Hosted sign-in domain prefix. Changing it on an existing stack replaces the sign-in domain. |
| `ENABLE_TRANSCRIBE` | unset | `true` lets signed-in hosts use Amazon Transcribe live captions (billed per minute). |

## Deploy

Review the synthesized template, costs, account, and region before deploying. Bootstrap the target environment once, then deploy:

```powershell
cd infrastructure/cdk
npx cdk bootstrap aws://123456789012/ap-southeast-2
npx cdk diff
npx cdk deploy
```

`cdk diff` shows what will change. Updating a stack deployed before this release also removes the unused `ViewerSessions` and `StreamMetrics` tables from the stack; because tables are retained, they stay in DynamoDB (empty, costing nothing on demand) until you delete them yourself.

### Check every service after deploying

The smoke test is read-only and needs no AWS credentials:

```powershell
npm run smoke -- https://<distribution>.cloudfront.net
```

It checks CloudFront (security headers, app routing, real errors for missing media), the HTTP API with Lambda and DynamoDB, the Cognito JWT authorizer on protected routes, CORS, the Cognito user pool and hosted sign-in, and the WebSocket API (unknown broadcasts and forged tokens refused). Add an existing broadcast ID as a second argument to also check a signed-out viewer's WebSocket (PING/PONG) and the public broadcast, poll, chat and IVS health reads.

### Admins

The stack creates a Cognito group named `admins`. Members can open `/admin`, see every broadcast, and force-end live ones. Add a user in the Cognito console (User pool → Groups → admins → Add user) or with:

```powershell
aws cognito-idp admin-add-user-to-group --user-pool-id <UserPoolId> --username <email> --group-name admins
```

The user must sign out and in again to pick up the group.

The stack creates Cognito sign-in and identity pool, API Gateway, Lambda, IVS access, DynamoDB tables, private media and site buckets, CloudFront, and the monthly budget alerts. When `ENABLE_TRANSCRIBE=true`, the authenticated identity role also receives streaming transcription permission. The web build is uploaded during deployment and runtime configuration is generated with the stack's endpoint values.

After deployment:

1. Open the `WebApplicationUrl` stack output and register a broadcaster account.
2. Confirm the email verification flow.
3. Create a broadcast, grant browser camera/microphone permissions, and start IVS publishing.
4. Open the viewer link in a separate browser (signed out) and verify video, live chat (sign in to send), poll updates, and concurrent-view metrics.
5. Stop the encoder or close the Studio tab while live: within a minute the viewer should see "interrupted", and Studio should offer Resume or End.
6. Open Analytics for the broadcast and check viewers, ingest bitrate and frame rate (CloudWatch can take a few minutes to show data).
7. Upload a thumbnail and check that it is served from CloudFront while the S3 bucket remains private.
8. Confirm that `BUDGET_ALERT_EMAIL` received the configured budget notifications.

## Rollback and cleanup

The data tables and S3 buckets use retain policies so deleting the stack does not erase user data. Review and separately remove retained data only when it is no longer needed. To remove the stack:

```powershell
cd infrastructure/cdk
npx cdk destroy
```

## Not yet provisioned

The stack uses the generated CloudFront hostname. A custom domain and certificate, WAF, CI/CD release pipeline, production account separation, and end-to-end tests against a deployed AWS account still require setup/work.
