"""Recheck all project input/solution digests and recompute aggregate and pointwise maxima."""
import csv,sys,re
from acquire import ROOT,sha,json
from compare import np,align,metrics,CASES,RESULTS,KEYS
def verify(report,batch):
    assert all(re.fullmatch('[a-zA-Z0-9_-]+',x) for x in (report,batch))
    d=ROOT/'reports'/report
    audit=json.loads((RESULTS/batch/'audit.json').read_bytes())
    for name,digest in audit['checksums'].items():
        file=(ROOT/name).resolve()
        assert file.is_relative_to(ROOT) and sha(file.read_bytes())==digest,name
    libhash={sha(p.read_bytes()) for p in (ROOT/'tools').glob('*.dll')}
    def rows(path):
        with (d/path).open(encoding='utf-8-sig',newline='') as f:return list(csv.DictReader(f))
    s=rows('summary.csv');parts=rows('by_part.csv')
    assert len(s)==len(CASES)*4 and len(parts)==sum(int(r['matched_parts']) for r in s)
    assert len({(p['case'],p['field'],p['part']) for p in parts})==len(parts)
    count=0
    for v in CASES:
        sub=[r for r in s if r['case']==v]
        assert [r['field'] for r in sub]==KEYS
        with np.load(RESULTS/sub[0]['batch']/(v+'.npz')) as sol:
            assert sol['digests'][2] in libhash
            x,y,info=align(v,sol)
            assert len(sol['cycles'])==info['reference_cycles']
            assert np.all(np.diff(sol['t'])>0) and sol['cycles'][-1,0]<0.2
        for j,r in enumerate(sub):
            dxy=x[:,:,j]-y[:,:,j]
            m=5*next(k for k,n in enumerate(info['nodes']) if n['id']==r['worst_part'])+int(r['station'])-1
            assert abs(dxy[int(r['frame']),m])==np.max(abs(dxy))==float(r['max_abs'])
            assert np.isclose(100*np.sqrt(np.sum(dxy*dxy)/np.sum(y[:,:,j]**2)),float(r['rel_L2_pct']),rtol=1e-11)
            assert np.isclose(np.sqrt((dxy*dxy).mean()),float(r['rmse']),rtol=1e-11)
        count+=x.size
    print('Verified',len(audit['checksums']),'digests,',len(CASES),'solves,',count,'scalar comparisons,',len(parts),'segment metrics')
    for field in KEYS:
        f=[p for p in s if p['field']==field]
        worst=max(f,key=lambda r:float(r['rel_L2_pct']))
        local=max((p for p in parts if p['field']==field and p['rel_L2_pct']),key=lambda r:float(r['rel_L2_pct']))
        print(field,'max case %',worst['case'],worst['rel_L2_pct'],'max part %',local['case'],local['part'],local['rel_L2_pct'],'absolute RMSE',local['rmse'])
if __name__=='__main__':verify(*sys.argv[1:])
