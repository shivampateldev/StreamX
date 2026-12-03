import { expect, test } from '@playwright/test';

test('landing page routes into the local dashboard', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'A better room for going live.' })).toBeVisible();
  await page.getByRole('link', { name: 'Enter studio', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Good to see you/ })).toBeVisible();
});

test('broadcaster can create a local broadcast and open its studio', async ({ page }) => {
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
  await expect(viewer.getByText('1 votes')).toBeVisible();
  await expect(viewer.getByRole('button', { name: 'Camera' })).toBeDisabled();
});
