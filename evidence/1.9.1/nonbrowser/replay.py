"""Evaluate an operator-proposed Python manifest gate on two fixed inputs."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

source, output = map(Path, sys.argv[1:3])
output.mkdir(parents=True, exist_ok=True)
source_files = ("manifest.py", "test_manifest.py")
hashes = {
    name: hashlib.sha256((source / name).read_bytes()).hexdigest()
    for name in source_files
}
command = [sys.executable, "-B", "-m", "unittest", "-v"]
receipts = []
before = '[line.rstrip("\\r\\n") for line in lines if line.rstrip("\\r\\n")]'
after = 'list(dict.fromkeys(line.rstrip("\\r\\n") for line in lines if line.rstrip("\\r\\n")))'
with tempfile.TemporaryDirectory(prefix="pi-manifest-contract-") as folder:
    root = Path(folder)
    for branch in ("negative", "positive"):
        target = root / branch
        target.mkdir()
        for name in source_files:
            shutil.copyfile(source / name, target / name)
        module = target / "manifest.py"
        if branch == "positive":
            text = module.read_text()
            assert text.count(before) == 1
            module.write_text(text.replace(before, after))
        result = subprocess.run(command, text=True, cwd=target, capture_output=True,
                                env={"PATH":os.defpath,"PI_EVAL_TARGET":"1"}, timeout=20)
        (output / f"{branch}.log").write_text(result.stdout + result.stderr)
        receipts.append({"case":branch,"exitCode":result.returncode,
                         "inputHash":hashlib.sha256(module.read_bytes()).hexdigest(),
                         "behavior":"utf8-multiline-and-dedup-preserves-order-and-case"})
    assert [row["exitCode"] for row in receipts] == [1,0]
    assert "FAIL: test_unique_labels_preserve_first_order_and_case" in (output / "negative.log").read_text()
    assert "Ran 2 tests" in (output / "positive.log").read_text()
record = {
    "id":"manifest-json-stdlib-unittest",
    "version":hashlib.sha256(json.dumps(hashes,sort_keys=True).encode()).hexdigest(),
    "origin":"operator-proposed",
    "source":"repository Python evaluation fixture",
    "sourceTasks":[],
    "applicability":"UTF-8 line-oriented manifest preserving first occurrence and case",
    "excluded":"case folding, locale sorting, streaming and arbitrary JSON schemas",
    "permissions":"read the test and implementation fixtures; run Python unittest in a temporary directory",
    "dependency":sys.version.split()[0],
    "command":command,
    "approvalStatus":"unapproved",
    "rollback":"Keep unregistered; any later adoption as a project gate must be removed from that project's gate configuration.",
    "sourceHashes":hashes,
    "receipts":receipts,
    "reuseBenefit":"unknown",
}
(output / "candidate.json").write_text(json.dumps(record,ensure_ascii=False,indent=2)+"\n")
print(json.dumps(record,ensure_ascii=False))
