# StreamX — System Architecture

## Overview
StreamX is a browser-based live broadcasting studio built with React, TypeScript, Vite, Tailwind CSS, and an AWS serverless backend.

## Core Components
1. **Frontend (`apps/web`)**:
   - **Broadcaster Studio**: Persistent `CanvasCompositor` (`@streamx/video-engine`) combines webcam, screen share, and uploaded media into a single `MediaStream` so scene switching never interrupts the outbound stream.
   - **Viewer Studio**: Displays live video, viewer count, real-time polls, and live captions.
2. **Provider Abstraction (`packages/aws-clients`)**:
   - `MockIVSProvider` / `AWSIVSProvider`
   - `MockTranscribeProvider` / `AWSTranscribeProvider`
   - `MockAnalyticsProvider` / `AWSAnalyticsProvider`
3. **Backend (`backend/`)**:
   - Authorized Lambda handlers for IVS channel creation and stream key retrieval (owner-only).
   - `DynamoPollRepository` using atomic conditional writes (`attribute_not_exists(pollId) AND attribute_not_exists(userId)`) to prevent duplicate votes.
4. **Infrastructure (`infrastructure/cdk`)**:
   - Cognito User Pool, S3 Assets Bucket, IVS Low-Latency Channel, and 7 DynamoDB On-Demand tables.
