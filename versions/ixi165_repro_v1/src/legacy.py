"""Preserve the public legacy 1D files separately. No legacy cases used for fits."""
from acquire import DIR,put,emit,get,files,sha,cf,json,io,zipfile,re
def fetch():
    idx=json.loads(get('index.json'))
    selected=[x for x in idx if re.match('ixi165-(?:synth1d|1d-|cfd-)',x['path'])]
    emit(DIR/'hemo-index-selection.json',selected)
    runs=[x['path'] for x in selected if re.match('ixi165-(?:synth1d-|1d-(v[23])?fc1-)',x['path'])]
    for run in runs:
        dest=DIR/'legacy'/(run+'.zip')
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
            if k.startswith('series/') and 'clip' in h:assert len(b)==h['time']['frames']*h['clip']['kept']['samples']*4
        buf=io.BytesIO()
        with zipfile.ZipFile(buf,'w',zipfile.ZIP_DEFLATED) as z:
            for k,v in blobs.items():z.writestr(k,v)
            z.writestr('checksums.json',json.dumps({k:sha(b) for k,b in blobs.items()}))
        put(dest,buf.getvalue())
        print(run,len(blobs),flush=True)
if __name__=='__main__':fetch()
