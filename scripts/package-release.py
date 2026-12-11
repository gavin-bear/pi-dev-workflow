"""Build source/evidence archives from the current reviewed tree without Git mutations."""
from pathlib import Path
import hashlib
import json
import subprocess
import zipfile

root = Path(__file__).resolve().parent.parent
version = json.loads((root / 'package.json').read_text())['version']
evidence = root / 'evidence' / version
dist = root / 'dist'
dist.mkdir(exist_ok=True)
prefix = 'pi-dev-workflow-' + version
sha = lambda data: hashlib.sha256(data).hexdigest()
paths = subprocess.check_output(['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], cwd=root).decode().split('\0')
files = sorted({p for p in paths if p and (root/p).is_file() and not (root/p).is_symlink()
                and not p.startswith(('evidence/', 'dist/', '.git/', '.idea/', '.pi/'))
                and '/node_modules/' not in '/'+p and p not in ('source-sha256.txt', 'release-manifest.json')})
files += ['evidence/'+version+'/'+p for p in ['REPORT.md','baseline.json','skill-audit.json','special-acceptance.json','INDEPENDENT-REVIEW.md']]
files += ['evidence/'+version+'/followup/'+p for p in ['REPORT.md','INDEPENDENT-REVIEW.md']]
# Offline RW checks must resolve the evidence paths declared by the shipped matrix.
for line in (root/'REAL-WORLD-REGRESSIONS.md').read_text().splitlines():
    if line.startswith('| RW-'):
        evidence_path=line.split('|')[-2].strip()
        if evidence_path.startswith('evidence/'):
            if not (root/evidence_path).is_file():
                raise RuntimeError('Missing contract evidence: '+evidence_path)
            files.append(evidence_path)
files += ['evidence/'+version+'/browser-followup/'+p for p in ['REPORT.md','INDEPENDENT-REVIEW.md']]
test_log=evidence/'browser-followup/logs/final-test.log'
files.append(str(test_log.relative_to(root)))
files = sorted(set(files))
rows = {p: sha((root/p).read_bytes()) for p in files}
manifest = {'version':version, 'sourceBaseline':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root).decode().strip(),
            'sourceSnapshot':'reviewed working-tree; no release commit or remote push',
            'sourceSnapshotSha256':sha(json.dumps(rows,sort_keys=True,separators=(',',':')).encode()),
            'sourceSnapshotFiles':len(files),'hashDefinition':'sourceSnapshotSha256 covers source files excluding generated manifests; source-sha256.txt covers release-manifest.json too',
            'testLogPath':str(test_log.relative_to(root)),
            'testLogSha256':sha(test_log.read_bytes()),'updatedDate':'2026-12-11 Asia/Shanghai',
            'externalModelRequests':0,'releaseStatus':'1.9.1-stage-delivery; 2.0 not accepted'}
(root/'release-manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n')
files.append('release-manifest.json')
checks=''.join(sha((root/p).read_bytes())+'  '+p+'\n' for p in sorted(files))
(root/'source-sha256.txt').write_text(checks)
files.append('source-sha256.txt')
(evidence/'source-sha256.txt').write_text(checks)
(evidence/'release-manifest.json').write_bytes((root/'release-manifest.json').read_bytes())
raw_files=sorted(p for p in evidence.rglob('*') if p.is_file() and p.name!='evidence-sha256.txt')
(evidence/'evidence-sha256.txt').write_text(''.join(sha(p.read_bytes())+'  '+str(p.relative_to(evidence))+'\n' for p in raw_files))

def archive(path, entries):
    with zipfile.ZipFile(path,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as target:
        for source,name in entries:
            info=zipfile.ZipInfo(name,(2026,12,11,0,0,0))
            info.compress_type=zipfile.ZIP_DEFLATED
            info.external_attr=(0o100755 if source.stat().st_mode&0o111 else 0o100644)<<16
            target.writestr(info,source.read_bytes())

source_zip=dist/(prefix+'.zip')
evidence_zip=dist/(prefix+'-evidence.zip')
archive(source_zip,[(root/p,prefix+'/'+p) for p in sorted(files)])
archive(evidence_zip,[(p,prefix+'/evidence/'+version+'/'+str(p.relative_to(evidence))) for p in sorted(evidence.rglob('*')) if p.is_file()])
(dist/'SHA256SUMS.txt').write_text(''.join(sha(p.read_bytes())+'  '+p.name+'\n' for p in [source_zip,evidence_zip]))
print(json.dumps({'source':str(source_zip),'evidence':str(evidence_zip),'sourceSnapshotSha256':manifest['sourceSnapshotSha256'],'files':len(files)},indent=2))
