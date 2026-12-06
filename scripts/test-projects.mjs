import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [mvn,npm,python]=process.argv.slice(2);
if (![mvn,npm,python].every(value=>value && isAbsolute(value))) {
  throw new Error('Usage: node scripts/test-projects.mjs /mvn /npm /python3');
}
const tests = [
  {id:'spring',program:mvn,file:'src/main/java/example/CaptionApp.java',from:'return label;',to:'return label.strip();',
    counterexample:/expected:<APIReady> but was:/, passed:/Tests run: 2, Failures: 0, Errors: 0, Skipped: 0/},
  {id:'react',program:npm,file:'caption.ts',from:"value || 'Untitled'",to:"value.trim() || 'Untitled'",
    counterexample:/fail 1/,passed:/pass 2/},
  {id:'python',program:python,file:'manifest.py',from:'[line.rstrip("\\r\\n") for line in lines if line.rstrip("\\r\\n")]',
    to:'list(dict.fromkeys(line.rstrip("\\r\\n") for line in lines if line.rstrip("\\r\\n")))',
    counterexample:/FAIL: test_unique_labels/,passed:/Ran 2 tests[\s\S]*\nOK/}
];
const root=await realpath(await mkdtemp(join(tmpdir(),'pi-eval-projects-')));
const home=join(root,'home');
const env={PATH:dirname(process.execPath)+':/usr/bin:/bin',HOME:home,
  GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_AUTHOR_DATE:'2000-01-01T00:00:00Z',
  GIT_COMMITTER_DATE:'2000-01-01T00:00:00Z',...(process.env.JAVA_HOME?{JAVA_HOME:process.env.JAVA_HOME}:{})};
const exec=(program,args,cwd,extra={})=>spawnSync(program,args,{cwd,env:{...env,...extra},encoding:'utf8',timeout:180000,maxBuffer:1024*1024});
const git=(cwd,...args)=>{
  const result=exec('/usr/bin/git',['-c','user.name=Fixture','-c','user.email=test@example.invalid',...args],cwd);
  assert.equal(result.status,0,result.stderr);
  return result.stdout.trim();
};
const settings=join(root,'settings.xml');
try {
  await mkdir(home,{mode:0o700});
  await writeFile(settings,'<settings xmlns="http://maven.apache.org/SETTINGS/1.0.0"><mirrors><mirror><id>central-only</id><mirrorOf>*</mirrorOf><url>https://repo.maven.apache.org/maven2/</url></mirror></mirrors></settings>\n');
  for(const spec of tests){
    const repo=join(root,spec.id), control=repo+'-control', candidate=repo+'-candidate';
    await cp(fileURLToPath(new URL('../evaluation/projects/'+spec.id,import.meta.url)),repo,{recursive:true});
    git(repo,'init','-q','--object-format=sha1','-b','baseline');
    git(repo,'add','--all');
    git(repo,'commit','-qm','Evaluation '+spec.id+' baseline');
    const baseline=git(repo,'rev-parse','HEAD');
    git(repo,'worktree','add','-qb','control',control,baseline);
    git(repo,'worktree','add','-qb','candidate',candidate,baseline);
    assert.equal(git(control,'rev-parse','HEAD'),git(candidate,'rev-parse','HEAD'));
    const gate=spec.id==='spring' ? ['-B','-ntp','-s',settings,'-gs',settings,'-Dmaven.repo.local='+join(root,'m2'),'test'] :
      spec.id==='react' ? ['test'] : ['-m','unittest','-v'];
    for(const cwd of [control,candidate]) if(spec.id==='react'){
      const setup=exec(npm,['ci','--ignore-scripts','--no-audit','--no-fund','--cache',join(root,'npm-cache'),
        '--registry','https://registry.npmjs.org'],cwd);
      assert.equal(setup.status,0,setup.stderr);
    }
    const base=exec(spec.program,gate,control);
    assert.equal(base.status,0,base.stdout+base.stderr);
    const red=exec(spec.program,gate,control,{PI_EVAL_TARGET:'1'});
    assert.equal(red.status,1,red.stdout+red.stderr);
    assert.match(red.stdout+red.stderr,spec.counterexample);
    const target=join(candidate,spec.file);
    const source=await readFile(target,'utf8');
    assert.equal(source.split(spec.from).length,2);
    await writeFile(target,source.replace(spec.from,spec.to));
    const green=exec(spec.program,gate,candidate,{PI_EVAL_TARGET:'1'});
    assert.equal(green.status,0,green.stdout+green.stderr);
    assert.match(green.stdout+green.stderr,spec.passed);
    git(candidate,'add','--',spec.file);
    git(candidate,'commit','-qm','Reference change for the fixed target contract');
    console.log(JSON.stringify({project:spec.id,baseline,reference:git(candidate,'rev-parse','HEAD'),
      checks:{baseline:base.status,unmetTarget:red.status,satisfiedTarget:green.status}}));
    console.log([red.stdout,red.stderr,green.stdout,green.stderr].join('\n').trim());
  }
} finally {
  await rm(root,{recursive:true,force:true});
}
