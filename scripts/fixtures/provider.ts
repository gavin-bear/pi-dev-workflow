import { appendFileSync, readFileSync } from 'node:fs';
import { createAssistantMessageEventStream, getCurrentSystemPrompt, getCurrentTools } from '@earendil-works/pi-ai';

import { backend, frontend, javaFile, pageFile } from '../../evaluation/specialties.mjs';
import { knowledgeText, scenarios } from '../../evaluation/scenarios.mjs';

function textboxReference(output) {
  const start=output.indexOf('{"snapshot":');
  if (start===-1) return undefined;
  const find=nodes=>{
    for (const node of nodes) {
      if (typeof node==='string') continue;
      if (node.role==='textbox' && node.name==='Todo item') return node.ref;
      const nested=find(node.children ?? []);
      if (nested) return nested;
    }
  };
  return find(JSON.parse(output.slice(start)).snapshot);
}

export default function fixture(pi) {
  pi.registerProvider('fixture', {
    baseUrl: 'http://127.0.0.1:1',
    apiKey: 'local-test-marker',
    api: 'fixture-api',
    models: ['reviewer', 'second', 'fails', 'over-budget-block', 'learner'].map(id => ({
      id, name: 'Deterministic ' + id, reasoning: false, input: ['text'],
      cost: { input: process.env.PI_DEV_FIXTURE_BUDGET_PRICING === '1' || ['over-budget-block','learner'].includes(id) ? 1 : 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 32000, maxTokens: 4096
    })),
    streamSimple(model, context, streamOptions = {}) {
      const stream = createAssistantMessageEventStream();
      const tools = getCurrentTools(context.messages);
      const results = context.messages.filter(message => message.role === 'toolResult');
      const prompt = context.messages.findLast(message => message.role === 'user')?.content;
      const promptText = typeof prompt === 'string' ? prompt : prompt?.[0]?.text;
      let input;
      try { input = JSON.parse(promptText); } catch { input = {}; }
      const call = (name, args, id) => ({ type: 'toolCall', id, name, arguments: args });
      if (input.jobId && process.env.PI_DEV_FIXTURE_STOP_WORKER === '1') process.exit(87);
      let content;
      const expected = process.env.PI_DEV_FIXTURE_PONYTAIL;
      if (expected && (input.phase || Array.isArray(input.reviewRanges))) {
        const prompt = getCurrentSystemPrompt(context.messages);
        const count = (prompt.match(/Engineering Policy · Ponytail/g) ?? []).length;
        const security = input.focus?.includes('独立安全审查');
        if (count !== (expected === 'on' && !security ? 1 : 0)) throw new Error('Unexpected Ponytail policy in actual Provider request');
        if (expected === 'on' && input.phase === 'design' && !prompt.includes('ultra · architect')) throw new Error('Architect policy missing');
        if (expected === 'on' && input.phase === 'development' && !prompt.includes('full · implementer')) throw new Error('Implementer policy missing');
        if (Array.isArray(input.reviewRanges)) {
          const reviewSkill = (input.skills ?? []).filter(skill => skill.name === 'ponytail-review');
          if (reviewSkill.length !== (expected === 'on' && !security ? 1 : 0)) throw new Error('Unexpected review rubric count');
        }
      }
      if (input.phase === 'development' && input.task === 'Update widget source' && input.recentFailure?.length) {
        const failure = input.recentFailure[0];
        if (failure.exitCode !== 7 || failure.diagnostic?.error !== 'AssertionError' ||
            failure.diagnostic?.tests?.[0] !== 'preserves widget' ||
            failure.diagnostic?.locations?.[0] !== 'app.txt:1:1' || JSON.stringify(input).includes('fixture-never-send')) {
          throw new Error('Repair input must receive bounded diagnostic evidence only');
        }
      }
      if (input.task?.startsWith('Restore caption memory')) {
        const hasKnowledge = input.knowledge?.some(row=>row.excerpt === 'Caption memory uses the dedicated fixture helper.');
        if (input.phase && process.env.PI_DEV_FIXTURE_EXPECT_NOTE === '1' && !hasKnowledge) {
          throw new Error('Approved knowledge passage was not sent');
        }
        if (input.phase && process.env.PI_DEV_FIXTURE_EXPECT_NOTE === '0' && input.knowledge?.length) {
          throw new Error('Stale or unrelated knowledge was sent');
        }
        if (input.phase === 'development' && input.recentFailure?.length) {
          const names = (input.skills ?? []).map(skill=>skill.name);
          if (process.env.PI_DEV_FIXTURE_EXPECT_UPSTREAM === '1' &&
              names.filter(name=>name==='systematic-debugging').length!==(process.env.PI_DEV_FIXTURE_EXPECT_LEARNED==='1'?0:1)) throw new Error('Fixed upstream Skill missing or duplicated');
          const learned = names.filter(name=>name.startsWith('learned-'));
          const expected = process.env.PI_DEV_FIXTURE_EXPECT_LEARNED;
          if (expected === '1' && learned.length!==1 || expected === '0' && learned.length) throw new Error('Unexpected learned Skill in Provider input');
        }
      }
      const reference = process.env.PI_DEV_EVAL_REFERENCE;
      const scenario = reference ? JSON.parse(reference) : scenarios[process.env.PI_DEV_EVAL_CASE];
      const files = scenario ? Object.keys(scenario.edits) : [];
      const specialty = /^(?:Implement specialty (backend|frontend|fullstack))$/.exec(input.task ?? '')?.[1];
      if (input.jobId?.startsWith('specialty-') || specialty && input.phase==='development') {
        const page = input.jobId === 'specialty-page' || specialty==='frontend';
        const target = page ? pageFile : javaFile;
        const canUseBrowser=tools.some(tool=>tool.name==='explore_approved_page');
        const guidance=(input.skills ?? []).map(skill=>skill.name);
        if (canUseBrowser!==page || guidance.includes('playwright-cli')!==page ||
            !page && guidance.some(name=>['dev-ui','modern-web-guidance','impeccable','ui-ux-pro-max'].includes(name))) {
          throw new Error('Incorrect applied specialty tool or Skill scope');
        }
        const text=id=>results.find(row=>row.toolCallId===id)?.content?.at(0)?.text ?? '';
        const browse=(id,action,args={})=>call('explore_approved_page',{action,...args},id);
        if (!results.length) content=[call('read_review_file',{path:target},'specialty-read'),
          ...(page?[browse('browser-open','open',{file:target}),browse('browser-before','snapshot')]:[])];
        else if (page && !text('before-expect')) {
          const ref=textboxReference(text('browser-before'));
          if (!ref) throw new Error('No real textbox in the initial CLI snapshot');
          content=[browse('before-fill','fill',{target:ref,text:'Pi workflow regression item'}),
            browse('before-press','press',{key:'Enter'}),browse('before-expect','expect',{text:'Pi workflow regression item'})];
        } else if (!text('specialty-write')) {
          if (page && !text('before-expect').includes('Observed page mismatch')) throw new Error('No observed defect to repair');
          content=[call('write_worker_file',{path:target,content:page?frontend(true):backend(true)},'specialty-write')];
          if (page) content.push(browse('browser-reopen','open',{file:target}),browse('browser-after','snapshot'));
        } else if (page && !text('after-expect')) {
          const ref=textboxReference(text('browser-after'));
          if (!ref) throw new Error('No real textbox in the updated CLI snapshot');
          content=[browse('after-fill','fill',{target:ref,text:'Pi workflow regression item'}),
            browse('after-press','press',{key:'Enter'}),browse('after-expect','expect',{text:'Pi workflow regression item'}),
            browse('after-console','console'),browse('after-screenshot','screenshot')];
        } else {
          if (page && !text('after-expect').includes('Observed the expected text')) throw new Error('Browser result missing after the repair');
          content=[{type:'text',text:input.jobId?'Scoped deterministic fixture finished':
            JSON.stringify({implementation:'Updated the approved source and obtained targeted local evidence'})}];
        }
      } else if (specialty && input.phase) {
        const needsPage=specialty!=='backend';
        const outputs={
          requirements:{scope:input.task,criteria:['Required project behavior passes'],
            ...(needsPage?{browserGate:'UI behavior'}:{})},
          design:{design:'Retain the existing interfaces',rollback:'Restore Git baseline'},
          planning:{steps:['Inspect source and correct behavior','Run formal project tests']}
        };
        if (specialty==='fullstack' && input.phase==='planning') {
          if (!results.length) content=[javaFile,pageFile].map((path,index)=>call('read_review_file',{path},'specialty-plan-'+index));
          else outputs.planning.jobs=[javaFile,pageFile].map((path,index)=>({
            jobId:index?'specialty-page':'specialty-java',objective:'Correct '+path,dependencies:[],readFiles:[path],
            writeFiles:[path],createFiles:[],estimatedBudget:index?6:3,requiredCapabilities:[],
            acceptanceCriteria:[{description:'Validate actual project behavior',gate:index?'UI behavior':'Java service'}]
          }));
        }
        content ??= [{type:'text',text:JSON.stringify(outputs[input.phase])}];
      } else if (input.learningDraft) {
        content=[{type:'text',text:JSON.stringify({rootCause:null,fix:'Reuse the caption recovery output',conditions:['caption memory'],counterConditions:[]})}];
      } else if (input.healthProbe) {
        content=[{type:'text',text:'OK'}];
      } else if (scenario && input.jobId) {
        content = !results.length ? input.readFiles.map((path,i)=>call('read_review_file',{path},'eval-worker-read-'+i)) :
          results.length===input.readFiles.length ? input.files.map((path,i)=>call('write_worker_file',{path,content:scenario.edits[path]},'eval-worker-write-'+i)) :
          [{type:'text',text:'Fixture worker completed its scoped change'}];
      } else if (scenario && input.phase) {
        if (input.phase==='development' && input.recentFailure?.length && process.env.PI_DEV_EVAL_EXPECT_SKILL) {
          const injected=(input.skills ?? []).some(row=>row.name==='systematic-debugging');
          if (injected !== (process.env.PI_DEV_EVAL_EXPECT_SKILL==='1')) throw new Error('Unexpected debugging Skill payload');
        }
        if (process.env.PI_DEV_EVAL_EXPECT_NOTE) {
          const injected=(input.knowledge ?? []).some(row=>row.excerpt===knowledgeText);
          if (injected !== (process.env.PI_DEV_EVAL_EXPECT_NOTE==='1')) throw new Error('Unexpected knowledge payload');
        }
        const asParallel = scenario.independent && ['workflow','swarm','role-default','role-split','budget'].includes(process.env.PI_DEV_EVAL_ARM);
        const jobs = files.map((path,i)=>({jobId:'item-'+i,objective:'Update '+path,dependencies:[],readFiles:[path],
          writeFiles:[path],createFiles:[],requiredCapabilities:[],estimatedBudget:3,
          acceptanceCriteria:[{description:'Verify behavior in the fixed suite',gate:'Behavior'}]}));
        const base = {
          requirements:{ scope:input.task,criteria:['Pass the named behavior gate'],
            ...(scenario.browserGate ? {browserGate:scenario.browserGate} : {}) },
          design:{design:'Change the existing project source',rollback:'Restore the baseline Git version' },
          planning:{steps:['Read the scoped source and implement the behavior','Run the approved behavioral assertions'] },
          development:{implementation:'Updated the approved files through the guarded tool'}
        };
        if (input.phase==='planning' && asParallel && !results.length ||
            input.phase==='development' && !results.length) {
          content=files.map((path,i)=>call('read_review_file',{path},'eval-read-'+i));
        } else if (input.phase==='development' && results.length===files.length) {
          content=files.map((path,i)=>call('write_worker_file',{path,content:scenario.redo && !input.recentFailure?.length ?
            'export const slug = (text: string) => text.toLowerCase().replace(/ +/g,"-");\n' : scenario.edits[path]},'eval-write-'+i));
        } else {
          if (asParallel && input.phase==='planning') base.planning.jobs=jobs;
          const output=input.phase==='brief' ? {assessment:{complexity:files.length>1?'complex':'small',
            escalate:files.length>1, affectedFiles:files, dependencies:[]}, requirements:base.requirements,design:base.design,
            planning:base.planning} : base[input.phase];
          content=[{type:'text',text:JSON.stringify(output)}];
        }
      } else if (scenario && process.env.PI_DEV_EVAL_ARM==='plain' && !Array.isArray(input.reviewRanges)) {
        content = !results.length ? files.map((path,i)=>call('read',{path},'eval-plain-read-'+i)) :
          results.length===files.length ? files.map((path,i)=>call('write',{path,content:scenario.edits[path]},'eval-plain-write-'+i)) :
          [{type:'text',text:'Fixture complete'}];
      } else if (input.phase) {
        const path = input.task === 'Update fixture caption' ? 'reuse.mjs' : input.approvedFiles.find(file => file === 'app.txt') ?? input.approvedFiles[0];
        const adaptivePlan = input.task.startsWith('Implement fixture pair') && (!input.task.endsWith('adaptive') || input.reason);
        if (input.task.endsWith('adaptive') && input.phase === 'development' && !input.revisedPlan) {
          content = [{type:'text',text:JSON.stringify({reassess:'independent-work'})}];
        } else if (input.phase === 'planning' && adaptivePlan && !results.length) {
          content = ['app.txt','extra.txt'].map((path,i)=>call('read_review_file',{path},'plan-'+i));
        } else if (input.phase === 'planning' && adaptivePlan) {
          const jobs = ['app.txt','extra.txt'].map((path,i)=>({
            jobId:'job'+i,objective:'Update '+path,dependencies:[],readFiles:[path],writeFiles:[path],createFiles:[],
            acceptanceCriteria:[{description:'Check the new file contents',path,contains:'new swarm '+path+'\n'}],requiredCapabilities:[i?'secondary':'primary'],estimatedBudget:3
          }));
          if (input.task.endsWith('swarm')) for (const job of jobs) {
            job.acceptanceCriteria.push({description:'Run the integration behavior check',gate:'Integrated pair'});
          }
          if (input.task.endsWith('create') || input.task.endsWith('partial')) {
            jobs[1].createFiles=['new.txt'];
            jobs[1].acceptanceCriteria.push({description:'Check the required additional file',path:'new.txt',contains:'new swarm new.txt\n'});
            if (input.task.endsWith('partial')) jobs[1].objective += ' partial-fixture';
          }
          if (input.task.endsWith('chain')) { jobs[1].dependencies=['job0']; jobs[1].readFiles.push('app.txt'); jobs.reverse(); }
          content = [{type:'text',text:JSON.stringify({steps:['Implement scoped changes','Verify both outputs'],jobs})}];
        } else if (input.task==='Explore browser stop' && input.phase==='development' && !results.length) {
          content = [call('explore_approved_page',{action:'open',route:'/hold'},'browser-held-navigation')];
        } else if (input.phase === 'development' && !results.length) {
          content = [call('read_review_file', { path }, 'auto-read')];
        } else if (input.phase === 'development' && results.length === 1) {
          content = [call('write_worker_file', { path, content: input.task === 'Exercise proposed content guard' ? 'DROP TABLE accounts;\n' : input.task === 'Update fixture caption'
            ? "import { caption } from './shared.mjs';\nexport const button = caption('Continue');\n" : input.task.includes('authentication') ? 'auth updated\n' : input.recentFailure?.length ? 'auto repaired\n' : 'auto updated\n' }, 'auto-write')];
        } else {
          const outputs = {
            requirements: { scope: 'Update the approved widget file', criteria: ['Widget source has the requested content'],
              ...(input.task==='Exercise browser interaction gate' ? {browserGate:'Browser behavior'} : {}) }, 
            design: { design: 'Change only the approved source file', rollback: 'Operator can restore the baseline commit' },
            planning: { steps: ['Read and update the widget source', 'Run configured gates and independent review'] },
            development: { implementation: 'Changed the approved widget source using the file tool' }
          };
          const phaseOutput = input.phase === 'brief' ? {
            assessment: {complexity:'small',escalate:false,affectedFiles:[path],dependencies:[]}, requirements: outputs.requirements, design: outputs.design, planning: outputs.planning
          } : outputs[input.phase];
          content = [{ type: 'text', text: JSON.stringify(phaseOutput) }];
        }
      } else if (Array.isArray(input.reviewRanges)) {
        const pending = input.reviewRanges.filter((_range, i) => !results.some(row => row.toolCallId === 'review-' + i));
        content = pending.length ? pending.map(range => call('read_review_file',
          { path: range.path, offset: range.offset, length: range.length }, 'review-' + input.reviewRanges.indexOf(range))) :
          [{ type: 'text', text: results.some(row => row.isError) || (model.id === 'over-budget-block' || input.jobEvidence?.length && process.env.PI_DEV_FIXTURE_BLOCK_INTEGRATION === '1') ? 'BLOCK 受限读取失败' : 'PASS 已用受限读取工具验证变更；确定性夹具不代表真实模型语义审查' }];
      } else if (tools.some(tool => tool.name === 'write_worker_file')) {
        if (input.jobId && !results.length) content = input.readFiles.map((path,i)=>call('read_review_file',{path},'worker-read-'+i));
        else if (!results.some(row=>row.toolCallId.startsWith('swarm-write'))) {
          content = input.files.filter(path => !(input.objective?.endsWith('partial-fixture') && path === 'new.txt')).map((path,i)=>call('write_worker_file',{path,content:'new swarm '+path+'\n'},'swarm-write-'+i));
        } else content = [{ type:'text',text:'已修改合成测试项目' }];
      } else if (promptText?.includes('Exercise fixture tool approvals')) {
        content = results.length ? [{ type: 'text', text: 'Checked fixture tool responses' }] : [
          call('bash', { command: 'printf fixture > shell-marker.txt' }, 'manual-shell'),
          call('write', { path: '@config\u00a0alias.txt', content: 'updated fixture rules\n' }, 'manual-alias')
        ];
      } else {
        content = results.length ? [{ type: 'text', text: '已修改合成测试项目' }] :
          [call('write', { path: 'app.txt', content: 'new\n' }, 'main-write')];
      }
      const charge = model.id === 'over-budget-block' ? 5 : 0;
      const output = {
        role: 'assistant', api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(),
        usage: { input: 12, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 17,
          cost: { input: charge, output: 0, cacheRead: 0, cacheWrite: 0, total: charge } },
        stopReason: content.some(part => part.type === 'toolCall') ? 'toolUse' : 'stop', content
      };
      const send=()=>{
        if (model.id === 'fails') {
          output.stopReason = 'error';
          output.errorMessage = 'synthetic provider unavailable';
          stream.push({ type: 'error', reason: 'error', error: output });
        } else {
          stream.push({ type: 'start', partial: output });
          stream.push({ type: 'done', reason: output.stopReason, message: output });
        }
        stream.end();
      };
      // Explicit offline host-test control; never delays ordinary fixture or real providers.
      const delayControl=process.env.PI_OFFLINE==='1' && process.env.PI_DEV_FIXTURE_WEB_DELAY;
      if (delayControl) {
        const held=readFileSync(delayControl,'utf8');
        const phase=Array.isArray(input.reviewRanges)?'review':input.phase;
        if (['requirements','development','review'].includes(held) && phase===held) {
          const record=state=>appendFileSync(delayControl+'.jsonl',JSON.stringify({phase,state,pid:process.pid,time:new Date().toISOString()})+'\n');
          record('started');
          const cancel=()=>{
            record('aborted');output.stopReason='aborted';
            stream.push({type:'error',reason:'aborted',error:output});stream.end();
          };
          if (streamOptions.signal?.aborted) cancel();
          else streamOptions.signal?.addEventListener('abort',cancel,{once:true});
          return stream;
        }
      }
      if (process.env.PI_DEV_FIXTURE_HERDR_LIVE==='1' && input.jobId && !results.length) setTimeout(send,700);
      else send();
      return stream;
    }
  });
}
