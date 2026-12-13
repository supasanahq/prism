"""Package JS, attribution and installation recipes only. No native redistribution."""
import base64, gzip, hashlib, json, os, pathlib, subprocess, sys, tarfile, tempfile

Path = pathlib.Path
cache, models, target = map(lambda p: Path(p).resolve(), sys.argv[1:])
target.mkdir()
tools = json.loads(Path("distribution/tools.json").read_text())
version = json.loads(Path("runtime/package.json").read_text())["version"]
sha = lambda data: hashlib.sha256(data).hexdigest()
catalog = {}
def export(root, component, sources):
    raw = (root / "component.json").read_bytes()
    manifest = json.loads(raw)
    assert manifest["component"] == component and manifest["version"] == version
    files, downloads = {}, {}
    for item in manifest["files"]:
        path = item["path"]
        data = (root / path).read_bytes()
        assert sha(data) == item["sha256"]
        if path.startswith("weights/"):
            files[path] = {"weights":True}
        elif path.startswith("vendor/"):
            source, offset = sources[item["sha256"]]
            downloads[source["url"]] = source
            files[path] = {"url":source["url"], "offset":offset}
        else:
            assert not path.endswith((".dll",".onnx",".node",".dylib"))
            files[path] = base64.b64encode(data).decode()
    recipe = {"manifest":raw.decode(),"files":files}
    blob = gzip.compress(json.dumps(recipe,separators=(',',':')).encode(), mtime=0)
    filename = f'prism-{version}-{manifest["platform"]}-{component}.json.gz'
    (target / filename).write_bytes(blob)
    result = dict(digest=sha(raw), bytes=sum(f["bytes"] for f in manifest["files"]), version=version,
        protocol=1, platform=manifest["platform"], artifact=dict(url=f'https://github.com/supasanahq/prism/releases/download/v{version}/{filename}',bytes=len(blob),sha256=sha(blob)), downloads=list(downloads.values()))
    if component in ["image","portrait","product"]:
        review = json.loads((root / "dependency-review.json").read_text())
        result["model"] = review.get("model")
        result["dependencies"] = [{k: d[k] for k in ["name","version","license"]} for d in review["inventory"]]
    return result

def unpack(name, version, native, sources):
    package = name.split('/')[-1]
    archive = cache / (name.replace('@','').replace('/','-')+'-'+version+'.tgz')
    url = f'https://registry.npmjs.org/{name}/-/{package}-{version}.tgz'
    data = archive.read_bytes()
    spec = dict(url=url,sha256=sha(data),bytes=len(data))
    with tarfile.open(archive, "r:gz") as t:
        for member in t:
            if not member.isfile(): continue
            path = Path(member.name)
            assert path.parts[0] == "package" and ".." not in path.parts
            if name=="onnxruntime-node" and not member.name.startswith("package/bin/napi-v3/"): continue
            dest = native / "node_modules" / name / path.relative_to("package")
            dest.parent.mkdir(parents=True,exist_ok=True)
            blob = t.extractfile(member).read()
            dest.write_bytes(blob)
            sources[sha(blob)] = (spec,member.offset_data)

with tempfile.TemporaryDirectory() as work:
    stage = Path(work)
    subprocess.run(["node","runtime/tools/check-package.mjs","--stage",stage/"runtime"],check=True)
    catalog["runtime"] = export(stage/"runtime","runtime",{})
    core = sha(Path("packages/core/dist/hyperframe.runtime.iife.js").read_bytes())
    catalog["targets"] = {}
    for key, programs in tools.items():
        native = stage / key
        sources = {}
        unpack('@img/sharp-'+key, '0.35.5', native, sources)
        if key!='win32-x64': unpack('@img/sharp-libvips-'+key,'1.3.4',native,sources)
        unpack('onnxruntime-node','1.21.1',native,sources)
        env = dict(os.environ,PRISM_BUILD_TARGET=key,PRISM_NATIVE_ROOT=str(native),PRISM_CORE_SHA256=core,
            **{'PRISM_'+('TEST_BROWSER' if k=='browser' else k.upper())+'_SHA256':v['exeSha256'] for k,v in programs.items()})
        group = catalog["targets"][key] = dict(tools=programs)
        for name in ['renderer','image','product','portrait']:
            output = native/name
            args = ['node', 'renderer/build.mjs' if name=='renderer' else 'image/build.mjs',output]
            if name!='renderer': args.append(name)
            if name in ['product','portrait']: args.append(models/json.loads(Path('image/models.json').read_text())[name]['filename'])
            subprocess.run(args,env=env,check=True)
            group[name] = export(output,name,sources)
            if name=='renderer':
                group["pins"] = json.loads((output/"bin/pins.json").read_text())
                assert all(d['text'] and d['license']!='REVIEW' for d in json.loads((output/'dependency-review.json').read_text()).values())
(target/'prism-catalog.json').write_text(json.dumps(catalog,indent=2)+'\n')
