#!/usr/bin/env node
/**
 * Post-deploy smoke test for a StreamX stack. Read-only: it creates nothing and needs no
 * AWS credentials. It discovers the API, WebSocket and Cognito endpoints from the site's
 * runtime-config.js and checks that each AWS service answers the way the app expects.
 *
 *   node scripts/smoke-test.mjs https://<distribution>.cloudfront.net
 *   node scripts/smoke-test.mjs https://<distribution>.cloudfront.net <existing broadcastId>
 *
 * Passing a real broadcast ID also checks a signed-out viewer's WebSocket (connect, PING/PONG)
 * and the public chat, poll and health reads for that broadcast. Requires Node 22+.
 */
const [siteArg, broadcastId] = process.argv.slice(2);
if (!siteArg) {
  console.error('Usage: node scripts/smoke-test.mjs <site URL> [broadcastId]');
  process.exit(2);
}
const site = siteArg.replace(/\/+$/, '');
const results = [];
const check = async (service, name, fn) => {
  try {
    const detail = await fn();
    results.push({ ok: true, service, name, detail: detail ?? '' });
  } catch (error) {
    results.push({ ok: false, service, name, detail: error instanceof Error ? error.message : String(error) });
  }
};
const expect = (condition, message) => { if (!condition) throw new Error(message); };
const get = (url, init) => fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15000), ...init });
const missingId = `bc_smoke_${Date.now()}`;

// CloudFront + S3 (site)
let config;
await check('CloudFront', 'serves the app with security headers', async () => {
  const response = await get(`${site}/`);
  expect(response.status === 200, `status ${response.status}`);
  const missing = ['strict-transport-security', 'x-frame-options', 'x-content-type-options', 'referrer-policy'].filter((header) => !response.headers.get(header));
  expect(missing.length === 0, `missing headers: ${missing.join(', ')}`);
  return 'HSTS, X-Frame-Options, nosniff, Referrer-Policy';
});
await check('CloudFront', 'routes app paths to index.html', async () => {
  const response = await get(`${site}/watch/${missingId}`);
  expect(response.status === 200 && (response.headers.get('content-type') ?? '').includes('text/html'), `status ${response.status} ${response.headers.get('content-type')}`);
});
await check('CloudFront + S3', 'a missing media file is an error, not the app page', async () => {
  const response = await get(`${site}/media/${missingId}.png`);
  expect(response.status === 403 || response.status === 404, `status ${response.status} ${response.headers.get('content-type')}`);
  return `status ${response.status}`;
});
await check('CloudFront', 'serves runtime-config.js for production AWS mode', async () => {
  const response = await get(`${site}/runtime-config.js`);
  expect(response.status === 200, `status ${response.status}`);
  const text = await response.text();
  const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  config = JSON.parse(json);
  expect(config.videoProvider === 'aws' && config.appMode === 'production', `videoProvider=${config.videoProvider} appMode=${config.appMode}`);
  return `region ${config.awsRegion}, transcribe ${config.transcribeEnabled ? 'on' : 'off'}`;
});

