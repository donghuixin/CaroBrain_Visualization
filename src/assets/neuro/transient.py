"""Transport in two spatial CFD velocity modes driven by a periodic 1-D solution.
This is an offline reduced reconstruction, not an unsteady Navier-Stokes run.
"""
from cfd import *
import scipy.ndimage as nd
from vtkmodules.vtkCommonDataModel import vtkImageData

def unpack(folder,key):
    meta=json.loads((folder/(key+'.json')).read_text('utf8'))
    raw=(folder/(key+'.bin')).read_bytes()
    if hashlib.sha256(raw).hexdigest()!=meta['sha256']:raise ValueError('corrupt '+key)
    return meta,{k:np.frombuffer(raw,dtype=kind,count=n,offset=o) for k,(o,n,kind) in meta['fields'].items()}

def transport(q):
    # Drive a convex combination of the two incompressible simulation snapshots.
    # All nodes share a single time-dependent coefficient, preserving the two
    # spatial fields' divergence behaviour before resampling.
    ratio=(q-q.min())/(q.max()-q.min())
    fluid=load('_fluid.vtu')
    v=arr(fluid.GetPoints().GetData())
    origin=v.min(0)-.5
    spacing=.215
    shape=(np.ceil((v.max(0)-origin+.5)/spacing).astype(int)+1)
    grid=vtkImageData();grid.SetOrigin(origin);grid.SetSpacing(*([spacing]*3))
    grid.SetDimensions(*map(int,shape))
    query=vtkProbeFilter();query.SetSourceData(fluid);query.SetInputData(grid);query.Update()
    attrs=query.GetOutput().GetPointData()
    print('probe grid',shape,flush=True)
    mode=[]
    for ph in ['diastolic','systolic']:
        mode.append(arr(attrs.GetArray('velocity_'+ph)).reshape((*shape[::-1],3)).transpose(3,2,1,0).astype('f'))
    a,b=mode
    def velocity(pos,w):
        c=((pos-origin)/spacing).T
        return np.array([nd.map_coordinates(x,c,order=1)*(1-w)+nd.map_coordinates(y,c,order=1)*w for x,y in zip(a,b)]).T
    rng=np.random.default_rng(165012)
    uv=arr(fluid.GetPointData().GetArray('velocity_systolic'))
    pool=np.flatnonzero(np.linalg.norm(uv,axis=1)>.08)
    n=1150
    starts=v[rng.choice(pool,n,replace=False)]
    birth=rng.uniform(0,1,n)
    dt=.0005
    def weight(t):
        u=(t%1)*len(ratio);j=np.floor(u).astype(int)
        return (1-(u-j))*ratio[j%len(ratio)]+(u-j)*ratio[(j+1)%len(ratio)]
    def run(sign):
        pos=starts.copy();t=birth.copy()
        valid=np.ones(n,dtype=bool)
        history=[]
        for step in range(433):
            speed=velocity(pos,weight(t))
            mag=np.linalg.norm(speed,axis=1)
            valid &= mag>.018
            if step%5==0:
                history.append(np.column_stack((pos,mag*valid,t)))
            half=pos+speed*(500*dt*sign)
            slope=velocity(half,weight(t+.5*dt*sign))
            valid &= np.linalg.norm(slope,axis=1)>.015
            pos+=slope*(1000*dt*sign)
            t+=dt*sign
        return np.stack(history,axis=1)
    trajectories=np.concatenate([run(-1)[:,::-1],run(1)[:,1:]],axis=1)
    curves=[a[a[:,3]>0] for a in trajectories]
    curves=[r for r in curves if len(r)>=9]
    lines=np.vstack(curves)
    assert len(curves)>600 and 0<lines[:,3].max()<=np.linalg.norm(uv,axis=1).max()+1e-5
    # Verify the exported samples against the source tetrahedra, clipping any
    # terminal samples which escaped the lumen at a grid boundary.
    test=vtkProbeFilter();test.SetSourceData(fluid);test.SetInputData(pointset(lines[:,:3]));test.Update()
    good=arr(test.GetOutput().GetPointData().GetArray('vtkValidPointMask')).astype(bool)
    valid=[]
    for seg,inside in zip(curves,np.split(good,np.cumsum([len(c) for c in curves])[:-1])):
        for block in np.split(seg,np.flatnonzero(~inside)+1):
            if len(block)>9:valid.append(block[:-1] if not inside.all() else block)
    packed=np.vstack(valid)
    assert all(np.allclose(np.diff(s[:,4]),.0025) for s in valid)
    print('pathlines',len(valid),len(packed),'boundary exclusions',(~good).sum(),flush=True)
    return packed,np.cumsum([0]+[len(c) for c in valid]),int((~good).sum())

def build():
    out=ROOT/'_work/neuro_local'
    info,data=unpack(out,'traces')
    assert info['model']['period']==1
    # Distal left CCA, node 6, upstream of the bifurcation.
    q=data['flowRate'].reshape(33,3,-1)[4,2]
    meta,fields=unpack(ROOT/'assets/prepared/neuro/v1','flow') if '--reuse-v1' in sys.argv else (None,None)
    if meta is None:
        meta,raw=compute()
        fields={k:np.frombuffer(raw,dtype=kind,count=n,offset=o) for k,(o,n,kind) in meta['fields'].items()}
    p,idx,discard=transport(q)
    p[:,:3]=(p[:,:3]-np.array(meta['center']))[:,[0,2,1]]*[1,1,-1]
    fields.update(unsteady=p,unsteadyIndex=idx)
    meta.update(particleMethod='two-mode RK2',dt=.0005,boundaryExclusions=discard,
                driver='left CCA outlet, normalised Q',peak=int(np.argmax(q)),trough=int(np.argmin(q)))
    # Smooth radial displacements near the bifurcation. These are visual guides.
    wall=fields['wall'].reshape(-1,3)
    probes=np.vstack([fields['probe'+str(i)].reshape(-1,9)[:,:3] for i in range(2)])
    _,ns=cKDTree(probes).query(wall,k=12)
    d=wall-probes[ns].mean(1)
    fields['radial']=d
    write_set(out,'flow',encoded(fields,meta))
if __name__=='__main__':build()

