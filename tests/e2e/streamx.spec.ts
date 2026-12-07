import { expect, test } from '@playwright/test';

function testAccount() {
  return { email: `streamx-${crypto.randomUUID()}@example.test`, password: `pA1!${crypto.randomUUID()}` };
}

async function createDevelopmentAccount(page: import('@playwright/test').Page) {
  const account = testAccount();
  await page.goto('/register');
  await page.getByLabel('Full Name').fill('StreamX Test Host');
  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Create Account' }).click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  return account;
}

test('landing page routes to sign-in before opening a protected dashboard', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'A better room for going live.' })).toBeVisible();
  await page.getByRole('link', { name: 'Enter studio', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to StreamX' })).toBeVisible();
  await createDevelopmentAccount(page);
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
});

test('broadcaster can create a local broadcast and open its studio', async ({ page }) => {
  await createDevelopmentAccount(page);
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Create Broadcast' }).first().click();
  await page.getByPlaceholder('Product Launch Keynote').fill('Playwright smoke broadcast');
  await page.getByPlaceholder('Describe what viewers will see...').fill('Local browser verification');
  await page.getByRole('button', { name: 'Create Broadcast' }).last().click();
  const card = page.getByRole('heading', { name: 'Playwright smoke broadcast' }).locator('xpath=../..');
  await expect(card).toBeVisible();
  await card.getByRole('link', { name: 'Studio' }).click();
  await expect(page.getByText('Stream Health')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Go Live' })).toBeVisible();
  await expect(page.getByText('Playwright smoke broadcast').first()).toBeVisible();
});

test('watch page explains mock playback without claiming a live video feed', async ({ page }) => {
  await page.goto('/watch/demo-live-01');
  await expect(page.getByText('Broadcast is currently offline')).toBeVisible();
  await expect(page.getByText('—', { exact: true }).first()).toBeVisible();
});

test('broadcaster poll appears in the viewer room and accepts a vote', async ({ page, context }) => {
  await createDevelopmentAccount(page);
  await page.goto('/studio/demo-live-01');
  await page.getByPlaceholder('Ask your audience a question...').fill('Which scene should come next?');
  await page.getByPlaceholder('Option 1').fill('Camera');
  await page.getByPlaceholder('Option 2').fill('Presentation');
  await page.getByRole('button', { name: 'Publish Poll' }).click();
  await expect(page.getByText('Which scene should come next?', { exact: true })).toBeVisible();

  const viewer = await context.newPage();
  await viewer.goto('/watch/demo-live-01');
  await expect(viewer.getByText('Which scene should come next?', { exact: true })).toBeVisible();
  await viewer.getByRole('button', { name: 'Camera' }).click();
  await expect(viewer.getByText('1 vote', { exact: true })).toBeVisible();
  await expect(viewer.getByRole('button', { name: 'Camera' })).toBeDisabled();
});

test('empty and malformed sign-in fields are rejected', async ({ page }) => {
  await page.goto('/login');
  const email = page.getByLabel('Email');
  const password = page.getByLabel('Password');
  await page.getByRole('button', { name: 'Sign In' }).click();
  expect(await email.evaluate((input: HTMLInputElement) => input.validity.valueMissing)).toBe(true);
  expect(await password.evaluate((input: HTMLInputElement) => input.validity.valueMissing)).toBe(true);

  await email.fill('not-an-email');
  await password.fill('some-password');
  await page.getByRole('button', { name: 'Sign In' }).click();
  expect(await email.evaluate((input: HTMLInputElement) => input.validity.typeMismatch)).toBe(true);
  await expect(page).toHaveURL(/\/login$/);
});

test('unknown email and wrong password fail; a registered user can sign in', async ({ page }) => {
  const account = await createDevelopmentAccount(page);
  await page.getByTitle('Sign out').click();

  await page.getByLabel('Email').fill(`unknown-${crypto.randomUUID()}@example.test`);
  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByRole('alert')).toContainText('Email or password is incorrect');

  await page.getByLabel('Email').fill(account.email);
  await page.getByLabel('Password').fill('incorrect-password');
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByRole('alert')).toContainText('Email or password is incorrect');
  await expect(page).toHaveURL(/\/login$/);

  await page.getByLabel('Password').fill(account.password);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
});

test('development session restores for its tab and logout blocks protected routes', async ({ page }) => {
  await createDevelopmentAccount(page);
  await page.reload();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
  await page.getByTitle('Sign out').click();
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: 'Sign in to StreamX' })).toBeVisible();
});

test('forged development session does not unlock a protected route', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('streamx_development_session', 'forged-user-id'));
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login$/);
});

