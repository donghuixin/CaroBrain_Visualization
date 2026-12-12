"""Streamlines integrated independently inside each published tetrahedral velocity field."""
from common import *
from vtkmodules.vtkIOXML import vtkXMLUnstructuredGridReader,vtkXMLPolyDataReader
from vtkmodules.vtkFiltersCore import vtkProbeFilter
from vtkmodules.vtkFiltersFlowPaths import vtkStreamTracer
from vtkmodules.vtkCommonDataModel import vtkPolyData
from vtkmodules.vtkCommonCore import vtkPoints
from vtkmodules.vtkCommonMath import vtkRungeKutta4
from vtkmodules.util.numpy_support import vtk_to_numpy as arr, numpy_to_vtk
from scipy.spatial import cKDTree
SOURCE=ROOT/'assets/source/Eulzer-2.0.1-K012'
def load(suffix):
    r=vtkXMLPolyDataReader() if suffix.endswith('vtp') else vtkXMLUnstructuredGridReader()
    r.SetFileName(str(next(SOURCE.glob('*'+suffix))))
    r.Update()
    return r.GetOutput()
def pointset(p):
    pts=vtkPoints()
    pts.SetData(numpy_to_vtk(np.ascontiguousarray(p,dtype=np.float64),deep=True))
    poly=vtkPolyData()
    poly.SetPoints(pts)
    return poly
def trace(grid,key):
    grid.GetPointData().SetActiveVectors(key)
    motion=arr(grid.GetPointData().GetArray(key))
    speed=np.linalg.norm(motion,axis=1)
    rng=np.random.default_rng(165)
    pts=arr(grid.GetPoints().GetData())
    seeds=rng.choice(np.flatnonzero(speed>.045),size=340,replace=False)
    st=vtkStreamTracer()
    st.SetInputData(grid)
    st.SetSourceData(pointset(pts[seeds]))
    st.SetIntegrator(vtkRungeKutta4())
    st.SetComputeVorticity(False)
    st.SetIntegrationDirectionToBoth()
    st.SetIntegrationStepUnit(1)
    st.SetMaximumPropagation(115.)
    st.SetInitialIntegrationStep(.24)
    st.SetMaximumNumberOfSteps(640)
    st.SetTerminalSpeed(.004)
    st.Update()
    poly=st.GetOutput()
    xyz=arr(poly.GetPoints().GetData())
    uv=arr(poly.GetPointData().GetArray(key))
    idx=arr(poly.GetLines().GetConnectivityArray())
    cuts=arr(poly.GetLines().GetOffsetsArray())
    t=arr(poly.GetPointData().GetArray('IntegrationTime'))
    segs=[]
    for a,b in zip(cuts[:-1],cuts[1:]):
        ix=idx[a:b]
        if len(ix)<26:continue
        if t[ix[-1]]<0:ix=ix[::-1]
        line=xyz[ix];vel=uv[ix]
        # Orient streaks along the local vector and preserve relative transport time.
        if (np.diff(line,axis=0)*vel[:-1]).sum()<0:line=line[::-1];vel=vel[::-1]
        sp=np.linalg.norm(vel,axis=1)
        dt=np.linalg.norm(np.diff(line,axis=0),axis=1)/np.maximum(.02,(sp[:-1]+sp[1:])*.5)
        segs.append(np.column_stack([line,sp,np.r_[0,np.cumsum(dt)]]))
    if len(segs)<100:raise ValueError('streamline coverage')
    print(key,'paths',len(segs),'lengths',np.percentile([len(s) for s in segs],[0,50,95]),'speed max',speed.max(),flush=True)
    return np.concatenate(segs),np.cumsum([0]+[len(s) for s in segs]),speed.max()

def compute():
    fluid,wall,center=load('_fluid.vtu'),load('_wss.vtu'),load('centerlines.vtp')
    P=arr(fluid.GetPoints().GetData());V=arr(wall.GetPoints().GetData())
    triangles=arr(wall.GetCells().GetConnectivityArray()).reshape(-1,3)
    assert fluid.GetCellType(0)==10 and wall.GetCellType(0)==5
    dis,near=cKDTree(P).query(V)
    print('mesh',P.shape,V.shape,'match',dis.max(),V.min(0),V.max(0),flush=True)
    if dis.max()>.025:raise ValueError('misaligned flow/wall')
    origin=(V.max(0)+V.min(0))*.5
    def place(p):return (p-origin)[:,[0,2,1]]*[1,1,-1]
    out={'wall':place(V),'wallTri':triangles}
    meta={'case':'K012 · L','center':origin.tolist(),'maxWallOffset':float(dis.max()),'points':len(P),'tetrahedra':fluid.GetNumberOfCells(),'limits':[]}
    pr=vtkProbeFilter()
    pr.SetSourceData(fluid)
    pr.SetInputData(center)
    pr.Update()
    sampled=pr.GetOutput().GetPointData()
    valid=arr(sampled.GetArray('vtkValidPointMask'))>0
    ids=arr(center.GetLines().GetConnectivityArray())
    breaks=arr(center.GetLines().GetOffsetsArray())
    c=arr(center.GetPoints().GetData())
    rad=arr(center.GetPointData().GetArray('MaximumInscribedSphereRadius'))
    for branch,(a,b) in enumerate(zip(breaks[:-1],breaks[1:])):
        idx=ids[a:b]
        seq=np.split(idx,np.where(~valid[idx])[0]+1)
        ix=max(seq,key=len);ix=ix[valid[ix]]
        if len(ix)<100:raise ValueError('invalid centerline')
        spacing=np.linalg.norm(np.diff(c[ix],axis=0),axis=1)
        distance=np.r_[0,np.cumsum(spacing)]
        ix=ix[::3];distance=distance[::3]
        measurements=[place(c[ix]),rad[ix],distance]
        for ph in ['systolic','diastolic']:
            measurements.extend([np.linalg.norm(arr(sampled.GetArray('velocity_'+ph))[ix],axis=1),
                                 arr(sampled.GetArray('pressure_'+ph))[ix]/1000.])
        out['probe'+str(branch)]=np.column_stack(measurements)
        print('branch',branch,'centerline',np.round(out['probe'+str(branch)][::max(1,len(ix)//4),:5],2),'end',np.round(place(c[ix])[-1],2),'max',np.round(out['probe'+str(branch)][:,5:].max(0),3),flush=True)
    assert len(breaks)==3
    for k,ph in enumerate(('systolic','diastolic')):
        key='velocity_'+ph
        shear=arr(wall.GetPointData().GetArray('WSS_'+ph))
        press=arr(fluid.GetPointData().GetArray('pressure_'+ph))[near]/1000.
        lines,offsets,vmax=trace(fluid,key)
        lines[:,:3]=place(lines[:,:3])
        out['paths'+str(k)]=lines
        out['offsets'+str(k)]=offsets
        out['wss'+str(k)]=shear
        out['press'+str(k)]=press
        meta['limits'].append([float(vmax),float(shear.max()),float(press.min()),float(press.max())])
        print(ph,'WSS',np.percentile(shear,[1,50,90,98,100]),'pressure kPa',np.percentile(press,[0,50,100]))
    return encoded(out,meta)

if __name__=='__main__':
    write_set(ROOT/'_work/neuro_local','flow',compute())

