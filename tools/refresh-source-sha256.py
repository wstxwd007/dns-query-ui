#!/usr/bin/env python3
"""Regenerate SOURCE-SHA256SUMS from the *staged Git index*, never a stale patch.

Run `git add -A` first; then `python tools/refresh-source-sha256.py`,
then `git add SOURCE-SHA256SUMS`.
"""
import hashlib
from pathlib import Path
import subprocess

names=subprocess.check_output(['git','ls-files','--cached','-z']).split(b'\0')
entries=[]
for raw in names:
    if not raw or raw == b'SOURCE-SHA256SUMS':continue
    name=raw.decode('utf8')
    data=subprocess.check_output(['git','show',':'+name])
    entries.append((name,hashlib.sha256(data).hexdigest()))
if len(entries)<50:raise SystemExit('Refuse partial repository index')
Path('SOURCE-SHA256SUMS').write_bytes(''.join(f'{h}  {n}\n' for n,h in sorted(entries)).encode('utf8'))
print('SOURCE_SHA256_REGENERATED',len(entries))
