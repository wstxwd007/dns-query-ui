"""Publish one preverified candidate tag and verify registry bytes, with no stable tag writes."""
import hashlib
import importlib.util
import json
import sys
import tarfile
from pathlib import Path

base = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("registry", base / "registry-promote-r3.py")
registry = importlib.util.module_from_spec(spec)
spec.loader.exec_module(registry)
require = registry.need
tag = "v4.11.30-candidate"
stable = registry.PIN
pin = json.loads((base / "v41130-pin.json").read_bytes())
registry.PIN = pin["oci_index"]
registry.MANIFESTS = {arch: (row["manifest"], row["config"]) for arch,row in pin["platforms"].items()}

def publish(archive):
    with archive.open("rb") as stream:
        require(hashlib.file_digest(stream, "sha256").hexdigest() == pin["archive_sha256"], "Unexpected OCI archive")
    with tarfile.open(archive, "r:") as tar:
        index, manifests, contents, platforms, blob = registry.graph(tar)
        for arch, platform in platforms.items():
            labels = json.loads(blob(contents[platform["config"]]))["config"]["Labels"]
            require(labels["org.opencontainers.image.revision"] == pin["source_commit"], "Wrong revision")
            require(labels["io.dns-query-ui.candidate"] == tag, "Wrong candidate")
        remote = registry.Registry(True)
        previous = remote.manifest("latest")
        require(registry.sha(previous) == stable and remote.manifest("v4.11.28") == previous, "Stable identity changed")
        current = remote.manifest(tag, optional=True)
        require(current in (None, index), "Conflicting candidate tag")
        if current is None:
            for digest, descriptor in contents.items():
                remote.upload_blob(digest, blob(descriptor))
            for digest, raw in manifests.items():
                remote.upload_manifest(digest, raw, registry.IMAGE)
            require(remote.manifest(tag, optional=True) in (None, index), "Candidate changed during upload")
            remote.upload_manifest(tag, index, registry.INDEX)
        registry.verify(remote, tag, index, manifests, contents, download=True)
        require(remote.manifest(registry.PIN) == index, "Index digest mismatch")
        require(remote.manifest("latest") == previous and remote.manifest("v4.11.28") == previous, "Stable tag changed")
        print(json.dumps({"candidate":tag, "index":registry.PIN, "platforms":platforms, "verifiedBlobs":len(contents),
                          "latestBefore":stable, "latestAfter":registry.sha(previous)}, indent=2))

if __name__ == "__main__":
    publish(Path(sys.argv[1]))
