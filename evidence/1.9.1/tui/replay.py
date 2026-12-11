import os,pty,select,signal,time,json,hashlib,tempfile,subprocess,fcntl,termios,struct
from pathlib import Path
repo=Path('/Users/xiong/work.localized/owner-project/pi-dev-workflow')
out=repo/'evidence/1.9.1/tui';out.mkdir(exist_ok=True)
root=Path(tempfile.mkdtemp(prefix='pdw-191-tui-',dir='/private/tmp'))
project=root/'project';project.mkdir();agent=root/'agent';agent.mkdir();home=root/'home';home.mkdir()
(project/'app.txt').write_text('old\n');(project/'gate.mjs').write_text('process.exit(0);\n')
for args in [['init','-q','--template='],['add','app.txt','gate.mjs'],['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','commit','-qm','baseline']]:subprocess.run(['git']+args,cwd=project,check=True)
config=root/'config.json';config.write_text(json.dumps({'allowProviders':['fixture'],'autopilot':{'scopes':{str(project):{'files':['app.txt']}}},'gates':{str(project):[{'name':'Gate','argv':[subprocess.check_output(['which','node']).decode().strip(),'gate.mjs']}]}}))
binary='/private/tmp/pdw-pi-node-1.8.0.BCJ2Vv/node_modules/.bin/pi'
env={'PATH':str(Path(subprocess.check_output(['which','node']).decode().strip()).parent)+':/usr/bin:/bin','HOME':str(home),'PI_CODING_AGENT_DIR':str(agent),'PI_OFFLINE':'1','PI_DEV_WORKFLOW_CONFIG':str(config),'PI_DEV_WORKFLOW_STATE_DIR':str(root/'state'),'TERM':'xterm-256color','COLORTERM':'truecolor','LANG':'en_US.UTF-8'}
argv=[binary,'--offline','--approve','--no-extensions','--no-skills','--no-context-files','-e',str(repo/'extensions/index.ts'),'-e',str(repo/'scripts/fixtures/provider.ts'),'--provider','fixture','--model','reviewer']
pid,fd=pty.fork()
if pid==0:
 os.chdir(project);os.execve(binary,argv,env)
fcntl.ioctl(fd,termios.TIOCSWINSZ,struct.pack('HHHH',40,120,0,0))
raw=bytearray();sent=False;declined=False;start=time.monotonic();taskpath=root/'state'/hashlib.sha256(str(project).encode()).hexdigest()/'current.json'
try:
 while time.monotonic()-start<25:
  r,_,_=select.select([fd],[],[],.1)
  if r:
   try: data=os.read(fd,65536)
   except OSError:break
   raw.extend(data)
  if not sent and time.monotonic()-start>2:
   os.write(fd,b'/dev --guided --single Update widget source\r');sent=True
  if not declined and '确认需求' in raw.decode(errors='replace'):
   os.write(fd,b'\x1b');declined=True
  if declined and taskpath.exists():
   task=json.loads(taskpath.read_text())
   if task.get('automation',{}).get('paused'):break
 task=json.loads(taskpath.read_text()) if taskpath.exists() else None
 (out/'terminal.raw').write_bytes(raw)
 (out/'task.json').write_text(json.dumps(task,ensure_ascii=False,indent=2))
 passed=bool(declined and task and task['phase']=='requirements' and task.get('automation',{}).get('paused') and (project/'app.txt').read_text()=='old\n')
 receipt={'measurement':'real-native-node-tui-deterministic-provider','command':argv,'declinedBy':'Escape via PTY','status':'passed' if passed else 'failed','taskPhase':task.get('phase') if task else None,'externalRequests':0,'model':'fixture/reviewer','sourceUnchanged':(project/'app.txt').read_text()=='old\n'}
 (out/'receipt.json').write_text(json.dumps(receipt,ensure_ascii=False,indent=2)+'\n');print(json.dumps(receipt,ensure_ascii=False))
 if not passed:raise SystemExit(1)
finally:
 try:os.killpg(pid,signal.SIGTERM)
 except ProcessLookupError:pass
 os.waitpid(pid,0);os.close(fd)
 import shutil;shutil.rmtree(root)
