import { defineConfig } from '@playwright/test';

// Regression suite for page capture: the built extension clips fixture pages to a throwaway
// Snaffle server, then the tests check the saved copy. See e2e/README.md.
export default defineConfig({
  testDir: './tests',
  globalSetup: './support/global-setup.ts',
  // One browser with the extension, one server: run the clips one at a time.
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 10_000, toHaveScreenshot: { maxDiffPixelRatio: 0.01 } },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'report' }]],
  outputDir: 'results',
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFilePath}/{arg}{ext}',
});
