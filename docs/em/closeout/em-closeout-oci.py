#!/usr/bin/env python3
"""Verify the frozen EM-2 OCI archives and export an AMD64 Docker-load archive."""
import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import tarfile
import tempfile
import zipfile

ARTIFACT = "732d3a04afe39faa81158a17f0adbbe165ed31df1e3763767ab85a6484781bd6"
INDEX = "sha256:e8f94b12c7df70d5bfe47acaa4935ef3547716b2bbadcb735024a11abdd816a7"
MANIFESTS = {
    "amd64": "sha256:16b4093f4090432899b6b0da9ee019d9ab7912f9b2879eea940b44b7669f61b9",
    "arm64": "sha256:c02dd51f3492e5c5df627ebc334ffde3c0e7bcbac5b6669d3151fdda04ae36c3",
}
COMMIT = "3e5d0c14582b9da3803ac3fdb7afeb42ab69c0dd"
TREE = "997d458e5fbbd4509cfcf9acbca64beda32afaf4"
DOCKER_TAG = "dns-query-ui-em:closeout-47539103926"
IMAGE_TYPE = "application/vnd.oci.image.manifest.v1+json"
INDEX_TYPE = "application/vnd.oci.image.index.v1+json"
PREDICATES = {"https://spdx.dev/Document", "https://slsa.dev/provenance/v1"}

def require(value, message):
    if not value:
        raise ValueError(message)

def hash_stream(stream):
    digest = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        digest.update(block)
    return digest.hexdigest()

def hash_file(path):
    with path.open("rb") as stream:
        return hash_stream(stream)

def hash_bytes(value):
    return "sha256:" + hashlib.sha256(value).hexdigest()

