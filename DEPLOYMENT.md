# StreamX — Deployment Guide

## Prerequisites
- Node.js 20+
- AWS CLI configured with least-privilege deployment credentials
- AWS CDK v2 (`npx cdk`)

## 1. Install & Build
```bash
npm install
npm run build
```

## 2. Synthesize CDK Template (No AWS Changes)
```bash
npm run cdk:synth
```

## 3. Deploy After Explicit Approval
```bash
cd infrastructure/cdk
npx cdk bootstrap
npx cdk deploy
```

## 4. Rollback / Cleanup
```bash
cd infrastructure/cdk
npx cdk destroy
```
