"""Refresh the renderer input lock. Run on a trusted builder and review before release."""
import hashlib, gzip, json, pathlib, sys, zipfile, subprocess

cache = pathlib.Path(sys.argv[1])
cache.mkdir(exist_ok=True)
def digest(b):
    return hashlib.sha256(b).hexdigest()

def artifact(url, executable):
    archive = cache / url.split('/')[-1]
    if not archive.exists():
        subprocess.run(['curl','-fsSL','--proto','=https','--proto-redir','=https',url,'-o',str(archive)],check=True)
    raw = archive.read_bytes()
    item = dict(url=url, bytes=len(raw), sha256=digest(raw), executable=executable)
    if url.endswith('.zip'):
        with zipfile.ZipFile(archive) as z:
            prefix = archive.stem + '/'
            assert all(i.filename.startswith(prefix) for i in z.infolist())
            item['exeSha256'] = digest(z.read(prefix+executable))
            item['expanded'] = sum(i.file_size for i in z.infolist())
    else:
        data = gzip.decompress(raw)
        item['expanded'] = len(data)
        item['exeSha256'] = digest(data)
    return item

version = '158.0.8127.36'
targets = {'linux-x64':'linux64','linux-arm64':'linux-arm64','win32-x64':'win64','darwin-x64':'mac-x64','darwin-arm64':'mac-arm64'}
result = {}
for key, target in targets.items():
    ext = '.exe' if key.startswith('win32') else ''
    result[key] = {'browser':artifact(f'https://storage.googleapis.com/chrome-for-testing-public/{version}/{target}/chrome-headless-shell-{target}.zip','chrome-headless-shell'+ext)}
    for tool in ['ffmpeg','ffprobe']:
        result[key][tool] = artifact(f'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/{tool}-{key}.gz',tool+ext)
print(json.dumps(result, indent=2))
