"""Collect published runs under this version only. No credentials, no writes to the site."""
import concurrent.futures as cf, urllib.request, json, hashlib, gzip, time, io, re, zipfile, sys, struct, threading
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
DIR=ROOT/'inputs'
BASE='https://app.neurosimulator.ai/sims/hemo/'
def sha(b):return hashlib.sha256(b).hexdigest()
def put(path,b):
    if not path.resolve().is_relative_to(ROOT):raise ValueError(path)
    path.parent.mkdir(parents=True,exist_ok=True)
    if path.exists():
        if sha(path.read_bytes())!=sha(b):raise FileExistsError(str(path))
    else:
        with path.open('xb') as f:f.write(b)
def emit(path,value):
    put(path,(json.dumps(value,indent=2,ensure_ascii=False)+'\n').encode())
def get(key):
    if not re.fullmatch(r'[a-zA-Z0-9._/-]+',key) or '..' in key or key.startswith('/'):raise ValueError(key)
    for i in range(4):
        try:
            req=urllib.request.Request(BASE+key,headers={'User-Agent':'Mozilla/5.0','Accept-Encoding':'gzip','Accept':'text/html,application/json,*/*'})
            with urllib.request.urlopen(req,timeout=110) as res:
                if res.status!=200 or not res.url.startswith(BASE):raise ValueError(res.url)
                raw=res.read()
                if res.getheader('Content-Length') and int(res.getheader('Content-Length'))!=len(raw):raise IOError('short read')
                data=gzip.decompress(raw) if raw.startswith(b'\x1f\x8b') else raw
                if not data or data[:150].lower().lstrip().startswith((b'<!doctype',b'<html')):raise ValueError('Not an asset '+key)
                if key.endswith('.json'):json.loads(data)
                if key.endswith('.glb'):assert data[:4]==b'glTF' and struct.unpack_from('<I',data,8)[0]==len(data)
                if key.endswith(('.f32','.u32')):assert len(data)%4==0
                return data
        except urllib.error.HTTPError as e:
            if e.code in (403,404,410) or i==3:raise
        except Exception:
            if i==3:raise
        time.sleep(2**i)
def asset(remote,path,expected=None):
    data=path.read_bytes() if path.exists() else get(remote)
    digest=sha(data)
    if expected and expected!=digest:raise ValueError(('Bad digest',remote,digest,expected))
    if not path.exists():put(path,data)
    return dict(remote=remote,bytes=len(data),sha256=digest)
def files(h):
    names=[]
    for k,v in h['files'].items():
        if k=='preview':continue
        names.extend([v] if isinstance(v,str) else v)
    if 'outlets.json' in h.get('derived_from',{}).get('files',{}):names.append('outlets.json')
    return names
def base1d(version):
    run='ixi165-1d-'+version+'fc1-baseline/'
    dest=DIR/version
    man={'header.json':asset(run+'header.json',dest/'header.json')}
    h=json.loads((dest/'header.json').read_bytes())
    def pull(k):
        expected=h['derived_from']['files'][k]['sha256'] if k.startswith('solver/') or k=='outlets.json' else None
        if k.startswith('series/'):expected=None
        a=asset(run+k,dest/k,expected)
        if k.startswith('series/'):
            assert a['bytes']==h['time']['frames']*h['clip']['kept']['samples']*4
        return k,a
    with cf.ThreadPoolExecutor(5) as pool:man.update(pool.map(pull,files(h)))
    emit(dest/'checksums.json',man)
    print(version,len(man),sum(m['bytes'] for m in man.values()),flush=True)
def cfd():
    run='ixi165-cfd-v2-baseline/'
    copy='ixi165-cfd-v2-baseline-display-v1/'
    dest=DIR/'cfd'
    man={'display/header.json':asset(copy+'header.json',dest/'display/header.json')}
    h=json.loads((dest/'display/header.json').read_bytes())
    man['header.json']=asset(run+'header.json',dest/'header.json',h['display']['of']['header_sha256'])
    paths=list(dict.fromkeys(h['display']['files'].values()))
    paths.sort(key=lambda x: x in ('surfaces/wall.wss.f32','particles/tracers.f32','particles/tracers.speed.f32'))
    def pull(k):
        a=asset(run+k,dest/k)
        print(k,a['bytes'],flush=True)
        return k,a
    with cf.ThreadPoolExecutor(3) as pool:man.update(pool.map(pull,paths))
    emit(dest/'checksums.json',man)
def scenarios():
    idx=json.loads(get('index.json'))
    runs=[x['path'] for x in idx if re.fullmatch('ixi165-1d-v[45]fc1-.+',x['path']) and not x['path'].endswith('-baseline')]
    for run in runs:
        dest=DIR/'cases'/(run+'.zip')
        if dest.exists():
            with zipfile.ZipFile(dest) as z:assert z.testzip() is None
            continue
        hdr=get(run+'/header.json')
        h=json.loads(hdr)
        paths=files(h)
        with cf.ThreadPoolExecutor(5) as pool:
            blobs=dict(zip(paths,pool.map(lambda k:get(run+'/'+k),paths)))
        blobs['header.json']=hdr
        for k,b in blobs.items():
            if k.startswith('solver/') or k=='outlets.json':assert sha(b)==h['derived_from']['files'][k]['sha256']
            if k.startswith('series/'):assert len(b)==h['time']['frames']*h['clip']['kept']['samples']*4
        buf=io.BytesIO()
        with zipfile.ZipFile(buf,'w',zipfile.ZIP_DEFLATED) as z:
            for k,v in blobs.items():z.writestr(k,v)
            z.writestr('checksums.json',json.dumps({k:sha(b) for k,b in blobs.items()}))
        put(dest,buf.getvalue())
        print(run,len(blobs),flush=True)
if __name__=='__main__':
    for task in sys.argv[1:] or ['v4','v5','cfd','cases']:
        if task in ['v4','v5']:base1d(task)
        elif task=='cfd':cfd()
        elif task=='cases':scenarios()
        else:raise ValueError(task)
