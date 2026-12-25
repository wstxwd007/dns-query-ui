#!/usr/bin/env python3
"""Preview disposal of exact, inactive closeout intermediate copies."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys

def main():
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 em-qnap-cleanup.py CLOSEOUT_DIRECTORY")
    stated = Path(sys.argv[1])
    root = stated.resolve(strict=True)
    if (not root.is_dir() or stated.is_symlink() or
            not re.fullmatch(r"em-2-closeout\.[A-Za-z0-9]+", root.name)):
        raise SystemExit("Expected a physical em-2-closeout directory")
    status = root / "status.txt"
    if status.is_symlink() or not status.is_file():
        raise SystemExit("No physical closeout status")
    recorded = status.read_text().strip()
    if recorded not in ("QNAP_CLOSEOUT_FAILED", "EM_PASS J2_ROLLBACK_PASS",
                        "EM_PASS J2_ROLLBACK_PENDING_EXACT_IMAGE_ABSENT"):
        raise SystemExit("Closeout may still be running")
    ids = subprocess.check_output(["docker", "ps", "-aq"], text=True).split()
    running = json.loads(subprocess.check_output(["docker", "inspect", *ids], text=True)) if ids else []
    for item in running:
        for attachment in item.get("Mounts", []):
            if attachment.get("Type") == "bind":
                path = Path(attachment["Source"]).resolve()
                if root == path or root in path.parents or path in root.parents:
                    raise SystemExit("A local container still references this directory")
    for name in ("staged", "verified", "em-data", "amd64-load.tar"):
        path = root / name
        if not path.exists() and not path.is_symlink():
            continue
        if path.is_symlink() or path.resolve() != path or os.path.ismount(path):
            raise SystemExit("Unexpected symlink or mount in closeout")
        files = [path] if path.is_file() else list(path.rglob("*"))
        if any(item.is_symlink() or os.path.ismount(item) for item in files):
            raise SystemExit("Unexpected symlink or mount in closeout")
        size = sum(item.stat().st_size for item in files if item.is_file())
        print(json.dumps({"action":"DRY_RUN_ONLY","path":str(path),"logicalBytes":size},ensure_ascii=False))
    print("Preserved status and receipts. No files were removed.")

if __name__ == "__main__":
    main()
