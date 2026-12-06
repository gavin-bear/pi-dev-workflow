import { execFile } from 'node:child_process';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const [binary, browserBinary, guideDir, address, heading, engine = 'chrome'] = process.argv.slice(2);
if (![binary, browserBinary, guideDir].every(path => path && isAbsolute(path)) || !address || ![7,8].includes(process.argv.length) || !['chrome','firefox'].includes(engine) ||
    !/^[\p{L}\p{N} .!?-]{3,100}$/u.test(heading ?? '')) {
  throw new Error('Usage: node browser-check.mjs /agent-browser /browser /skill-data http://127.0.0.1:PORT/path "Expected heading" [chrome|firefox]');
}
const url = new URL(address);
if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port ||
    url.username || url.password || url.search || url.hash) throw new Error('Only a loopback HTTP fixture is allowed');

const root = await mkdtemp('/tmp/pi-browser-');
const env = { HOME:root, PATH:dirname(binary)+':/usr/bin:/bin', TMPDIR:root,
  AGENT_BROWSER_SOCKET_DIR:root, AGENT_BROWSER_SKILLS_DIR:guideDir, AGENT_BROWSER_NO_VERSION_CHECK:'1', AGENT_BROWSER_AUTOSAVE_INTERVAL_MS:'0' };
const session = { env, cwd:root, timeout:15000, maxBuffer:65536 };
const cdp = process.env.PI_DEV_BROWSER_CDP;
if (cdp && (engine !== 'chrome' || !/^127\.0\.0\.1:[1-9][0-9]{3,4}$/.test(cdp) || Number(cdp.split(':')[1])>65535)) {
  throw new Error('Use a separate loopback Chrome DevTools endpoint');
}
const args = ['--session','pi-dev-check','--allowed-domains','127.0.0.1','--engine',engine,...(cdp ? ['--cdp','http://'+cdp] : ['--executable-path',browserBinary])];
const browser = (...command) => exec(binary,[...args,...command],session).then(result=>result.stdout.trim());
try {
  const version = await exec(binary,['--version'],session).then(result=>result.stdout.trim());
  if (version !== 'agent-browser 0.45.0') throw new Error('Unexpected Agent Browser version');
  const guide = await exec(binary,['skills','get','core'],session).then(result=>result.stdout);
  if (!guide.includes('agent-browser snapshot')) throw new Error('Agent Browser core usage guide unavailable');
  await browser('open',url.href);
  await browser('wait','h1');
  const text = await browser('get','text','h1');
  const current = await browser('get','url');
  if (current !== url.href || text !== heading) throw new Error('Loopback UI acceptance did not match expected URL and heading');
  await browser('click','#check');
  if (await browser('get','text','#result') !== 'Fixture verified') throw new Error('Fixture interaction did not produce the expected result');
  const consoleResult = JSON.parse(await browser('--json','console'));
  const errorsResult = JSON.parse(await browser('--json','errors'));
  const messages = consoleResult.data?.messages, errors = errorsResult.data?.errors;
  if (!consoleResult.success || !errorsResult.success || !Array.isArray(messages) ||
      !messages.some(row => row.text === 'fixture-clicked') ||
      messages.some(row => ['error','warning','warn'].includes(row.type ?? row.level)) ||
      !Array.isArray(errors) || errors.length) throw new Error('Fixture Console evidence missing or indicates an error');
  const image = join(root,'proof.png');
  await browser('screenshot',image);
  const png = await readFile(image);
  if (png.length < 64 || png.subarray(0,8).toString('hex') !== '89504e470d0a1a0a') throw new Error('Invalid screenshot');
  if (process.env.PI_DEV_BROWSER_SCREENSHOT) await writeFile(process.env.PI_DEV_BROWSER_SCREENSHOT,png,{flag:'wx'});
  console.log(JSON.stringify({ tool: 'agent-browser', version, engine, verified: ['loopback URL','visible heading','button result','console','PNG screenshot'] }));
} finally {
  await browser('close').catch(()=>{});
  await rm(root,{recursive:true,force:true});
}