if (config) {
  const api = config.apiBaseUrl.replace(/\/+$/, '');

  // API Gateway HTTP API + Lambda + DynamoDB
  for (const path of ['', '/polls', '/health', '/chat']) {
    await check('HTTP API + Lambda + DynamoDB', `public GET /broadcasts/{id}${path} answers 404 for an unknown broadcast`, async () => {
      const response = await get(`${api}/broadcasts/${missingId}${path}`);
      const body = await response.json().catch(() => ({}));
      // API Gateway's own {"message":"Not Found"} means the route is not deployed.
      expect(response.status === 404 && body.message === 'Broadcast not found.', `status ${response.status} ${JSON.stringify(body)}`);
    });
  }
  for (const [method, path] of [['GET', '/broadcasts'], ['GET', '/admin/broadcasts'], ['GET', `/broadcasts/${missingId}/transcript`], ['GET', `/broadcasts/${missingId}/metrics`], ['DELETE', `/broadcasts/${missingId}`], ['POST', `/broadcasts/${missingId}/chat/delete`]]) {
    await check('HTTP API (Cognito JWT authorizer)', `${method} ${path.replace(missingId, '{id}')} needs a token`, async () => {
      const response = await get(`${api}${path}`, { method });
      expect(response.status === 401, `status ${response.status}`);
    });
  }
  await check('HTTP API', 'CORS allows the site origin', async () => {
    const response = await get(`${api}/broadcasts`, { method: 'OPTIONS', headers: { origin: site, 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' } });
    const allowed = response.headers.get('access-control-allow-origin');
    expect(allowed === site, `allow-origin ${allowed}`);
  });

  // Cognito
  await check('Cognito', 'user pool OIDC discovery', async () => {
    const response = await get(`https://cognito-idp.${config.awsRegion}.amazonaws.com/${config.userPoolId}/.well-known/openid-configuration`);
    expect(response.status === 200, `status ${response.status}`);
  });
  await check('Cognito', 'hosted sign-in accepts the site callback', async () => {
    const query = new URLSearchParams({ client_id: config.cognitoClientId, response_type: 'code', scope: 'openid', redirect_uri: `${site}/auth/callback` });
    const response = await get(`${config.cognitoDomain.replace(/\/+$/, '')}/login?${query}`);
    expect(response.status === 200, `status ${response.status} (a redirect to an error page means the callback URL is not registered)`);
  });

  // API Gateway WebSocket + Lambda + DynamoDB
  const socket = (id, protocols) => new Promise((resolve) => {
    const ws = new WebSocket(`${config.wsUrl}?broadcastId=${encodeURIComponent(id)}`, protocols);
    const done = (outcome) => { clearTimeout(timer); try { ws.close(); } catch { /* already closed */ } resolve(outcome); };
    const timer = setTimeout(() => done({ open: false, reason: 'timeout' }), 15000);
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'PING', payload: { timestamp: Date.now() } }));
      ws.onmessage = (event) => { const frame = JSON.parse(String(event.data)); if (frame.type === 'PONG') done({ open: true, pong: true }); };
      setTimeout(() => done({ open: true, pong: false }), 8000);
    };
    ws.onclose = () => done({ open: false, reason: 'refused' });
  });
  await check('WebSocket API + Lambda + DynamoDB', 'refuses a connection to an unknown broadcast', async () => {
    const outcome = await socket(missingId);
    expect(!outcome.open, 'connection was accepted');
  });
  await check('WebSocket API (Cognito)', 'refuses a forged token', async () => {
    const outcome = await socket(broadcastId ?? missingId, ['streamx.v1', 'auth.forged.token.value']);
    expect(!outcome.open, 'connection was accepted');
  });

  if (broadcastId) {
    await check('WebSocket API', 'a signed-out viewer can connect and gets PONG', async () => {
      const outcome = await socket(broadcastId);
      expect(outcome.open && outcome.pong, outcome.open ? 'no PONG received' : `connection ${outcome.reason}`);
    });
    for (const path of ['', '/polls', '/chat', '/health']) {
      await check('HTTP API + Lambda + DynamoDB/IVS', `public GET /broadcasts/{id}${path} for the given broadcast`, async () => {
        const response = await get(`${api}/broadcasts/${encodeURIComponent(broadcastId)}${path}`);
        const body = await response.json().catch(() => null);
        expect(response.status === 200 && body, `status ${response.status}`);
        if (path === '') expect(!('hostId' in body) && !('streamKeyArn' in body), 'public view leaks private fields');
        if (path === '/health') return `IVS ${body.connectionState}, viewers ${body.viewerCount ?? '—'}`;
        if (path === '') return `status ${body.status}`;
        return undefined;
      });
    }
  }
}

const width = Math.max(...results.map((result) => result.service.length));
for (const result of results) console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${result.service.padEnd(width)}  ${result.name}${result.detail ? `  (${result.detail})` : ''}`);
const failed = results.filter((result) => !result.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
