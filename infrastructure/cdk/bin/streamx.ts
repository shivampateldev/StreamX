#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { StreamXStack } from '../lib/streamx-stack';

const app = new cdk.App();
new StreamXStack(app, 'StreamXStack', {
  env: {
    region: process.env.CDK_DEFAULT_REGION ?? 'us-east-1',
    account: process.env.CDK_DEFAULT_ACCOUNT,
  },
});
