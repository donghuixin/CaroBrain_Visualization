"""Check the independent solution against unmodified Neurosimulator fc1 float32 files."""
import argparse,base64,csv,io,re,json
import numpy as np
from reproduce import read,ROOT,RESULTS
from batch import CASES
from acquire import sha,put
KEYS=['flow','pressure','velocity','area']
UNITS=['mL/s','mmHg','cm/s','mm2']
SCALE=np.array([1e6,1/133.322,1e2,1e6])
def align(ver,sol):
    def data(key):return json.loads(read(ver,key))
    h=data('header.json')
    for key,digest in zip(h['files']['solver'][:2],sol['digests'][:2]):
        assert sha(read(ver,key))==digest==h['derived_from']['files'][key]['sha256']
    meta=data('solver/model_meta.json')['vessels']
    ids=[p.get('part_of') or p['id'].split('__')[0] for p in meta]
    assert [p['id'] for p in meta]==list(sol['labels'])
    t=h['time'];assert t['frames']==100 and t['period_s']==1 and t['dt_s']==0.01 and t['t0_s']==0
    times=sol['t']-(len(sol['cycles'])-1)
    delta=(times-np.arange(101)/100)
    assert max(abs(delta))<.0001 and len(times)==101
    n=h['clip']['kept']['samples']
    ref=np.stack([np.frombuffer(read(ver,'series/'+key+'.f32'),dtype='<f4').reshape(100,n) for key in KEYS],axis=-1).astype('d')
    assert np.isfinite(ref).all()
    segments=data('graph.json')['segments']
    order=[]; pos=[]; nodes=[]; dropped=[]
    for g in segments:
        off,cnt=g['samples']['offset'],g['samples']['count']
        group=[i for i,x in enumerate(ids) if x==g['id']]
        if g['state']=='absent':
            assert not group and not ref[:,off:off+cnt].any()
            dropped.extend(range(off,off+cnt));continue
        assert len(group)*5==cnt and [meta[i]['M'] for i in group]==g['cells'],(ver,g['id'],cnt,group)
        assert [meta[i]['id'] for i in group]==sorted(meta[i]['id'] for i in group)
        for j,i in enumerate(group):
            order.append(i)
            nodes.append(dict(id=meta[i]['id'],parent=g['id'],name=g['name'],state=g['state'],offset=off+j*5))
        pos.extend(range(off,off+cnt))
    assert sorted(pos+dropped)==list(range(n)) and len(order)==len(set(order))
    assert sol['SI'].shape==(101,len(meta),5,4)
    x=sol['SI'][:100,order,:,:].reshape(100,-1,4)*SCALE
    y=ref[:,pos,:]
    assert np.isfinite(x).all() and np.all(y[:,:,3]>0) and x.shape==y.shape
    return x,y,dict(nodes=nodes,total=len(meta),missing=len(meta)-len(order),absent=len(dropped),
                    reference_cycles=h['model']['solver']['cycles_run'],offset_us=float(max(abs(delta))*1e6))
def metrics(x,y):
    d=x-y
    norm=np.linalg.norm(y,axis=(0,1))
    rel=np.divide(100*np.linalg.norm(d,axis=(0,1)),norm,where=norm!=0,out=np.full(4,np.nan))
    return [dict(field=k,unit=UNITS[i],rel_L2_pct=float(rel[i]) if norm[i]>0 else None,
            rmse=float(np.sqrt(np.mean(d[:,:,i]**2))),max_abs=float(np.max(abs(d[:,:,i]))),
            signed_bias=float(np.mean(d[:,:,i])),mean_original=float(np.mean(y[:,:,i])),
            mean_local=float(np.mean(x[:,:,i]))) for i,k in enumerate(KEYS)]
