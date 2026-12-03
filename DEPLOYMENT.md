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

Synthesis writes the CloudFormation template to `infrastructure/cdk/cdk.out`; it does not create AWS resources. `WEB_ORIGIN` defaults to `http://localhost:5173` so local frontend development can use the deployed API. `COGNITO_DOMAIN_PREFIX` can override the generated hosted-login domain prefix. Leave `ENABLE_TRANSCRIBE` unset for the default cost-protected deployment; set it to `true` during synthesis/deployment only when you intend authenticated users to use live transcription.

## Deploy

Review the synthesized template, costs, account, and region before deploying. Bootstrap the target environment once, then deploy:

```powershell
cd infrastructure/cdk
npx cdk bootstrap aws://123456789012/us-east-1
npx cdk deploy
```

The stack creates Cognito sign-in and identity pool, API Gateway, Lambda, IVS access, DynamoDB tables, private media and site buckets, CloudFront, and the monthly budget alerts. When `ENABLE_TRANSCRIBE=true`, the authenticated identity role also receives streaming transcription permission. The web build is uploaded during deployment and runtime configuration is generated with the stack's endpoint values.

After deployment:

1. Open the `WebApplicationUrl` stack output and register a broadcaster account.
2. Confirm the email verification flow.
3. Create a broadcast, grant browser camera/microphone permissions, and start IVS publishing.
4. Open the viewer link in a separate browser and verify video, poll updates, and concurrent-view metrics.
5. Upload a thumbnail and check that it is served from CloudFront while the S3 bucket remains private.
6. Confirm that `BUDGET_ALERT_EMAIL` received the configured budget notifications.

## Rollback and cleanup

The data tables and S3 buckets use retain policies so deleting the stack does not erase user data. Review and separately remove retained data only when it is no longer needed. To remove the stack:

```powershell
cd infrastructure/cdk
npx cdk destroy
```

## Not yet provisioned

The stack uses the generated CloudFront hostname. A custom domain and certificate, WAF, CI/CD release pipeline, production account separation, and end-to-end tests against a deployed AWS account still require setup/work.
