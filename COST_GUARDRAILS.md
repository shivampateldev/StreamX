# StreamX Cost Guardrails

## Budget behavior

The CDK stack creates a $20 monthly AWS cost budget. Set `BUDGET_ALERT_EMAIL` before synthesis or deployment to receive actual-spend alerts at 25%, 50%, 80%, and 100%. Without that variable, the budget resource exists but sends no notifications.

This budget is an alert only. It does not stop or throttle IVS streams, uploads, or other AWS resources. AWS Budgets uses billing data that can update at least daily, so it is not a real-time spending cap. Monitor actual usage in AWS Billing and end IVS broadcasts as soon as they finish.

## Main variable costs

- **Amazon IVS:** low-latency streaming bills separately for video input duration and viewer output hours. Input pricing depends on channel type; output pricing depends on viewer delivery region, resolution, and accumulated viewer hours. Use the [Amazon IVS pricing page](https://aws.amazon.com/ivs/pricing/) or AWS Pricing Calculator with the event’s expected duration, channel type, viewer count, and viewer locations.
- **Amazon Transcribe:** disabled by default. If `ENABLE_TRANSCRIBE=true` is set at deployment, authenticated users can stream microphone audio to Transcribe. Estimate it with the [Amazon Transcribe pricing page](https://aws.amazon.com/transcribe/pricing/) and include every broadcaster minute.
- **Supporting services:** API Gateway, Lambda, DynamoDB on-demand, S3, CloudFront, CloudWatch, and Cognito are usage based. Storage and delivery can grow with uploaded media and recorded viewership.

For an event estimate, calculate IVS input hours plus output hours per resolution and region, then add expected supporting-service use. The estimate is not a billing guarantee: AWS rates, taxes, credits, free-tier eligibility, and viewer geography vary.

## Deployment safeguards

- The stack uses DynamoDB on-demand billing, private S3 buckets, incomplete multipart upload cleanup, and a monthly budget resource.
- IVS channels are created when a broadcaster creates a broadcast. They continue to incur input cost while sending video, even when no one is watching.
- The Studio End Broadcast action stops the browser publisher and asks IVS to stop the stream.
- Transcription is disabled by default; enabling it adds Transcribe access to the Cognito authenticated role and can increase spend for every active caption session.
