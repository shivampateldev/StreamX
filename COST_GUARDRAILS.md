# StreamX — AWS Cost Guardrails ($20 Budget)

## 1. Budget Allocation
- **Total Planned Spend:** $20.00 (out of $60.00 available AWS credits; $40.00 contingency)
  - Development & Testing: **$6.00**
  - Event-Day Deployment: **$11.00**
  - Backend, Database & Monitoring: **$3.00**

## 2. Estimated Cost per Broadcast Hour (us-east-1)
- **Amazon IVS Low-Latency Video Input (Standard 720p/1080p):** ~$2.00 / hour
- **Amazon IVS Video Output (Viewer Delivery):** ~$0.15 / viewer-hour (SD/720p)

| Concurrent Viewers | 1-Hour Broadcast Est. | 2-Hour Event Est. |
|--------------------|-----------------------|-------------------|
| 10 viewers         | ~$3.50                | ~$7.00            |
| 25 viewers         | ~$5.75                | ~$11.50           |
| 50 viewers         | ~$9.50                | ~$19.00           |
| 100 viewers        | ~$17.00               | ~$34.00 (Exceeds $11 event cap) |

## 3. Amazon Transcribe Streaming (Disabled by Default)
- **Rate:** $0.024 / minute (**$1.44 / hour**).
- **Guardrail:** Disabled behind `VITE_ENABLE_TRANSCRIBE=false`. Uses `MockTranscribeProvider` locally.

## 4. Storage, Database & Transfer
- **DynamoDB:** On-Demand (`PAY_PER_REQUEST`) — $0.00 idle cost.
- **S3:** Thumbnails/assets only (~$0.023/GB-month). IVS recording is **disabled**.
- **Cognito / API Gateway / Lambda:** Pay-per-use (~$0.00–$1.00 for MVP traffic).

## 5. Monthly Fixed vs Variable Costs
- **Fixed:** $0.00/month (no EC2, ECS, Fargate, RDS, or NAT Gateway).
- **Variable:** Strictly proportional to active broadcast hours and viewer minutes.

## 6. Unexpected Billing Sources & Mitigations
- Leaving an IVS stream ingesting unattended → **Always click End Broadcast** and confirm.
- Enabling IVS Recording or MediaConvert → **Disabled in CDK and Lambda**.
- **AWS Budgets:** Configure a $15.00 warning alert and $19.00 critical alert in AWS Billing.

## 7. Resource Cleanup
```bash
cd infrastructure/cdk
npx cdk destroy
```
