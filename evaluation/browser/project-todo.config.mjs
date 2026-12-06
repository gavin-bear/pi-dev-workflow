import { join } from 'node:path';
export default {
  testDir:join(process.env.PUBLIC_PROJECT,'packages/e2e/tests'),
  outputDir:join(process.env.PUBLIC_PROJECT,'packages/e2e/test-results'),
  reporter:'line',
  workers:1,
  use:{
    baseURL:process.env.PUBLIC_ORIGIN,
    headless:true,
    launchOptions:{executablePath:process.env.PUBLIC_BROWSER},
    screenshot:'only-on-failure'
  },
};
