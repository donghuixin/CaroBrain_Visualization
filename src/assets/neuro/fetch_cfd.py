"""Fetch just one side's solver meshes, WSS and anatomical centreline from Zenodo."""
from pathlib import Path
import requests, struct, zipfile, io, hashlib, zlib, json, concurrent.futures
from requests.adapters import HTTPAdapter
from urllib3.util import Retry

ROOT=Path(__file__).resolve().parents[3]
TARGET=ROOT/'assets/source/Eulzer-2.0.1-K012'
selected='case_k_012_left'
record='https://zenodo.org/api/records/23593571'

def fetch(f):
    s=requests.Session()
    s.mount('https://',HTTPAdapter(max_retries=Retry(total=3,backoff_factor=1.5,status_forcelist=[429,500,502,503,504])))
    def part(pos,sz):
        end=pos+sz-1
        with s.get(f['links']['self'],headers={'Range':f'bytes={pos}-{end}','Accept-Encoding':'identity'},stream=True,timeout=(15,75)) as r:
            if r.status_code!=206 or r.headers.get('Content-Range')!=f"bytes {pos}-{end}/{f['size']}":
                raise RuntimeError((r.status_code, r.headers.get('Content-Range')))
            buf=r.content
            if len(buf)!=sz: raise IOError('short range')
            return buf
    start=f['size']-65536
    directory=zipfile.ZipFile(io.BytesIO(part(start,65536)))
    out={}
    for spec in directory.infolist():
        name=spec.filename.split('/')[-1]
        if name not in [selected+'_'+x for x in ('fluid.vtu','wss.vtu','lumen_centerlines.vtp')]:continue
        if spec.compress_type!=8:raise ValueError('Expected deflate')
        head=spec.header_offset+start
        data=part(head,spec.compress_size+512)
        i=30+sum(struct.unpack_from('<HH',data,26))
        raw=zlib.decompress(data[i:i+spec.compress_size],-15)
        if len(raw)!=spec.file_size or zlib.crc32(raw)!=spec.CRC or b'<VTKFile' not in raw[:200]:
            raise ValueError(name)
        out[name]=(raw,{'archive':f['key'],'member':spec.filename,'sha256':hashlib.sha256(raw).hexdigest()})
    return out

if __name__=='__main__':
    if TARGET.exists(): raise FileExistsError(TARGET)
    meta=requests.get(record,timeout=24).json()
    with concurrent.futures.ThreadPoolExecutor(2) as ex:
        payload={key:x for part in ex.map(fetch,meta['files']) for key,x in part.items()}
    assert len(payload)==3
    note={'source':meta['metadata']['doi'],'authors':[x['name'] for x in meta['metadata']['creators']],
          'license':meta['metadata']['license'],'license_url':'https://creativecommons.org/licenses/by/4.0/',
          'files':{k:x[1] for k,x in payload.items()}}
    TARGET.mkdir()
    for n,(raw,_) in payload.items():
        with (TARGET/n).open('xb') as f: f.write(raw)
        print(n,len(raw))
    with (TARGET/'source.json').open('x',encoding='utf8') as f:json.dump(note,f,ensure_ascii=False,indent=2)
