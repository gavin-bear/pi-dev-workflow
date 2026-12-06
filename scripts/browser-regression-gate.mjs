import { runFormalBrowser } from '../extensions/regression.mjs';

try {
  const result=await runFormalBrowser(process.cwd(),process.argv);
  console.log(JSON.stringify(result));
  process.exitCode=result.exitCode;
} catch {
  console.error('Approved browser gate inputs unavailable or changed');
  process.exitCode=2;
}
