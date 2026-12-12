"""The published lines and volume entries are array stems, with JSON sidecars."""
from acquire import DIR,asset,cf,json,emit
import math
def extra():
    dest=DIR/'cfd'
    prefix='ixi165-cfd-v2-baseline/'
    files=json.loads((dest/'header.json').read_bytes())['files']
    def archive(k,n=None):
        r=asset(prefix+k,dest/k)
        if n is not None and r['bytes']!=n:raise ValueError((k,r['bytes'],n))
        print(k,r['bytes'],flush=True)
        return k,r
    expected={}
    man={}
    for stem in files['lines']+files['volumes']:
        k=stem+'.json'
        man.update([archive(k)])
        h=json.loads((dest/k).read_bytes())
        if 'dims' in h:
            expected[stem+'.raw']=4*h['components']*math.prod(h['dims'])*h.get('frames',1)
        else:
            expected['lines/'+h['fields']['speed']['file']]=4*h['points']
            expected[stem+'.positions.f32']=12*h['points']
            expected[stem+'.offsets.u32']=4*(h['count']+1)
    with cf.ThreadPoolExecutor(4) as pool:
        fut={pool.submit(archive,k,n):k for k,n in expected.items()}
        for job in cf.as_completed(fut):
            try:man.update([job.result()])
            except Exception as e:print(fut[job],str(e),flush=True)
    if len(man)!=len(expected)+4:raise RuntimeError('Missing arrays')
    emit(dest/'fields-checksums.json',man)
if __name__=='__main__':extra()
