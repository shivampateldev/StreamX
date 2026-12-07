import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { StreamXStack } from '../infrastructure/cdk/lib/streamx-stack';

// Synthesizing the whole stack takes a few seconds, more on a cold first run.
vi.setConfig({ testTimeout: 30_000 });
afterEach(() => vi.unstubAllEnvs());

/** Synthesizes the stack without bundling Lambdas, against a stub web build. */
export function synth(env: Record<string, string> = {}) {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const webDistDir = mkdtempSync(join(tmpdir(), 'streamx-web-'));
  writeFileSync(join(webDistDir, 'index.html'), '<!doctype html><title>stub</title>');
  const app = new cdk.App({ context: { 'aws:cdk:bundling-stacks': [] } });
  const stack = new StreamXStack(app, 'StreamXTest', { env: { account: '123456789012', region: 'ap-southeast-2' }, webDistDir });
  return Template.fromStack(stack);
}

describe('allowed origins', () => {
  it('trusts only the CloudFront URL when WEB_ORIGIN is not set', () => {
    vi.stubEnv('WEB_ORIGIN', '');
    const template = synth();
    expect(JSON.stringify(template.toJSON())).not.toContain('localhost');
    const client = Object.values(template.findResources('AWS::Cognito::UserPoolClient'))[0] as { Properties: { CallbackURLs: unknown[] } };
    expect(client.Properties.CallbackURLs).toHaveLength(1);
  });

  it('adds opted-in origins to CORS and the sign-in redirects', () => {
    const template = synth({ WEB_ORIGIN: 'http://localhost:5173/' });
    template.hasResourceProperties('AWS::ApiGatewayV2::Api', { CorsConfiguration: { AllowOrigins: Match.arrayWith(['http://localhost:5173']) } });
    template.hasResourceProperties('AWS::Cognito::UserPoolClient', { CallbackURLs: Match.arrayWith(['http://localhost:5173/auth/callback']) });
  });
});

describe('cost controls', () => {
  it('throttles the HTTP API, with tighter limits on routes that create resources', () => {
    const template = synth();
    template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      DefaultRouteSettings: { ThrottlingRateLimit: 25, ThrottlingBurstLimit: 50 },
      RouteSettings: Match.objectLike({ 'POST /broadcasts': { ThrottlingRateLimit: 1, ThrottlingBurstLimit: 5 } }),
    });
  });

  it('throttles the WebSocket stage', () => {
    synth().hasResourceProperties('AWS::ApiGatewayV2::Stage', { StageName: 'prod', DefaultRouteSettings: { ThrottlingRateLimit: 50, ThrottlingBurstLimit: 100 } });
  });

  it('protects the delete route with the Cognito authorizer and lets the API delete channels', () => {
    const template = synth();
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: 'DELETE /broadcasts/{broadcastId}', AuthorizationType: 'JWT' });
    expect(JSON.stringify(template.findResources('AWS::IAM::Policy'))).toContain('ivs:DeleteChannel');
  });
});

describe('administration', () => {
  it('creates the Cognito admins group and protects the admin routes', () => {
    const template = synth();
    template.hasResourceProperties('AWS::Cognito::UserPoolGroup', { GroupName: 'admins' });
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: 'GET /admin/broadcasts', AuthorizationType: 'JWT' });
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: 'POST /admin/broadcasts/{broadcastId}/end', AuthorizationType: 'JWT' });
  });
});

describe('live chat', () => {
  it('stores chat in its own table that expires old messages', () => {
    synth().hasResourceProperties('AWS::DynamoDB::Table', {
      KeySchema: [{ AttributeName: 'broadcastId', KeyType: 'HASH' }, { AttributeName: 'messageId', KeyType: 'RANGE' }],
      TimeToLiveSpecification: { AttributeName: 'expiresAt', Enabled: true },
    });
  });

  it('serves chat history publicly and protects message removal', () => {
    const template = synth();
    const routes = Object.values(template.findResources('AWS::ApiGatewayV2::Route')).map((route) => route.Properties as { RouteKey: string; AuthorizationType?: string });
    expect(routes.find((route) => route.RouteKey === 'GET /broadcasts/{broadcastId}/chat')?.AuthorizationType ?? 'NONE').toBe('NONE');
    expect(routes.find((route) => route.RouteKey === 'POST /broadcasts/{broadcastId}/chat/delete')?.AuthorizationType).toBe('JWT');
  });

  it('gives both the API and the realtime handler the chat table', () => {
    const functions = Object.values(synth().findResources('AWS::Lambda::Function')).map((fn) => JSON.stringify(fn.Properties));
    expect(functions.filter((fn) => fn.includes('"CHAT_TABLE"'))).toHaveLength(2);
    expect(functions.some((fn) => fn.includes('"CHAT_TABLE"') && fn.includes('"COGNITO_USER_POOL_ID"') && fn.includes('"COGNITO_DOMAIN"'))).toBe(true);
  });
});

describe('stream health and transcripts', () => {
  it('lets the API read IVS stream sessions and protects the transcript route', () => {
    const template = synth();
    expect(JSON.stringify(template.findResources('AWS::IAM::Policy'))).toContain('ivs:GetStreamSession');
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: 'GET /broadcasts/{broadcastId}/transcript', AuthorizationType: 'JWT' });
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: 'GET /broadcasts/{broadcastId}/metrics', AuthorizationType: 'JWT' });
  });

  it('gives the API and the realtime handler the transcripts table', () => {
    const functions = Object.values(synth().findResources('AWS::Lambda::Function')).map((fn) => JSON.stringify(fn.Properties));
    expect(functions.filter((fn) => fn.includes('"TRANSCRIPTS_TABLE"'))).toHaveLength(2);
  });
});

describe('web distribution', () => {
  it('adds security headers and rewrites only app routes to index.html', () => {
    const template = synth();
    template.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', { ResponseHeadersPolicyConfig: Match.objectLike({ SecurityHeadersConfig: Match.objectLike({ FrameOptions: { FrameOption: 'DENY', Override: true }, ContentTypeOptions: { Override: true } }) }) });
    const distribution = Object.values(template.findResources('AWS::CloudFront::Distribution'))[0].Properties.DistributionConfig as { CustomErrorResponses?: unknown; DefaultCacheBehavior: { FunctionAssociations: unknown[] } };
    // No distribution-wide error pages: a missing /media/* file must stay a 403/404.
    expect(distribution.CustomErrorResponses).toBeUndefined();
    expect(distribution.DefaultCacheBehavior.FunctionAssociations).toHaveLength(1);
  });

  it('no longer provisions the unused viewer-session and metric tables', () => {
    const tables = Object.values(synth().findResources('AWS::DynamoDB::Table')).map((table) => JSON.stringify(table.Properties.KeySchema));
    expect(tables.some((schema) => schema.includes('sessionId'))).toBe(false);
    expect(tables).toHaveLength(6);
  });
});
