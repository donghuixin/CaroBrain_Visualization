from pathlib import Path
import sys, json, hashlib
ROOT = Path(__file__).resolve().parents[3]
sys.path[:0] = [str(ROOT/'tools/neuro_libraries'), str(ROOT/'tools/python_packages')]
import numpy as np

def encoded(arrays,meta):
    block=bytearray()
    fields={}
    for name,arr in arrays.items():
        dtype='uint32' if np.issubdtype(arr.dtype,np.integer) else 'float32'
        a=np.ascontiguousarray(arr,dtype=dtype)
        if not np.isfinite(a).all(): raise ValueError(name)
        fields[name]=[len(block),a.size,dtype]
        block.extend(a.tobytes())
    meta['fields']=fields
    meta['sha256']=hashlib.sha256(block).hexdigest()
    return meta,block

def write_set(folder,key,model):
    meta,buf=model
    folder.mkdir(parents=True,exist_ok=True)
    with (folder/(key+'.bin')).open('xb') as out:out.write(buf)
    with (folder/(key+'.json')).open('x',encoding='utf8') as out:json.dump(meta,out,ensure_ascii=False,separators=(',',':'),allow_nan=False)
    print(key,len(buf),'bytes',meta['sha256'])

