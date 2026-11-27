import { defineConfig, devices } from '@playwright/test';

// Two local servers serve the same build (made with DEPLOY_TARGET=github, so under /fantasy-war-room/):
// one without COOP/COEP headers, like GitHub Pages, and one with them, like Cloudflare Pages.
// REMOTE_URL runs the suite against a deployed site instead (e.g. the GitHub Pages URL); then only the
// "plain" projects run, since GitHub Pages sends no isolation headers.
const remote = process.env.REMOTE_URL;
const plain = remote ?? 'http://localhost:4173/fantasy-war-room/';
const isolated = 'http://localhost:4174/fantasy-war-room/';

const browsers = [
  { name: 'chromium', use: devices['Desktop Chrome'] },
  { name: 'firefox', use: devices['Desktop Firefox'] },
  { name: 'webkit', use: devices['Desktop Safari'] },
];

const projects = browsers.flatMap((b) => [
  { name: `${b.name}-plain`, use: { ...b.use, baseURL: plain } },
  ...(remote ? [] : [{ name: `${b.name}-isolated`, use: { ...b.use, baseURL: isolated } }]),
]);

const env = { DEPLOY_TARGET: 'github' };

export default defineConfig({
  testDir: 'test/discovery',
  testMatch: '*.browser.ts',
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  // In CI the github reporter turns each failure into an annotation, readable through the API without a login.
  reporter: [process.env.CI ? ['github'] : ['list'], ['json', { outputFile: 'test-results/discovery.json' }]],
  projects,
  webServer: remote
    ? undefined
    : [
        { command: 'npx vite preview --bypass-lock', port: 4173, env: { ...env, PORT: '4173' }, reuseExistingServer: false },
        { command: 'npx vite preview --bypass-lock', port: 4174, env: { ...env, PORT: '4174', COI: '1' }, reuseExistingServer: false },
      ],
});
