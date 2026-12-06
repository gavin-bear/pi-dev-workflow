import { defineConfig } from '@playwright/test';
const executablePath=process.env.PI_DEV_BROWSER_BINARY;
export default defineConfig({
  testDir:'.',testMatch:'form.spec.mjs',workers:1,retries:0,timeout:15000,
  reporter:[['json',{outputFile:process.env.PI_DEV_BROWSER_JSON}]],
  outputDir:process.env.PI_DEV_BROWSER_OUTPUT,
  use:{browserName:'chromium',trace:'retain-on-failure',
    launchOptions:{executablePath,chromiumSandbox:true},serviceWorkers:'block'}
});