test('Cognito provider failure rejects sign-in and leaves protected routes locked', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { __STREAMX_CONFIG__: {
      cognitoClientId: 'test-client', cognitoDomain: 'https://cognito.test', userPoolId: 'us-east-1_test', awsRegion: 'us-east-1', appMode: 'production',
    } });
    sessionStorage.setItem('streamx_pkce_verifier', 'test-verifier');
    sessionStorage.setItem('streamx_cognito_state', 'test-state');
  });
  await page.route('https://cognito.test/oauth2/token', (route) => route.fulfill({
    status: 401,
    contentType: 'application/json',
    body: JSON.stringify({ error: 'invalid_grant', error_description: 'The authorization code is invalid.' }),
  }));
  await page.goto('/auth/callback?code=invalid-code&state=test-state');
  await expect(page.getByRole('heading', { name: 'Sign-in needs attention' })).toBeVisible();
  await expect(page.getByText('The authorization code is invalid.')).toBeVisible();
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('button', { name: 'Continue to sign in' })).toBeVisible();
  await expect(page.getByLabel('Email')).toHaveCount(0);
});

test('an unverified Cognito session is cleared and cannot restore protected access', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { __STREAMX_CONFIG__: {
      cognitoClientId: 'test-client', cognitoDomain: 'https://cognito.test', userPoolId: 'us-east-1_test', awsRegion: 'us-east-1', appMode: 'production',
    } });
    sessionStorage.setItem('streamx_cognito_access', 'unverified-access-token');
    sessionStorage.setItem('streamx_cognito_id', 'unverified.identity.token');
    sessionStorage.setItem('streamx_cognito_expires', String(Date.now() + 60 * 60 * 1000));
  });
  await page.route('https://cognito.test/oauth2/userInfo', (route) => route.fulfill({
    status: 401,
    contentType: 'application/json',
    body: JSON.stringify({ error: 'invalid_token' }),
  }));
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login$/);
  expect(await page.evaluate(() => sessionStorage.getItem('streamx_cognito_access'))).toBeNull();
});

test('production with missing Cognito configuration never enables development auth', async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { __STREAMX_CONFIG__: { appMode: 'production' } }));
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText(/Cognito is not configured/)).toBeVisible();
  await expect(page.getByLabel('Email')).toHaveCount(0);
});

test('broadcaster can delete a broadcast from the dashboard', async ({ page }) => {
  await createDevelopmentAccount(page);
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Create Broadcast' }).first().click();
  await page.getByPlaceholder('Product Launch Keynote').fill('Broadcast to delete');
  await page.getByRole('button', { name: 'Create Broadcast' }).last().click();
  await expect(page.getByRole('heading', { name: 'Broadcast to delete' })).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Delete Broadcast to delete' }).click();
  await expect(page.getByText('Broadcast deleted')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Broadcast to delete' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Broadcast to delete' })).toHaveCount(0);
});

test('viewer room follows the host going live and ending', async ({ page, context }) => {
  await createDevelopmentAccount(page);
  await page.goto('/studio/demo-live-01');
  const viewer = await context.newPage();
  await viewer.goto('/watch/demo-live-01');
  await expect(viewer.getByText('Broadcast is currently offline')).toBeVisible();

  await page.getByRole('button', { name: 'Go Live' }).click();
  await expect(viewer.getByText('LIVE', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'End Broadcast' }).click();
  await page.getByRole('button', { name: /^End/ }).last().click();
  await expect(viewer.getByText('This broadcast has ended')).toBeVisible();
});

test('the admin page is closed to accounts outside the admins group', async ({ page }) => {
  await createDevelopmentAccount(page);
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole('heading', { name: 'System Administration' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Admin' })).toHaveCount(0);
});

test('live chat reaches the viewer room and the host can remove messages', async ({ page, context }) => {
  await createDevelopmentAccount(page);
  await page.goto('/studio/demo-live-01');
  const viewer = await context.newPage();
  await viewer.goto('/watch/demo-live-01');
  const viewerChat = viewer.getByRole('region', { name: 'Live chat' });
  await expect(viewerChat).toBeVisible();

  const hostChat = page.getByRole('region', { name: 'Live chat' });
  await hostChat.getByLabel('Chat message').fill('Welcome to the show!');
  await hostChat.getByRole('button', { name: 'Send message' }).click();
  await expect(hostChat.getByText('Welcome to the show!')).toBeVisible();
  await expect(viewerChat.getByText('Welcome to the show!')).toBeVisible();
  await expect(viewerChat.getByText('HOST', { exact: true })).toBeVisible();

  await hostChat.getByRole('button', { name: 'Remove message from StreamX Test Host' }).click();
  await expect(hostChat.getByText('Welcome to the show!')).toHaveCount(0);
  await expect(viewerChat.getByText('Welcome to the show!')).toHaveCount(0);
});
