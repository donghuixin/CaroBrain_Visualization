"""Derive illustrative short tracers from IXI165 skeletons, not velocity data."""
from brain import *
from skimage.morphology import skeletonize
from scipy.spatial import cKDTree

def paths(meta):
    m=nib.as_closest_canonical(nib.load(next(SOURCE.glob('*MRA.nii.gz'))))
    img=np.asarray(m.dataobj,dtype='f')
    score=img-np.maximum(46,nd.gaussian_filter(img,(4,4,2.4)))
    ids,_=nd.label((img>=83)&(score>32),np.ones((3,)*3))
    counts=np.bincount(ids.ravel());counts[0]=0
    mask=counts[ids]>6200
    assert int(mask.sum())==meta['primaryVoxels']
    st=np.array([91,46,0])
    a=mask[91:420,46:440,:]
    pts=np.argwhere(skeletonize(a,method='lee'))
    sp=np.array(m.header.get_zooms())
    r=nd.distance_transform_edt(a,sampling=sp)[tuple(pts.T)]
    vox=pts+st
    world=xyz(np.array(meta['mraToT1']),vox)-meta['centerRAS']
    loc=world[:,[0,2,1]]*[1,1,-1]
    edges=cKDTree(pts).query_pairs(1.74,output_type='ndarray')
    l=np.linalg.norm(loc[edges[:,1]]-loc[edges[:,0]],axis=1)
    network=sparse.coo_matrix((l,(edges[:,0],edges[:,1])),shape=(len(pts),len(pts))).tocsr()
    tree=cKDTree(vox)
    # Choose inferior inflow landmarks without inferring anatomical connections.
    seeds=tree.query([[232,277,1],[276,271,1],[265,247,1]])[1]
    dist,parent,roots=sparse.csgraph.dijkstra(network,indices=seeds,directed=False,min_only=True,return_predecessors=True)
    records=[]
    for label,ref in [('基底动脉区',[255,250,8]),('大脑中动脉区',[300,290,28]),('大脑前动脉区',[250,314,41])]:
        d,i=tree.query(ref)
        assert d<9
        records.append(dict(label=label,xyz=loc[i].tolist(),voxel=vox[i].tolist(),signal=float(img[tuple(vox[i])])))
    paths=[];taken=set()
    for root in np.argsort(-dist):
        if not np.isfinite(dist[root]) or root in taken:continue
        idx=[root]
        while parent[idx[-1]]>=0:
            idx.append(parent[idx[-1]])
            if idx[-1] in taken:break
        taken.update(idx)
        if len(idx)<6:continue
        q=np.asarray(idx[::-1])
        curve=nd.gaussian_filter1d(loc[q],1.1,axis=0,mode='nearest')
        rad=nd.gaussian_filter1d(r[q],1.65)
        d=np.r_[0,np.cumsum(np.linalg.norm(np.diff(curve,axis=0),axis=1))]
        if d[-1]<4.0:continue
        paths.append(np.column_stack((curve,rad,d)))
    print('traces',len(paths),'landmarks',records,flush=True)
    assert len(paths)>10
    from contour import contour
    from wave import waves
    display=contour(paths)
    model=waves()
    display.update(paths=np.vstack(paths),offsets=np.cumsum([0]+[len(x) for x in paths]),
                   flowRate=model.pop('Q'),pressure=model.pop('P'))
    return encoded(display,dict(markers=records,model=model))

if __name__=='__main__':
    out=ROOT/'_work/neuro_local'
    b=out/'brain.json'
    if '--reuse-v1' in sys.argv:b=ROOT/'assets/prepared/neuro/v1/brain.json'
    if not b.exists():write_set(out,'brain',neural())
    write_set(out,'traces',paths(json.loads(b.read_text(encoding='utf8'))))

