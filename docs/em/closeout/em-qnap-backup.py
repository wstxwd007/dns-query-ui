#!/usr/bin/env python3
"""Validate a private offline SHA256 inventory and stage a bounded data copy."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import sys
import tarfile

def require(condition, message):
    if not condition:
        raise ValueError(message)

def sha(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()

def safe_member(name):
    require("\\" not in name and not any(ord(char) < 32 for char in name), "Unsupported member name")
    member = PurePosixPath(name)
    require(not member.is_absolute() and ".." not in member.parts, "Unsafe backup member")
    return member

def anchor(path, root):
    require(path.is_file() and not path.is_symlink() and path.resolve() == path and root in path.parents,
            "Manifest references a nonphysical or out-of-scope file")
    return path

def checksums(root, checksum):
    checksum = anchor(checksum, root)
    require(checksum.stat().st_size < 32 * 1024 * 1024, "Checksum manifest too large")
    entries = {}
    for line in checksum.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        match = re.fullmatch(r"([0-9a-fA-F]{64}) [ *](.+)", line)
        require(match, "Expected GNU sha256sum syntax")
        value, name = match.groups()
        if name.startswith("/"):
            member = Path(name)
            if root not in member.parents:
                member = member.resolve()
        else:
            member = root.joinpath(*safe_member(name).parts)
        src = anchor(member, root)
        require(src not in entries and src != checksum, "Duplicate or circular checksum entry")
        entries[src] = value.lower()
    require(entries and all(sha(src) == digest for src, digest in entries.items()), "Backup checksum mismatch")
    return entries

def data_prefix(names):
    candidates = [name.parent for name in names if name.name == "settings.sqlite"
                  and name.parent / "dns-hot.duckdb" in names]
    require(len(candidates) == 1, "Expected one Schema 4111 data root with default DB names")
    return candidates[0]

def validate_names(names):
    require(not any(name.name.endswith(("-wal", "-shm", "-journal", ".wal")) for name in names),
            "Cold backup contains SQLite or DuckDB sidecars")

def available_on_disk(destination, size, max_bytes):
    required = 3 * size + 1024**3
    print(f"BACKUP_LOGICAL_GIB={size / 1024**3:.2f}", file=sys.stderr)
    print(f"REQUIRED_DISK_GIB={required / 1024**3:.2f}", file=sys.stderr)
    require(0 < size <= max_bytes, "Unpacked data exceeds byte budget")
    mount_entries = []
    for line in Path("/proc/self/mountinfo").read_text().splitlines():
        front, back = line.split(" - ", 1)
        raw = front.split()[4]
        mount = Path(re.sub(r"\\([0-7]{3})",lambda match:chr(int(match[1],8)),raw))
        if mount == destination.parent or mount in destination.parent.parents:
            mount_entries.append((len(mount.parts),back.split()[0]))
    require(mount_entries and max(mount_entries)[1] not in {"tmpfs","ramfs","devtmpfs","rootfs"},
            "Use a persistent filesystem for restored data")
    disk = os.statvfs(destination.parent)
    require(disk.f_bavail * disk.f_frsize >= required, "Insufficient room for staging, verified backup and test volume")

def copy_stream(stream, destination):
    destination.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with destination.open("xb") as out:
        shutil.copyfileobj(stream,out,1024*1024)
    require(destination.stat().st_nlink == 1, "Unexpected staged link")

def stage(root, checksum, dest, max_bytes):
    before = checksums(root, checksum)
    checksum_digest = sha(checksum)
    archives = [src for src in before if src.name.endswith((".tar.gz",".tgz",".tar"))]
    require(len(archives) <= 1, "Multiple backup archives. Supply the inventory for the chosen data archive.")
    if archives:
        with tarfile.open(archives[0],"r:*") as image:
            members = {}
            directories = set()
            logical_bytes = 0
            for member in image:
                require(len(members) + len(directories) < 100000, "Backup archive has too many entries")
                name = safe_member(member.name)
                require(name not in members and name not in directories, "Duplicate tar member")
                if member.isdir():
                    directories.add(name)
                else:
                    require(member.isfile() and not member.issparse(), "Links, devices and sparse tar entries are unsupported")
                    logical_bytes += member.size
                    require(logical_bytes <= max_bytes, "Archive entries exceed unpack budget")
                    members[name] = member
            prefix = data_prefix(members)
            files = {name:member for name,member in members.items() if prefix in name.parents}
            validate_names(files)
            size = sum(item.size for item in files.values())
            available_on_disk(dest,size,max_bytes)
            dest.mkdir(mode=0o700)
            for name, member in files.items():
                with image.extractfile(member) as stream:
                    copy_stream(stream,dest/name.relative_to(prefix))
            for directory in sorted(directories):
                if prefix in directory.parents:
                    (dest/directory.relative_to(prefix)).mkdir(mode=0o700,parents=True,exist_ok=True)
    else:
        prefix = data_prefix(before)
        files = {name:digest for name,digest in before.items() if prefix in name.parents}
        validate_names(files)
        present = set()
        for file in prefix.rglob("*"):
            require(not file.is_symlink(), "Symlink in backup data")
            if file.is_file() and file != checksum:
                present.add(file)
            else:
                require(file.is_dir() or file == checksum,"Unsupported data member")
        require(present == set(files), "Backup data contains unlisted files")
        size = sum(src.stat().st_size for src in files)
        available_on_disk(dest,size,max_bytes)
        dest.mkdir(mode=0o700)
        for name,digest in files.items():
            target=dest/name.relative_to(prefix)
            with name.open("rb") as stream:
                copy_stream(stream,target)
            require(sha(target)==digest, "Staged file checksum mismatch")
    require(sha(checksum)==checksum_digest and all(sha(src)==digest for src,digest in before.items()),
            "Original backup changed during read")
    (dest/"archive").mkdir(mode=0o700,exist_ok=True)
    return dict(state="SHA256_VERIFIED_AND_STAGED",backupFormat="tar" if archives else "files",
                bytes=size,requiredDiskBytes=3*size+1024**3,maxUnpackBytes=max_bytes,
                files=len(files),inventorySha256=checksum_digest)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("backup",type=Path)
    parser.add_argument("checksums",type=Path)
    parser.add_argument("output",type=Path)
    parser.add_argument("max_bytes",type=int)
    args=parser.parse_args()
    require(0 < args.max_bytes <= 128*1024**3, "Unpack budget must be between 1 byte and 128 GiB")
    os.umask(0o077)
    root=args.backup.resolve(strict=True)
    checksum=args.checksums.resolve(strict=True)
    destination=args.output.resolve()
    require(root not in destination.parents and destination not in root.parents and root != destination,
            "Never stage at or inside the backup")
    print(json.dumps(stage(root,checksum,destination,args.max_bytes)))

if __name__=="__main__":
    main()
