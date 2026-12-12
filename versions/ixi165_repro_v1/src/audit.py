"""Offline integrity and cross-model tests. No external dependencies beyond the solver's."""
import io,zipfile,struct,re,sys
from acquire import BASE,sha,DIR,ROOT,json,emit
from compare import align,read,np,RESULTS
from batch import CASES
def check_inputs():
    snapshot=json.loads((DIR/'hemo-index-selection.json').read_bytes())
    runs=set(p['path'] for p in snapshot)
    saved={};checked=0;solver_cases=0
    def case(name,load,manifest):
        nonlocal checked,solver_cases
        h=json.loads(load('header.json'))
        assert name==h['id'] and name in runs
        for k,value in manifest.items():
            a=load(k)
            assert sha(a)==(value['sha256'] if type(value) is dict else value)
            if k.startswith('solver/') or k=='outlets.json':
                assert sha(a)==h['derived_from']['files'][k]['sha256']
                checked+=1
            if k.startswith('series/'):
                if 'clip' in h:assert len(a)==h['time']['frames']*h['clip']['kept']['samples']*4
                assert np.isfinite(np.frombuffer(a,dtype='<f4')).all()
        if 'clip' in h:
            points=h['clip']['kept']['points']
            off=np.frombuffer(load('centrelines.offsets.u32'),dtype='<u4')
            assert off[0]==0 and off[-1]==points and np.all(off[1:]>=off[:-1])
            assert len(load('centrelines.f32'))==12*points and len(load('centrelines.radius.f32'))==4*points
        if 'solver' in h['files']:solver_cases+=1
        saved[name]=len(manifest)
    for ver in ('v4','v5'):
        d=DIR/ver
        case('ixi165-1d-'+ver+'fc1-baseline',lambda k:(d/k).read_bytes(),json.loads((d/'checksums.json').read_bytes()))
    for sub in ['cases','legacy']:
        for p in sorted((DIR/sub).glob('*.zip')):
            with zipfile.ZipFile(p) as z:
                assert z.testzip() is None
                case(p.stem,z.read,json.loads(z.read('checksums.json')))
    assert set(saved)=={k for k in runs if '1d' in k}
    assert solver_cases==len(CASES)
    d=DIR/'cfd'
    hdr=json.loads((d/'header.json').read_bytes())
    display=json.loads((d/'display/header.json').read_bytes())
    assert sha((d/'header.json').read_bytes())==display['display']['of']['header_sha256']
    man={}
    for m in ['checksums.json','fields-checksums.json']:
        man.update(json.loads((d/m).read_bytes()))
    for k,a in man.items():
        f=d/k
        assert f.stat().st_size==a['bytes'] and sha(f.read_bytes())==a['sha256']
        if f.suffix in ['.f32','.raw']:
            assert np.isfinite(np.memmap(f,dtype='<f4',mode='r')).all()
    def meta(path):return json.loads((d/path).read_bytes())
    with (d/'surfaces/wall.glb').open('rb') as f:
        sig,v,size,s,typ=struct.unpack('<4sIII4s',f.read(20));assert sig==b'glTF' and v==2 and size==man['surfaces/wall.glb']['bytes']
        glb=json.loads(f.read(s))
    n=glb['accessors'][glb['meshes'][0]['primitives'][0]['attributes']['POSITION']]['count']
    for k in hdr['files']['surfaces']:
        if k.endswith('.f32'):assert man[k]['bytes']==n*4*(100 if k.endswith('.wss.f32') else 1)
    w=np.memmap(d/'surfaces/wall.wss.f32',dtype='<f4',mode='r').reshape(100,n)
    tawss=np.fromfile(d/'surfaces/wall.tawss.f32',dtype='<f4')
    diff=abs(w.mean(axis=0,dtype=np.float64)-tawss)
    for stem in hdr['files']['lines']:
        m=meta(stem+'.json')
        off=np.fromfile(d/(stem+'.offsets.u32'),dtype='<u4')
        assert len(off)==m['count']+1 and off[0]==0 and off[-1]==m['points'] and (off[1:]>=off[:-1]).all()
        assert man[stem+'.positions.f32']['bytes']==12*m['points'] and man[stem+'.speed.f32']['bytes']==4*m['points']
    for stem in hdr['files']['volumes']:
        m=meta(stem+'.json')
        assert man[stem+'.raw']['bytes']==4*np.prod(m['dims'])*m['components']*m.get('frames',1)
    tr=meta('particles/tracers.json')
    for k,width in [('tracers.f32',12),('tracers.speed.f32',4),('tracers.respawn.u8',1)]:
        assert man['particles/'+k]['bytes']==width*tr['count']*tr['frames']
    caps=meta('caps.json')
    for c in caps['caps']:
        for k in ('flow_mL_s','pressure_mmHg'):
            assert len(c[k])==caps['samples'] and np.isfinite(c[k]).all()
    count=sum(c['kind']=='inlet' for c in caps['caps'])
    assert count==3 and len(caps['caps'])-count==28
    return dict(index=BASE+'index.json',local_input_bytes=sum(p.stat().st_size for p in DIR.rglob('*') if p.is_file()),
        runs_1d=len(saved),with_yaml=solver_cases,source_digests_verified=checked,
        cfd=dict(objects=len(man),vertices=n,inlets=count,outlets=len(caps['caps'])-count,samples=caps['samples'],
        tracers=tr['count'],frames=tr['frames'],grid_mm=hdr['model']['lattice']['dx_mm'],
        velocity_frames=m['frames'],velocity_grid_mm=m['affine'][0][0],
        tawss_abs_delta_vs_100_frame_mean_Pa_median_p95_max=np.percentile(diff,[50,95,100]).tolist()))
def coupling(batch):
    cfd=json.loads((DIR/'cfd/header.json').read_bytes())
    v4=json.loads(read('v4','header.json'))['derived_from']
    assert v4['header_sha256'][:16] in cfd['inputs'][2]['source']
    with np.load(RESULTS/batch/'v4.npz') as sol:x,y,i=align('v4',sol)
    gr=json.loads(read('v4','graph.json'))['segments']
    rows=[]
    for c in json.loads((DIR/'cfd/caps.json').read_bytes())['caps']:
        if c['kind']!='inlet':continue
        b=c['bc'];name=b['segment']
        g=next(p for p in gr if p['id']==name)
        j=5*next(k for k,p in enumerate(i['nodes']) if p['id']==name)
        q=[np.interp(b['frac'],g['samples']['s'],a[:,j:j+5,0].mean(axis=0)) for a in (x,y)]
        assert abs(q[1]-b['mean_mL_s'])<1e-9
        rows.append(dict(cap=c['name'],segment=name,fraction=b['frac'],mean_local_mL_s=q[0],
                         mean_source_mL_s=q[1],target_cfd_mL_s=b['mean_mL_s'],signed_delta_pct=100*(q[0]/q[1]-1),
                         actual_cfd_inward_mL_s=-c['mean_flow_mL_s']))
    return rows
if __name__=='__main__':
    batch=sys.argv[1]
    assert re.fullmatch('[A-Za-z0-9_-]+',batch)
    summary=check_inputs()
    summary['coupling']=coupling(batch)
    summary['checksums']={str(p.relative_to(ROOT).as_posix()):sha(p.read_bytes()) for dr in (DIR,RESULTS,ROOT/'tools',ROOT/'src') for p in sorted(dr.rglob('*')) if p.is_file() and p.name!='audit.json'}
    print({k:v for k,v in summary.items() if k!='checksums'})
    if '--save' in sys.argv:emit(RESULTS/batch/'audit.json',summary)
