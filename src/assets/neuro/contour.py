"""Create a single continuous, display-only envelope from IXI165 centreline paths.
The segmentation stays intact in brain.bin. No diameter or solver uses this mesh.
"""
from brain import *
from scipy.spatial import cKDTree
from scipy.interpolate import CubicSpline

def filter_faces(v,f):
    # Decimation occasionally leaves an opposing two-triangle fin.
    _,ids,counts=np.unique(np.sort(f,axis=1),axis=0,return_inverse=True,return_counts=True)
    f=f[counts[ids]==1]
    used,indices=np.unique(f.ravel(),return_inverse=True)
    f=indices.reshape(-1,3)
    edges=np.vstack([f[:,[0,1]],f[:,[1,2]],f[:,[2,0]]])
    assert (np.unique(np.sort(edges,axis=1),axis=0,return_counts=True)[1]==2).all()
    assert sparse.csgraph.connected_components(sparse.coo_matrix((np.ones(len(edges)),edges.T)),directed=False)[0]==1
    return v[used],f,used

def contour(routes):
    xyzs=[];territory=[];focus=[];used=set()
    def find(p):
        err,i=min((np.linalg.norm(q[0,:3]-p),i) for i,q in enumerate(routes))
        if err>1.0:raise ValueError(('IXI165 landmarks moved',p,err))
        used.add(i)
        return routes[i]
    def curve(arr,key,main=True,blend=None):
        q=arr[:,:3]
        d=np.r_[0,np.cumsum(np.linalg.norm(np.diff(q,axis=0),axis=1))]
        keep=np.r_[True,np.diff(d)>1e-4]
        x=np.linspace(0,d[-1],max(6,int(d[-1]/.32)+1))
        y=CubicSpline(d[keep],q[keep],bc_type='natural')(x)
        rad=np.interp(x,d,arr[:,3])
        y=nd.gaussian_filter1d(y,3.4 if main else 2.25,axis=0,mode='nearest')
        rad=nd.gaussian_filter1d(rad,8 if main else 4.5,mode='nearest')+.105
        if blend is not None:
            knots,values=blend
            rad=.36*rad+.64*np.interp(x,knots,values)
        if main and key in (11,12,22):
            # Short inferior extension avoids the source slab's abrupt planar cut.
            axis=y[0]-y[12];axis/=np.linalg.norm(axis)
            ext=np.arange(11.,0.,-.32)
            y=np.vstack([y[0]+axis*ext[:,None],y]);rad=np.r_[np.full(len(ext),rad[0]),rad]
            x=np.r_[-ext,x]
        if not main:
            rad*=np.interp(x,[0,max(.4,x[-1]-3),x[-1]],[1,1,.66])
        which=np.full(len(x),key,dtype='u4')
        if key==11:which[x>23]=23
        if key==12:which[x>33]=24
        if key==22:which[x>17]=32
        if key==25:which[x>14]=29
        if key==26:which[x>12]=30
        if key==31:which[:]=31
        if not main:
            prev=np.vstack(xyzs)
            dist,hit=cKDTree(prev[:,:3]).query(y[0])
            if dist>1.65:return
            which[:]=np.concatenate(territory)[hit]
            y[:6]+=(prev[hit,:3]-y[0])*np.linspace(1,0,6)[:,None]
        s=np.r_[0,np.cumsum(np.linalg.norm(np.diff(y,axis=0),axis=1))]
        xyzs.append(np.column_stack((y,rad,s)))
        territory.append(which)
        weight=np.ones(len(s)) if main else np.zeros(len(s))
        if main and key in (11,12,22,33,23,24,25):
            weight*=np.clip((s[-1]-s)/10,0,1)
        if key in (11,12,22):weight*=np.clip(s/7,0,1)
        focus.append(weight)
        return y
    def nearest(q,p):return q[np.argmin(np.linalg.norm(q[:,:3]-p,axis=1)),:3]
    def join(start,end,rad,idx,offset):
        # Modelled PCoA or short ACoA. Endpoints are on the reconstructed trunks.
        t=np.linspace(0,1,26)[:,None]
        q=start*(1-t)+end*t+4*t*(1-t)*np.array(offset)
        return curve(np.c_[q,np.full(len(q),rad-.105)],idx)
    r=find([6.3,-39.8,-17.5])
    l=find([-13.4,-39.9,-17.2])
    ba=find([2.8,-39.9,-5.2])
    pc=find([-4.6,-28,-6.6])
    # Suppress a 1.5 mm hairpin of the right ICA skeleton caused by TOF dropout.
    right=curve(np.vstack([r[:23],r[33:]]),12,blend=([0,20,29,39,57,90,127],[2.22,2,1.95,1.56,1.33,.92,.69]))
    left=curve(l,11,blend=([0,16,23,38,52,86,127],[2.25,2.03,1.97,1.48,1.27,.91,.69]))
    postL=curve(ba,22,blend=([0,16,24,34,64,90],[1.72,1.63,1.23,1.12,1,.72]))
    postR=curve(pc,33,blend=([0,10,30,60,90],[1.28,1.22,1.09,.87,.70]))
    al=curve(find([-15,-23.6,-22]),25,blend=([0,15,40,85],[1.20,1.16,1,.68]))
    ar=curve(np.vstack([find([7.5,-18.6,-24]),find([-2.5,-16.2,-31.4])[::-1],
                        find([-3.4,-15.7,-31.6])]),26,blend=([0,12,31],[1.16,1.04,.9]))
    join(nearest(al,[-6,-18,-30]),nearest(ar,[-2,-16,-31]),.83,31,[0,.45,.05])
    join(nearest(postL,[-8,-22,-8]),nearest(left,[-14,-24,-22]),.87,19,[-1.7,.45,0])
    join(nearest(postR,[3,-22,-6]),nearest(right,[7,-23,-24]),.85,20,[1.7,-.25,0])
    curve(find([19.7,-21.8,-29]),24)
    curve(find([-32.7,-23.5,-23.4]),23)
    # Discard short skeletal loops in the skull base. Preserve supported distal
    # branches, snapping their roots only within the measured neighbourhood.
    for i,q in enumerate(routes):
        if i in used or q[-1,4]<6.4:continue
        if np.linalg.norm((q[0,:3]-[-3,-25,-21])/[22,20,24])<1.03:continue
        curve(q,0,False)
    pts=np.vstack(xyzs);group=np.concatenate(territory);weight=np.concatenate(focus)
    step=.34
    origin=pts[:,:3].min(0)-4
    shape=np.ceil((pts[:,:3].max(0)+4-origin)/step).astype(int)
    field=np.full(shape,-1.,dtype='f')
    for x,y,z,rad,_ in pts:
        c=(np.array([x,y,z])-origin)/step
        limit=(rad+1.)/step
        a,b=np.maximum(0,np.floor(c-limit).astype(int)),np.minimum(shape,np.ceil(c+limit).astype(int))
        u,v,w=[((np.arange(i,j)-k)*step)**2 for i,j,k in zip(a,b,c)]
        block=field[tuple(slice(i,j) for i,j in zip(a,b))]
        np.maximum(block,rad-np.sqrt(u[:,None,None]+v[None,:,None]+w[None,None,:]),out=block)
    nd.gaussian_filter(field,.73,output=field)
    ids,n=nd.label(field>0)
    sizes=np.bincount(ids.ravel());sizes[0]=0
    seed=np.argmax(sizes)
    print('network pieces',n,'largest fraction',sizes[seed]/sizes.sum(),flush=True)
    if sizes[seed]<sizes.sum()*.98:raise ValueError('disconnected arterial network')
    if n>1:field[(ids!=seed)&(ids>0)]=-1
    del ids
    tf=np.diag([step,step,step,1.]);tf[:3,3]=origin
    v,f=surface(field,tf,0,206000,10)
    del field
    v,f,_=filter_faces(v,f)
    tree=cKDTree(pts[:,:3])
    _,near=tree.query(v,k=10)
    importance=weight[near].mean(1)
    # Blend branch transitions across the mesh, using a physical focus volume.
    extent=np.linalg.norm((v-[-3,-23,-20])/[47,40,41],axis=1)
    importance*=np.clip((1.13-extent)/.37,0,1)
    print('display',len(xyzs),len(pts),len(v),len(f),flush=True)
    return dict(clean=v,cleanTri=f,zone=group[near[:,0]].astype('f'),importance=importance,
        lines=pts,lineIndex=np.cumsum([0]+[len(q) for q in xyzs]),
        lineZone=group,lineFocus=weight*np.clip((1.13-np.linalg.norm((pts[:,:3]-[-3,-23,-20])/[47,40,41],axis=1))/.37,0,1))
