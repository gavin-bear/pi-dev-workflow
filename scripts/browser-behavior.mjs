import { mkdir } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { observeBrowserBehavior } from '../extensions/regression.mjs';

const [chrome,file,name,artifacts,...extra]=process.argv.slice(2);
if (extra.length || artifacts && !isAbsolute(artifacts)) throw new Error('Usage: node browser-behavior.mjs /Chrome file.html "accessible name" [/new-artifact-directory]');
if (artifacts) await mkdir(artifacts,{mode:0o700});
const proof=await observeBrowserBehavior(process.cwd(),file,name,chrome,artifacts);
console.log(JSON.stringify(proof));
process.exitCode=proof.exitCode;
