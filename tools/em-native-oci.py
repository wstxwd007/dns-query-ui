#!/usr/bin/env python3
"""Check native OCI content, materialize a verified layout, and rehearse promotion locally."""

# Adapted from SubtitleHub scripts/native-oci.py at 92ff9f94ee81593ce98289f944f0a7f0c6b347f5.
# The original MIT copyright and terms are in em-native-oci.LICENSE.

import argparse
import hashlib
import json
import pathlib
import re
import shutil
import sys
import tarfile
import time

IMAGE = "application/vnd.oci.image.manifest.v1+json"
INDEX = "application/vnd.oci.image.index.v1+json"
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
ARCHES = ("amd64", "arm64")


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def dump(path, value):
    path.write_text(json.dumps(value, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def sha256_file(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


class OCI:
    def __init__(self, path):
        self.archive = tarfile.open(path, mode="r:*")
        self.members = {}
        for entry in self.archive:
            if entry.isfile():
                name = entry.name.removeprefix("./")
                require(name not in self.members, "duplicate OCI member")
                self.members[name] = entry
        self.index = json.loads(self.read("index.json"))
        require(self.index.get("schemaVersion") == 2, "invalid OCI index")
        self.verified = set()

    def read(self, path):
        require(path in self.members, "missing OCI member " + path)
        stream = self.archive.extractfile(self.members[path])
        with stream:
            return stream.read()

    def blob(self, descriptor, as_json=False):
        digest = descriptor.get("digest", "")
        require(DIGEST.fullmatch(digest), "invalid blob digest")
        name = "blobs/sha256/" + digest.removeprefix("sha256:")
        require(name in self.members, "missing OCI blob " + digest)
        require(self.members[name].size == descriptor.get("size"), "OCI blob size mismatch")
        if name not in self.verified:
            with self.archive.extractfile(self.members[name]) as stream:
                require("sha256:" + hashlib.file_digest(stream, "sha256").hexdigest() == digest, "OCI blob digest mismatch")
            self.verified.add(name)
        return json.loads(self.read(name)) if as_json else None

    def close(self):
        self.archive.close()

    def copy_layout(self, output, manifests):
        (output / "blobs/sha256").mkdir(parents=True, exist_ok=True)
        for name in self.verified:
            target = output / name
            if not target.exists():
                with self.archive.extractfile(self.members[name]) as stream, target.open("wb") as writer:
                    shutil.copyfileobj(stream, writer)
            require(sha256_file(target) == target.name, "copied OCI blob mismatch")
        dump(output / "oci-layout", {"imageLayoutVersion": "1.0.0"})
        dump(output / "index.json", {"schemaVersion": 2, "mediaType": INDEX, "manifests": manifests})


def manifest_entries(archive, arch):
    """Resolve OCI layout indexes without trusting unverified nested descriptors."""
    seen = set()

    def walk(index, depth):
        require(depth <= 8, "OCI index nesting limit exceeded")
        require(index.get("schemaVersion") == 2 and index.get("mediaType", INDEX) == INDEX,
                "invalid nested OCI index")
        entries = index.get("manifests")
        require(isinstance(entries, list) and entries, "empty or invalid OCI index")
        for entry in entries:
            require(isinstance(entry, dict), "invalid OCI descriptor")
            media_type = entry.get("mediaType")
            digest = entry.get("digest", "")
            platform = entry.get("platform", {})
            require(isinstance(digest, str) and DIGEST.fullmatch(digest), "invalid descriptor digest")
            require(isinstance(platform, dict), "invalid OCI descriptor platform")
            print(json.dumps({"ociDepth": depth, "mediaType": media_type, "digest": digest,
                              "platform": {key: platform.get(key) for key in ("os", "architecture", "variant")}}),
                  file=sys.stderr)
            require(digest not in seen, "duplicate OCI descriptor or index cycle")
            seen.add(digest)
            if media_type == INDEX:
                require(not platform or (platform.get("os") == "linux" and platform.get("architecture") == arch),
                        "unexpected nested index platform")
                require(entry.get("annotations", {}).get("vnd.docker.reference.type") != "attestation-manifest",
                        "attestation descriptor cannot be an index")
                yield from walk(archive.blob(entry, True), depth + 1)
            else:
                require(media_type == IMAGE, "unexpected OCI descriptor media type")
                yield entry

    yield from walk(archive.index, 0)


def verify(archive, arch, identity):
    entries = manifest_entries(archive, arch)
    business = []
    attestations = []
    for entry in entries:
        platform = entry.get("platform", {})
        annotations = entry.get("annotations", {})
        if annotations.get("vnd.docker.reference.type") == "attestation-manifest":
            require(platform.get("os") == "unknown" and platform.get("architecture") == "unknown", "invalid attestation platform")
            attestations.append(entry)
        else:
            require(platform.get("os") == "linux" and platform.get("architecture") == arch, "unexpected native platform")
            business.append(entry)
    require(len(business) == 1 and attestations, "native image or attestations missing")
    descriptor = business[0]
    image = archive.blob(descriptor, True)
    require(descriptor.get("mediaType") == IMAGE and image.get("schemaVersion") == 2, "invalid image manifest")
    config = archive.blob(image["config"], True)
    require(config.get("os") == "linux" and config.get("architecture") == arch, "OCI config architecture mismatch")
    labels = config.get("config", {}).get("Labels", {})
    annotations = image.get("annotations", {})
    for key, expected in (("org.opencontainers.image.revision", identity["commit"]),
                          ("org.opencontainers.image.version", identity["version"])):
        require(labels.get(key) == expected and annotations.get(key) == expected, "OCI metadata mismatch for " + key)
    for key, expected in {
        "io.dns-query-ui.source.tree": identity["tree"],
        "io.dns-query-ui.build.revision": identity["buildRevision"],
        "io.dns-query-ui.ui.revision": identity["uiRevision"],
        "io.dns-query-ui.ui.sha256": identity["uiAssetSha256"],
        "org.opencontainers.image.base.digest": identity["basePlatforms"][arch],
    }.items():
        require(labels.get(key) == expected, "OCI label mismatch for " + key)
    for layer in image["layers"]:
        archive.blob(layer)
    predicates = set()
    for attestation in attestations:
        require(attestation["annotations"].get("vnd.docker.reference.digest") == descriptor["digest"], "attestation references another image")
        manifest = archive.blob(attestation, True)
        archive.blob(manifest["config"])
        for layer in manifest["layers"]:
            statement = archive.blob(layer, True)
            subjects = statement.get("subject", [])
            require(isinstance(subjects, list) and all(isinstance(subject, dict) and
                    isinstance(subject.get("digest", {}), dict) for subject in subjects),
                    "invalid attestation subject list")
            subject_digests = [subject.get("digest", {}).get("sha256") for subject in subjects]
            # Log only digest metadata, never the full provenance or SBOM payload.
            print(json.dumps({"arch": arch, "attestationDigest": attestation["digest"],
                              "layerDigest": layer["digest"],
                              "predicateType": statement.get("predicateType", ""),
                              "expectedSubject": descriptor["digest"], "subjectCount": len(subjects),
                              "subjectSha256": [value for value in subject_digests if
                                                isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value)]}),
                  file=sys.stderr)
            require(descriptor["digest"].split(":")[1] in subject_digests,
                    "attestation subject does not match native image")
            predicates.add(statement.get("predicateType", ""))
    require(any("slsa" in item for item in predicates) and any("spdx" in item or "cyclonedx" in item for item in predicates),
            "provenance and SBOM are required")
    return descriptor, attestations


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("verify", "rehearse"))
    parser.add_argument("--source", type=pathlib.Path, required=True)
    parser.add_argument("--out", type=pathlib.Path, required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--tree", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--run", required=True)
    parser.add_argument("--attempt", required=True)
    parser.add_argument("--arch", choices=ARCHES)
    parser.add_argument("--web-sha", required=True)
    parser.add_argument("--web-identity", required=True, type=pathlib.Path)
    args = parser.parse_args()
    require(re.fullmatch(r"[0-9a-f]{40}", args.commit) and re.fullmatch(r"[0-9a-f]{40}", args.tree), "invalid source identity")
    web = json.loads(args.web_identity.read_text(encoding="utf-8"))
    expected = {"commit": args.commit, "tree": args.tree, "version": args.version, "webSha256": args.web_sha}
    require(re.fullmatch(r"\d+\.\d+\.\d+", args.version) and
            all(web.get(key) == value for key, value in expected.items()), "web source identity mismatch")
    require(all(re.fullmatch(r"[0-9a-f]{64}", web[key]) for key in
                ("webSha256", "lockSha256", "sourceSha256", "uiAssetSha256")), "invalid source hash")
    ui = web["sourceSha256"][:12]
    require(web["uiRevision"] == ui and web["buildRevision"] == "r" + args.version.replace(".", "") + "-" + ui,
            "build revision does not match source identity")
    require(DIGEST.fullmatch(web["baseIndexDigest"]) and set(web["basePlatforms"]) == set(ARCHES) and
            all(DIGEST.fullmatch(value) for value in web["basePlatforms"].values()), "invalid base platform digests")
    common = {**web, "run": args.run, "attempt": args.attempt}
    output = args.out
    if args.mode == "verify":
        require(args.arch is not None, "architecture is required for verification")
        image = OCI(args.source)
        try:
            business, _ = verify(image, args.arch, common)
            named = {**business, "annotations": {"org.opencontainers.image.ref.name": "verified"}}
            image.copy_layout(output, [named])
            dump(output / "identity.json", {**common, "arch": args.arch, "digest": business["digest"], "archiveSha256": sha256_file(args.source)})
        finally:
            image.close()
        return
    require(not output.exists(), "promotion output must be empty")
    descriptors = []
    platforms = []
    images = []
    try:
        for arch in ARCHES:
            directory = args.source / ("native-" + arch + "-" + args.attempt)
            tar = directory / "image.oci.tar"
            evidence = json.loads((directory / "evidence.json").read_text(encoding="utf-8"))
            require(all(evidence.get(key) == value for key, value in common.items()), "native evidence identity mismatch")
            require(evidence.get("arch") == arch and evidence.get("archiveSha256") == sha256_file(tar), "native archive identity mismatch")
            require(0 <= time.time() - evidence.get("verifiedAt", 0) <= 86400, "native verification evidence expired")
            image = OCI(tar)
            images.append(image)
            business, attestations = verify(image, arch, common)
            require(evidence.get("digest") == business["digest"], "native manifest digest mismatch")
            require(evidence.get("scanDigest") == business["digest"] and evidence.get("smokeDigest") == business["digest"], "scan or smoke evidence missing")
            expected_host = {"amd64": ("x86_64", "X64"), "arm64": ("aarch64", "ARM64")}[arch]
            require((evidence.get("kernelArchitecture"), evidence.get("runnerArchitecture")) == expected_host,
                    "native runner evidence mismatch")
            require(evidence.get("scan") == "success" and evidence.get("smoke") == "success",
                    "both scan and smoke must pass")
            platforms.append({"platform": "linux/" + arch, "manifestDigest": business["digest"],
                              "attestationDigests": [item["digest"] for item in attestations],
                              "archiveSha256": evidence["archiveSha256"],
                              "scan": evidence["scan"], "smoke": evidence["smoke"],
                              "kernelArchitecture": expected_host[0], "runnerArchitecture": expected_host[1]})
            descriptors.extend([business, *attestations])
        for image in images:
            image.copy_layout(output, descriptors)
        index = json.loads((output / "index.json").read_text(encoding="utf-8"))
        require(index["manifests"] == descriptors and len({item["digest"] for item in descriptors}) == len(descriptors),
                "assembled index descriptor mismatch")
        dump(output / "image-identity.json", {**common,
             "indexDigest": "sha256:" + sha256_file(output / "index.json"), "platforms": platforms})
    finally:
        for image in images:
            image.close()


if __name__ == "__main__":
    main()
