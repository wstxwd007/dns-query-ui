"""Verify and promote the already-built OCI graph without reserializing any manifest."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import tarfile
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import zipfile

REPO = 'wstxwd007/dns-query-ui'
URL = 'https://registry-1.docker.io'
ROOT = f'{URL}/v2/{REPO}'
PIN = 'sha256:220e67c8b931155d6c1827fdb00845fa052865ae5c88b72f79f598a71a916616'
ARCHIVE = '3403d0154c1c2854cd14c6ae6bd062ce022fb7860e3ea294e8df23bdc331bf20'
OLD = 'sha256:6069c4084b696fa2d1e284ab91806df2cdd1ddec6df3d3851a60b86adab91003'
MANIFESTS = {
    'amd64': ('sha256:a089cfb0cb19a78ad36059ad9ccb62dae7653452b5ffb2d8fd52feeac4f0bd7e',
              'sha256:adab2be9a22936275fd4e591a591ed5de16588792a964593de3097b041d3e57a'),
    'arm64': ('sha256:4ce3e0c62f2f172a6f28c821365ea2f6153e4896828c5741699165ab3ded9eb2',
              'sha256:4ca14bb7e668337fae9f487af25d630a958326bf54d0982a3089e6fd7351ad05'),
}
INDEX = 'application/vnd.oci.image.index.v1+json'
IMAGE = 'application/vnd.oci.image.manifest.v1+json'
ACCEPT = ', '.join((INDEX,IMAGE,'application/vnd.docker.distribution.manifest.list.v2+json',
                    'application/vnd.docker.distribution.manifest.v2+json'))
sha = lambda data: 'sha256:'+hashlib.sha256(data).hexdigest()


def need(value, message):
    if not value:
        raise RuntimeError(message)


def graph(tar):
    files = {entry.name.removeprefix('./'):entry for entry in tar.getmembers() if entry.isfile()}

    def read(name):
        with tar.extractfile(files[name]) as stream:
            return stream.read()

    def blob(d):
        checksum = d['digest']
        need(re.fullmatch(r'sha256:[a-f0-9]{64}',checksum),'Invalid OCI descriptor digest')
        value = read('blobs/sha256/'+checksum[7:])
        need(len(value)==d['size'] and sha(value)==checksum,'Local OCI blob digest differs')
        return value

    index = read('index.json')
    need(sha(index)==PIN,'Local Index digest differs')
    leaf_manifests, contents, platforms, attached = {}, {}, {}, set()
    listing = json.loads(index)
    need(listing['mediaType']==INDEX and len(listing['manifests'])==4,'Unexpected pinned OCI layout')
    for descriptor in listing['manifests']:
        need(descriptor['mediaType']==IMAGE,'Unexpected manifest type')
        digest = descriptor['digest']
        raw = blob(descriptor)
        doc = json.loads(raw)
        leaf_manifests[digest] = raw
        for item in [doc['config'],*doc['layers']]:
            contents[item['digest']] = item
            blob(item)
        platform = descriptor['platform']['architecture']
        if platform in MANIFESTS:
            need((digest,doc['config']['digest'])==MANIFESTS[platform] and
                 descriptor['platform']['os']=='linux','Unexpected platform Config or Manifest')
            platforms[platform]={'manifest':digest,'config':doc['config']['digest'],
                                 'layers':[d['digest'] for d in doc['layers']]}
        else:
            need(platform=='unknown','Unexpected OCI platform')
            subject = descriptor['annotations']['vnd.docker.reference.digest']
            types = set()
            for layer in doc['layers']:
                statement = json.loads(blob(layer))
                need(statement['subject'][0]['digest']['sha256']==subject[7:],'Attestation subject differs')
                types.add(statement['predicateType'])
            need(types=={'https://spdx.dev/Document','https://slsa.dev/provenance/v1'},'Missing OCI proof')
            attached.add(subject)
    need(set(platforms)==set(MANIFESTS) and attached=={p[0] for p in MANIFESTS.values()},'OCI graph incomplete')
    return index,leaf_manifests,contents,platforms,blob


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Registry:
    def __init__(self, push):
        scope = f'repository:{REPO}:pull'+(',push' if push else '')
        query = urllib.parse.urlencode({'service':'registry.docker.io','scope':scope})
        req = urllib.request.Request('https://auth.docker.io/token?'+query)
        if push:
            login = os.environ['DOCKERHUB_USERNAME']+':'+os.environ['DOCKERHUB_TOKEN']
            req.add_unredirected_header('Authorization','Basic '+base64.b64encode(login.encode()).decode())
        self.client = urllib.request.build_opener(NoRedirect())
        try:
            with self.client.open(req,timeout=45) as response:
                self.token = json.load(response)['token']
        except urllib.error.HTTPError as error:
            raise RuntimeError(f'Docker Hub token exchange HTTP {error.code}') from None

    def call(self, action, path_or_url, data=None, media=None, optional=False, blob_redirect=False):
        uri = path_or_url if path_or_url.startswith('https://') else ROOT+'/'+path_or_url
        need(uri.startswith(ROOT+'/'),'Registry destination is outside the authorized repository')
        req=urllib.request.Request(uri,data=data,method=action,headers={'Accept':ACCEPT})
        req.add_unredirected_header('Authorization','Bearer '+self.token)
        if media:
            req.add_header('Content-Type',media)
        try:
            return self.client.open(req,timeout=75)
        except urllib.error.HTTPError as error:
            if optional and error.code==404:
                error.close()
                return None
            if blob_redirect and error.code in (302,303,307,308):
                location=urllib.parse.urlsplit(error.headers['Location'])
                host=location.hostname or ''
                need(location.scheme=='https' and not location.username and not location.password and
                     host.endswith(('.docker.com','.docker.io','.cloudflarestorage.com')), 'Unknown Docker Hub blob CDN')
                error.close()
                try:
                    return self.client.open(urllib.request.Request(location.geturl(),method=action),timeout=75)
                except urllib.error.HTTPError as cdn:
                    raise RuntimeError(f'Docker Hub CDN {action} HTTP {cdn.code}') from None
            raise RuntimeError(f'Docker Hub {action} {urllib.parse.urlsplit(uri).path} HTTP {error.code}') from None

    def manifest(self, reference, optional=False):
        response = self.call('GET','manifests/'+reference,optional=optional)
        if response is None:
            return None
        with response:
            value = response.read()
            need(sha(value)==response.headers.get('Docker-Content-Digest'),'Registry Manifest response digest differs')
            return value

    def upload_blob(self, digest, value):
        existing = self.call('HEAD','blobs/'+digest,optional=True,blob_redirect=True)
        if existing is not None:
            existing.close()
            return
        with self.call('POST','blobs/uploads/',b'') as response:
            need(response.status==202,'Blob upload admission failed')
            location=urllib.parse.urljoin(URL,response.headers['Location'])
        parts = urllib.parse.urlsplit(location)
        need(location.startswith(ROOT+'/blobs/uploads/') and not parts.fragment,'Unexpected blob upload session')
        location += ('&' if parts.query else '?')+urllib.parse.urlencode({'digest':digest})
        with self.call('PUT',location,value,'application/octet-stream') as response:
            need(response.status==201 and response.headers.get('Docker-Content-Digest')==digest,'Blob commit digest differs')

    def upload_manifest(self, reference, value, media):
        with self.call('PUT','manifests/'+reference,value,media) as response:
            need(response.status==201 and response.headers.get('Docker-Content-Digest')==sha(value),'Manifest commit digest differs')


def verify(registry, reference, index, manifests, contents, download):
    need(registry.manifest(reference)==index,'Remote OCI Index differs')
    for digest, original in manifests.items():
        need(registry.manifest(digest)==original,'Remote OCI child Manifest differs')
    for digest, descriptor in contents.items():
        with registry.call('GET' if download else 'HEAD','blobs/'+digest,blob_redirect=True) as response:
            if download:
                actual = 'sha256:'+hashlib.file_digest(response,'sha256').hexdigest()
                need(actual==digest,'Remote OCI layer or Config bytes differ')
            else:
                need(int(response.headers.get('Content-Length','-1'))==descriptor['size'],'Remote OCI blob size differs')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode',choices=['local','publish','verify'])
    parser.add_argument('archive',type=Path)
    args = parser.parse_args()
    need(args.archive.stat().st_size==212254866,'OCI archive byte count differs')
    with args.archive.open('rb') as source:
        need(hashlib.file_digest(source,'sha256').hexdigest()==ARCHIVE,'OCI archive digest differs')
    with tempfile.TemporaryDirectory(dir=args.archive.resolve().parent) as work:
        extracted = Path(work)/'oci.tar'
        with zipfile.ZipFile(args.archive) as z:
            need(z.namelist()==['em-index.oci.tar'],'Unexpected archive entries')
            with z.open('em-index.oci.tar') as source,extracted.open('xb') as target:
                shutil.copyfileobj(source,target,1024*1024)
        with tarfile.open(extracted,'r:') as tar:
            index,manifests,contents,platforms,blob=graph(tar)
            if args.mode!='local':
                registry=Registry(args.mode=='publish')
                need(sha(registry.manifest('4.11.28'))==OLD,'Previous latest recovery tag differs')
                if args.mode=='publish':
                    current=registry.manifest('v4.11.28',optional=True)
                    need(current in (None,index),'Version tag already points at a different OCI artifact')
                    previous=registry.manifest('latest')
                    need(sha(previous) in (OLD,PIN),'Latest changed before release')
                    if current is None:
                        for digest,descriptor in contents.items():
                            registry.upload_blob(digest,blob(descriptor))
                        for digest,raw in manifests.items():
                            registry.upload_manifest(digest,raw,IMAGE)
                        registry.upload_manifest('v4.11.28',index,INDEX)
                    verify(registry,'v4.11.28',index,manifests,contents,download=True)
                    current_latest=registry.manifest('latest')
                    need(current_latest in (previous,index),'Latest changed during promotion')
                    if current_latest!=index:
                        registry.upload_manifest('latest',index,INDEX)
                else:
                    verify(registry,'v4.11.28',index,manifests,contents,download=True)
                need(registry.manifest('latest')==index and registry.manifest(PIN)==index,'Final tags or digest differ')
    receipt = {'mode':args.mode,'index':PIN,'platforms':platforms,'previousLatest':OLD,
               'attestationManifests':len(manifests)-len(platforms),'verifiedBlobs':len(contents)}
    if args.mode!='local':
        receipt['verifiedTags']=['v4.11.28','latest']
    print(json.dumps(receipt,indent=2),flush=True)


if __name__=='__main__':
    try:
        main()
    except RuntimeError as reason:
        raise SystemExit(str(reason)) from None
    except (OSError, KeyError, ValueError, tarfile.TarError, zipfile.BadZipFile) as error:
        raise SystemExit('OCI promotion stopped: '+type(error).__name__) from None
