# StreamX — AWS Deployment Guide

Complete step-by-step instructions for deploying **StreamX** to AWS using **AWS CDK v2**.

## Prerequisites
- Node.js 20+ (Node 22 recommended)
- AWS CLI v2 or **AWS CloudShell**
- An AWS account with IAM permissions for CloudFormation, Cognito, DynamoDB, S3, CloudFront, API Gateway, Lambda, IVS, CloudWatch, and Budgets.

---

## 1. Install & Build (Windows PowerShell)
```powershell
git clone https://github.com/shivampateldev/StreamX.git
cd StreamX
npm install
npm run build
```

## 2. Synthesize & Deploy CDK Stack (Windows PowerShell)
*(Using `--output "$env:TEMP\streamx-cdk-out"` avoids Windows Defender file-locking in `cdk.out`.)*

> **Important — Infrastructure Region vs. IVS Control-Plane Region:**
> Your core infrastructure (Lambda, API Gateway, Cognito, DynamoDB, S3, CloudFront) deploys to your stack region (e.g., `ap-southeast-2`). Because Amazon IVS Low-Latency Streaming does not provide a control-plane endpoint in `ap-southeast-2`, you must supply an approved IVS region via `-c ivsRegion=<APPROVED_REGION>`. The selected region must both support Amazon IVS Low-Latency Streaming and be permitted by your AWS Organizations Service Control Policies (SCPs).

```powershell
$env:AWS_ACCESS_KEY_ID="YOUR_ACCESS_KEY"
$env:AWS_SECRET_ACCESS_KEY="YOUR_SECRET_KEY"
$env:AWS_DEFAULT_REGION="ap-southeast-2"
$env:CDK_DEFAULT_REGION="ap-southeast-2"

cd infrastructure\cdk
npx cdk bootstrap --output "$env:TEMP\streamx-cdk-out"
npx cdk deploy -c ivsRegion=<APPROVED_REGION> --output "$env:TEMP\streamx-cdk-out"
```

---

## 3. Install, Build & Deploy (Linux / macOS / AWS CloudShell)
```bash
git clone https://github.com/shivampateldev/StreamX.git
cd StreamX
npm install
npm run build
cd infrastructure/cdk
npx cdk bootstrap
npx cdk deploy
```

---

## 4. Environment Variables (Frontend / Amplify)
After `cdk deploy` completes, set these in `.env` or **AWS Amplify → Environment variables**:

```env
VITE_APP_MODE=production
VITE_VIDEO_PROVIDER=aws
VITE_ANALYTICS_PROVIDER=aws
VITE_ENABLE_TRANSCRIBE=false
VITE_API_BASE_URL=<HttpApiUrl from cdk deploy>
VITE_WS_URL=<WebSocketUrl from cdk deploy>
```

---

## 5. Teardown / Cleanup
To avoid ongoing charges, destroy disposable resources when finished:
```bash
cd infrastructure/cdk
npx cdk destroy
```
*(Note: Production tables/buckets use `RemovalPolicy.RETAIN` by default to prevent accidental data loss.)*