class Layout:
    def __init__(self, archive):
        self.archive = archive
        self.members = {}
        self.checked = set()
        for member in archive:
            if member.isdir():
                continue
            name = member.name.removeprefix("./")
            require(member.isfile() and name not in self.members, "Unsafe or duplicate OCI member")
            require(name in ("index.json", "oci-layout", "image-identity.json") or
                    re.fullmatch(r"blobs/sha256/[0-9a-f]{64}", name), "Unexpected OCI member")
            self.members[name] = member
        require(json.loads(self.read("oci-layout")) == {"imageLayoutVersion": "1.0.0"}, "Invalid OCI layout")

    def read(self, name):
        with self.archive.extractfile(self.members[name]) as stream:
            return stream.read()

    def blob(self, descriptor, data=False):
        digest = descriptor["digest"]
        require(re.fullmatch(r"sha256:[0-9a-f]{64}", digest), "Invalid descriptor digest")
        name = "blobs/sha256/" + digest.split(":")[1]
        member = self.members[name]
        require(descriptor["size"] == member.size, "Descriptor size differs")
        if name not in self.checked:
            with self.archive.extractfile(member) as stream:
                require("sha256:" + hash_stream(stream) == digest, "Descriptor digest differs")
            self.checked.add(name)
        return self.read(name) if data else member

    def descriptors(self, index, depth=0):
        require(depth < 4 and index["schemaVersion"] == 2, "Unsupported descriptor index")
        for descriptor in index["manifests"]:
            if descriptor["mediaType"] == INDEX_TYPE:
                yield from self.descriptors(json.loads(self.blob(descriptor, True)), depth + 1)
            else:
                require(descriptor["mediaType"] == IMAGE_TYPE, "Unexpected image descriptor")
                yield descriptor

    def inspect(self, pinned_index):
        raw_index = self.read("index.json")
        if pinned_index:
            require(hash_bytes(raw_index) == INDEX, "Index digest differs")
        descriptors = list(self.descriptors(json.loads(raw_index)))
        require(len({entry["digest"] for entry in descriptors}) == len(descriptors), "Duplicate leaf descriptor")
        images, attestations = {}, {}
        for entry in descriptors:
            platform = (entry["platform"]["os"], entry["platform"]["architecture"])
            manifest = json.loads(self.blob(entry, True))
            require(manifest["schemaVersion"] == 2 and manifest.get("mediaType", IMAGE_TYPE) == IMAGE_TYPE,
                    "Invalid image manifest")
            config = json.loads(self.blob(manifest["config"], True))
            require(manifest["layers"], "Manifest has no layers")
            if platform == ("unknown", "unknown"):
                annotation = entry.get("annotations", {})
                require(annotation.get("vnd.docker.reference.type") == "attestation-manifest", "Invalid attestation role")
                subject = annotation["vnd.docker.reference.digest"]
                require(subject not in attestations, "Duplicate attestation")
                statements = {}
                for layer in manifest["layers"]:
                    statement = json.loads(self.blob(layer, True))
                    kind = statement["predicateType"]
                    require(kind in PREDICATES and kind not in statements, "Unexpected predicate")
                    require(layer["mediaType"] == "application/vnd.in-toto+json" and
                            layer.get("annotations", {}).get("in-toto.io/predicate-type") == kind,
                            "Attestation descriptor type mismatch")
                    subjects = statement["subject"]
                    require(len(subjects) == 1 and subjects[0]["digest"]["sha256"] == subject.split(":")[1],
                            "Attestation subject mismatch")
                    statements[kind] = statement["predicate"]
                require(set(statements) == PREDICATES, "Missing SBOM or provenance")
                attestations[subject] = (entry["digest"], statements)
            else:
                os_name, arch = platform
                require(os_name == "linux" and arch in MANIFESTS and arch not in images and
                        entry["digest"] == MANIFESTS[arch], "Unapproved runtime platform")
                require(config["os"] == os_name and config["architecture"] == arch, "Image config platform differs")
                labels = config["config"]["Labels"]
                require(labels["org.opencontainers.image.revision"] == COMMIT and
                        labels["io.dns-query-ui.source.tree"] == TREE and
                        labels["org.opencontainers.image.source"] == "https://github.com/wstxwd007/dns-query-ui" and
                        labels["org.opencontainers.image.version"] == "4.11.28" and
                        labels["io.dns-query-ui.build.revision"] == "r41128-ca0734cc0219" and
                        labels["io.dns-query-ui.ui.revision"] == "ca0734cc0219" and
                        labels["io.dns-query-ui.ui.sha256"] ==
                        "6dba179fba689e6e2be91fdf8d348d4c763e32e50e53a9fe2923fafab4bf2e46",
                        "Image source, UI or version labels differ")
                diff_ids = config["rootfs"]["diff_ids"]
                require(len(diff_ids) == len(manifest["layers"]), "Layer/diff ID count differs")
                for layer, diff_id in zip(manifest["layers"], diff_ids):
                    member = self.blob(layer)
                    require(layer["mediaType"] == "application/vnd.oci.image.layer.v1.tar+gzip", "Unexpected layer compression")
                    with self.archive.extractfile(member) as stream, gzip.GzipFile(fileobj=stream) as content:
                        require("sha256:" + hash_stream(content) == diff_id, "Uncompressed layer diff ID differs")
                images[arch] = (manifest, labels, diff_ids)
        require(bool(images) and (not pinned_index or set(images) == set(MANIFESTS)) and
                set(attestations) == {MANIFESTS[arch] for arch in images}, "Platform/attestation set differs")
        result = {}
        for arch, (manifest, labels, diff_ids) in images.items():
            attestation, statements = attestations[MANIFESTS[arch]]
            spdx = statements["https://spdx.dev/Document"]
            provenance = statements["https://slsa.dev/provenance/v1"]
            result[arch] = {
                "manifest": MANIFESTS[arch], "configId": manifest["config"]["digest"],
                "layers": [layer["digest"] for layer in manifest["layers"]], "diffIds": diff_ids,
                "attestation": attestation, "sbomPackages": len(spdx["packages"]),
                "builderId": provenance["runDetails"]["builder"]["id"],
                "buildType": provenance["buildDefinition"]["buildType"],
                "resolvedDependencies": provenance["buildDefinition"].get("resolvedDependencies", []),
                "baseManifest": labels["org.opencontainers.image.base.digest"],
            }
        return result, images

    def docker_archive(self, manifest, destination):
        config = manifest["config"]["digest"].split(":")[1] + ".json"
        layers = ["layers/%d.tar.gz" % number for number in range(len(manifest["layers"]))]
        def add(archive, name, stream, size):
            member = tarfile.TarInfo(name)
            member.size = size
            archive.addfile(member, stream)
        created = False
        try:
            with destination.open("xb") as file:
                created = True
                with tarfile.open(fileobj=file, mode="w") as archive:
                    raw = self.blob(manifest["config"], True)
                    add(archive, config, io.BytesIO(raw), len(raw))
                    for name, layer in zip(layers, manifest["layers"]):
                        entry = self.blob(layer)
                        with self.archive.extractfile(entry) as stream:
                            add(archive, name, stream, entry.size)
                    raw = json.dumps([{"Config": config, "RepoTags": [DOCKER_TAG], "Layers": layers}]).encode()
                    add(archive, "manifest.json", io.BytesIO(raw), len(raw))
        except BaseException:
            if created:
                destination.unlink()
            raise

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--native-tar", choices=MANIFESTS,
                        help="Verify a platform OCI tar extracted from its separately checked artifact")
    parser.add_argument("--docker-archive", type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    if args.native_tar:
        require(not args.docker_archive, "Docker conversion requires the pinned complete artifact")
        with tarfile.open(args.source, "r:") as archive:
            result, _ = Layout(archive).inspect(False)
        require(set(result) == {args.native_tar}, "Incorrect standalone artifact platform")
        print(json.dumps(result, indent=2))
        return
    require(hash_file(args.source) == ARTIFACT, "GitHub artifact ZIP SHA256 differs")
    scratch = args.docker_archive.resolve().parent if args.docker_archive else args.source.resolve().parent
    with tempfile.TemporaryDirectory(dir=scratch) as temp:
        tar_path = Path(temp) / "index.oci.tar"
        with zipfile.ZipFile(args.source) as bundle:
            require(bundle.namelist() == ["em-index.oci.tar"], "Unexpected GitHub artifact layout")
            with bundle.open("em-index.oci.tar") as stream, tar_path.open("xb") as file:
                shutil.copyfileobj(stream, file)
        with tarfile.open(tar_path, "r:") as archive:
            layout = Layout(archive)
            result, images = layout.inspect(True)
            if args.docker_archive:
                layout.docker_archive(images["amd64"][0], args.docker_archive)
    print(json.dumps({"index": INDEX, "platforms": result,
                      "dockerArchiveSha256": hash_file(args.docker_archive) if args.docker_archive else None}, indent=2))

if __name__ == "__main__":
    main()
