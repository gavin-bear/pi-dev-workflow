import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { digest } from '../extensions/revision.mjs';
import { loadPhaseSkills, managedRegistry, manageSkill } from '../extensions/skill-registry.mjs';
import { deriveCandidate, knowledgeApproval, relevantKnowledge } from '../extensions/learning.mjs';

async function temp(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(),'pi-ecosystem-')));
  t.after(()=>rm(root,{recursive:true,force:true}));
  return root;
}

test('managed registry imports exact Git blobs, updates, rolls back, disables and restores safely', async t => {
  const root = await temp(t), checkout=join(root,'upstream'), directory=join(root,'project'), user=join(root,'user');
  await Promise.all([checkout,directory,user].map(path=>mkdir(path)));
  const git = (cwd,args) => execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']});
  git(checkout,['init','-q']);
  git(checkout,['remote','add','origin','https://github.com/fixture/skills.git']);
  const license='MIT License for the fixture\n';
  await writeFile(join(checkout,'LICENSE'),license);
  async function commit(version) {
    const body='---\nname: fixture-skill\ndescription: Bounded fixture guidance\n---\n\nVerified rule version '+version+'\n';
    await writeFile(join(checkout,'SKILL.md'),body);
    git(checkout,['add','LICENSE','SKILL.md']);
    git(checkout,['-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm',version]);
    return {repo:'fixture/skills',name:'fixture-skill',license:'MIT',commit:git(checkout,['rev-parse','HEAD']).trim(),
      path:'SKILL.md',kinds:['fix'],phases:['development'],exclusive:'fixture-design',commands:[],
      installLock:{files:{'SKILL.md':digest(body)},licensePath:'LICENSE',licenseHash:digest(license)}};
  }
  const first = await commit('1'), catalog={skills:{fixture:first}};
  const deps = {git,confirm:async()=>true};
  const action = (action,opts={})=>manageSkill(directory,catalog,{id:'fixture',action,checkout,...opts},deps);
  const result = await action('install');
  assert.equal(result.versions.length,1);
  assert.equal((await action('install')).history.length,1);
  assert.equal((await managedRegistry(catalog,user,'fix','development')).approved.length,0);
  const initial = await managedRegistry(catalog,directory,'fix','development');
  assert.equal(initial.approved[0].commit,first.commit);
  const loaded = await loadPhaseSkills('fix','development',{approved:[...initial.approved,...initial.approved],omitted:[]});
  assert.equal(loaded.loaded.filter(row=>row.name==='fixture-skill').length,1);
  assert.equal(loaded.omitted[0].reason,'exclusive-group');
  const second = await commit('2');
  await assert.rejects(action('update'), /固定 Git Commit/);
  catalog.skills.fixture={...second,installLock:{...second.installLock,licenseHash:'e'.repeat(64)}};
  await assert.rejects(action('update'), /内容与固定版本不符/);
  catalog.skills.fixture=second;
  assert.equal((await action('update')).versions.length,2);
  assert.equal((await managedRegistry(catalog,directory,'fix','development')).approved[0].commit,second.commit);
  const third = await commit('3');
  catalog.skills.fixture=third;
  const latest = await action('update');
  assert.equal(latest.versions.length,3);
  assert.equal((await action('rollback')).active.revision.split('.')[0],second.commit);
  const {active} = await action('rollback');
  await assert.rejects(action('rollback'), /没有更早/);
  await action('activate',{revision:latest.active.revision});
  assert.equal((await action('rollback')).active.revision.split('.')[0], second.commit);
  assert.equal((await action('rollback')).active.revision, active.revision);
  assert.equal(active.revision,result.active.revision);
  assert.equal((await managedRegistry(catalog,directory,'fix','development')).approved[0].commit,first.commit);
  await action('uninstall');
  assert.equal((await managedRegistry(catalog,directory,'fix','development')).approved.length,0);
  await action('restore');
  const installed = (await managedRegistry(catalog,directory,'fix','development')).approved[0];
  await writeFile(installed.path,(await readFile(installed.path,'utf8'))+'tampered\n');
  assert.equal((await managedRegistry(catalog,directory,'fix','development')).omitted[0].reason,'installed-integrity-failed');
});

test('vault retrieval pins the approved body, isolates projects and sends only matching passages', async t => {
  const first=await temp(t), second=await temp(t);
  const note='# ADR\n\nCaption budget uses the approved helper.\n\nUnrelated release plan.\n';
  await writeFile(join(first,'adr.md'),note);
  await writeFile(join(second,'adr.md'),note+'other project\n');
  const {record}=await knowledgeApproval(first,{file:'adr.md',kind:'adr',terms:['caption budget']});
  const hits = await relevantKnowledge(first,[record],'Fix caption budget');
  assert.deepEqual(hits.map(row=>row.excerpt),['Caption budget uses the approved helper.']);
  assert.equal(hits[0].version,record.version);
  assert.deepEqual(await relevantKnowledge(first,[record],'Fix caption budget',16),[]);
  assert.deepEqual(await relevantKnowledge(second,[],'Fix caption budget'),[]);
  assert.deepEqual(await relevantKnowledge(second,[record],'Fix caption budget'),[]);
  await writeFile(join(first,'adr.md'),note+'changed\n');
  assert.deepEqual(await relevantKnowledge(first,[record],'Fix caption budget'),[]);
  assert.deepEqual(await relevantKnowledge(first,[record],'Fix item cart'),[]);
});

test('repeated tool names without verified common intent produce no executable candidate', () => {
  const result=deriveCandidate({runs:[{rows:[{ok:true,name:'Test'}]}],verified:{commit:'base'},
    developmentRuns:Array.from({length:4},()=>({telemetry:{calls:{read:1,write:1}}}))});
  assert.equal(result.type,'note');
});

test('a disabled lifecycle preserves version objects but removes the managed Skill from scheduling', async t => {
  const {installedSkills}=await import('../extensions/skill-registry.mjs');
  const directory=await temp(t);
  const catalog={skills:{fixture:{kinds:['fix'],phases:['development']}}};
  const slot={active:{revision:'unused-for-inactive-scheduling'},versions:[],history:[],lifecycle:'deprecated'};
  await writeFile(join(directory,'skills-installed.json'),JSON.stringify({fixture:slot}));
  assert.deepEqual((await installedSkills(directory)).fixture,slot);
  assert.deepEqual(await managedRegistry(catalog,directory,'fix','development'),{approved:[],omitted:[]});
});