def analyse(ver,sol,summary,detail,plots):
    x,y,info=align(ver,sol)
    hist=sol['cycles']
    nodes=info.pop('nodes')
    row=dict(case=ver,solver_parts=info['total'],matched_parts=len(nodes),stations=len(nodes)*5,
             absent_stations=info['absent'],cycles=len(hist),original_cycles=info['reference_cycles'],
             final_cycle_rmse_mmHg=float(hist[-1,0]),steps=int(sum(hist[:,1])),max_time_offset_us=info['offset_us'])
    assert hist[-1,0]<.2 and int(sol['loss'])==int(ver.startswith('v5'))
    q=metrics(x,y)
    worst=[]
    for j,m in enumerate(q):
        a,b=np.unravel_index(np.argmax(abs(x[:,:,j]-y[:,:,j])),x.shape[:2])
        worst.append(int(b))
        summary.append(dict(**row,**m,worst_part=nodes[b//5]['id'],station=int(b%5+1),frame=int(a),
                            original_at_worst=float(y[a,b,j]),local_at_worst=float(x[a,b,j])))
    for n,node in enumerate(nodes):
        cols=slice(n*5,n*5+5)
        for j,m in enumerate(metrics(x[:,cols],y[:,cols])):
            a,b=np.unravel_index(np.argmax(abs(x[:,cols,j]-y[:,cols,j])),(100,5))
            detail.append(dict(case=ver,part=node['id'],group=node['parent'],state=node['state'],
                            **m,frame=int(a),station=int(b+1)))
    # Store unmodified float32 references and signed residuals at mid cells and global extrema.
    # The full 5 stations at double precision remain in each NPZ, which drives both CSVs.
    z=list(dict.fromkeys([i*5+2 for i in range(len(nodes))]+worst))
    arr=np.stack((y[:,z],x[:,z]-y[:,z]),axis=-1).transpose(1,2,3,0).astype('<f4')
    plots[ver]=dict(row=row,q=q,stations=[[nodes[b//5]['id'],b%5+1,nodes[b//5]['name']] for b in z],
                    worst=[z.index(b) for b in worst],raw=base64.b64encode(arr.tobytes()).decode('ascii'))
    print(ver,len(hist),info['reference_cycles'],len(nodes),*[format(d['rel_L2_pct'],'.5f') for d in q],
          'worst Q:',summary[-4]['worst_part'],round(q[0]['max_abs'],5),flush=True)
def csvbytes(rows):
    buf=io.StringIO(newline='')
    writer=csv.DictWriter(buf,fieldnames=list(rows[0]))
    writer.writeheader();writer.writerows(rows)
    return buf.getvalue().encode('utf-8-sig')
def main():
    p=argparse.ArgumentParser()
    p.add_argument('batch')
    p.add_argument('--v3-batch',help='Use a separate v3 result set when cross-checking the old radius convention')
    p.add_argument('--out',help='Fresh report directory under reports. Omit for a dry run.')
    a=p.parse_args()
    assert re.fullmatch('[A-Za-z0-9_-]+',a.batch)
    if a.batch=='run01' and not a.v3_batch:a.v3_batch='taper03'
    src=RESULTS/a.batch
    summary=[];detail=[];plots={}
    for v in CASES:
        base=src
        if a.v3_batch and v.startswith('v3'):
            assert re.fullmatch('[A-Za-z0-9_-]+',a.v3_batch)
            base=RESULTS/a.v3_batch
        f=base/(v+'.npz')
        if not f.exists() and not a.out:continue
        with np.load(f,allow_pickle=False) as sol:analyse(v,sol,summary,detail,plots)
        for r in summary[-4:]:r['batch']=base.name
    if not a.out:return
    assert re.fullmatch('[A-Za-z0-9_-]+',a.out)
    target=ROOT/'reports'/a.out
    if target.exists():raise FileExistsError(target)
    ctrl=json.loads((src/'control-v5.json').read_bytes()) if (src/'control-v5.json').exists() else None
    template=(ROOT/'src/template.html').read_text(encoding='utf8')
    data=json.dumps(dict(runs=plots,control=ctrl),ensure_ascii=False,allow_nan=False,separators=(',',':')).replace('<',r'\u003c')
    assert template.count('@@RESULTS@@')==1
    report=template.replace('@@RESULTS@@',data)
    put(target/'summary.csv',csvbytes(summary))
    put(target/'by_part.csv',csvbytes(detail))
    put(target/'index.html',report.encode('utf8'))
    print(len(summary),'aggregate rows;',len(detail),'part rows;',sum(p['row']['stations']*400 for p in plots.values()),'scalar comparisons')
if __name__=='__main__':main()
