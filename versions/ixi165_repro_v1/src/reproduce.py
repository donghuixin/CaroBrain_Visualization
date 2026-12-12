"""Run the numerical model only. Does not read published solution arrays."""
from pathlib import Path
import numpy as np
import sys, ctypes, yaml, json, hashlib, time, io, zipfile, argparse, re
ROOT=Path(__file__).resolve().parents[1]
INPUTS=ROOT/'inputs'
RESULTS=ROOT/'results'
def read(version,key):
    if version in ('v4','v5'):return (INPUTS/version/key).read_bytes()
    if version=='v3':version='v3-baseline'
    if not re.fullmatch('v[345]-(?:(?:baseline|occl-ba|occl-l-ica)(?:-pcom-(?:0[.]4|traced|absent))?|occl-l-m1(?:-distal)?)',version):raise ValueError(version)
    with zipfile.ZipFile(INPUTS/('legacy' if version.startswith('v3-') else 'cases')/('ixi165-1d-'+version.replace('-','fc1-',1)+'.zip')) as z:
        return z.read(key)
def solve(ver,library,loss=None):
    name='baseline' if 'occl-' not in ver else ver[3:].split('-pcom-')[0].replace('-','_')
    config=read(ver,'solver/ixi165_'+name+'.yaml')
    inlet=read(ver,'solver/ixi165_'+name+'_inlet.dat')
    spec=yaml.safe_load(config)
    items=spec['network']; b=spec['blood']; s=spec['solver']
    caps=[x['tn'] for x in items if x.get('clot_at_outlet')]
    assert len(caps)==int('occl-' in ver)
    val=np.array([b['rho'],b['mu'],s['Ccfl'],s['convergence_tolerance'],s['cycles'],s['jump'],caps[0] if caps else -1],dtype='d')
    val=np.concatenate([val,np.array([x['Rd'] for x in items],dtype='d')])
    rows=[]
    for x in items:
        # Only v3 has unequal radii. Bridge C keeps the original tiny dx-scaled taper.
        assert x['Rd']==x['Rp'] or ver.startswith('v3')
        assert x['M']>=max(5,np.ceil(x['L']*1000))
        assert not (set(x)-set('sn tn M L Rp Rd E gamma_profile R1 R2 Cc label junction_losses clot_at_outlet tangent_start tangent_end'.split()))
        rows.append([x['sn'],x['tn'],x['M'],x['L'],x['Rp'],x['E'],x['gamma_profile'],x.get('R1',0),x.get('R2',0),x.get('Cc',0),*x.get('tangent_start',[0]*3),*x.get('tangent_end',[0]*3)])
    loss=int(items[0].get('junction_losses',False)) if loss is None else loss
    inflow=np.ascontiguousarray(np.loadtxt(io.BytesIO(inlet)),dtype='d')
    network=np.array(rows,dtype='d')
    assert network.shape==(len(items),16) and inflow.shape[1]==2 and inflow[-1,0]==1
    hist=np.zeros((s['cycles'],2));t=np.zeros(s['jump'])
    out=np.zeros((s['jump'],len(rows),5,4))
    dll=ctypes.CDLL(str(library.resolve()))
    fp=np.ctypeslib.ndpointer(dtype=np.float64, flags='C_CONTIGUOUS')
    i=ctypes.c_int
    func=dll.run1d_v3taper if hasattr(dll,'run1d_v3taper') else dll.run1d
    func.argtypes=[i,fp,i,fp,fp,i,fp,fp,fp]
    func.restype=i
    start=time.perf_counter()
    n=func(len(rows),network,len(inflow),inflow,val,loss,out,t,hist)
    if n<0:raise RuntimeError(f'solve failed code {n}')
    assert np.isfinite(out).all() and (out[:,:,:,3]>0).all()
    assert np.all(np.diff(t)>0) and hist[n-1,0]<s['convergence_tolerance']
    print(ver, 'cycles',n,'steps',int(hist[:n,1].sum()), 'RMSE mmHg',hist[:n,0].round(5),'sec',round(time.perf_counter()-start,2),flush=True)
    return dict(t=t,SI=out,labels=np.array([x['label'] for x in items]),cycles=hist[:n],
                loss=loss,digests=np.array([hashlib.sha256(k).hexdigest() for k in (config,inlet,library.read_bytes())]))
def run(ver,dest,lib):
    if not dest.resolve().is_relative_to(RESULTS.resolve()):raise ValueError('path')
    if dest.exists():raise FileExistsError('Use a fresh results directory, will not overwrite '+str(dest))
    sol=solve(ver,lib)
    dest.parent.mkdir(exist_ok=True,parents=True)
    with dest.open('xb') as f:np.savez_compressed(f,**sol)
if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('versions',nargs='+')
    p.add_argument('--lib',default='bridge_c.dll')
    p.add_argument('--batch',default='run01')
    a=p.parse_args()
    for v in a.versions:run(v,RESULTS/a.batch/(v+'.npz'),ROOT/'tools'/a.lib)

