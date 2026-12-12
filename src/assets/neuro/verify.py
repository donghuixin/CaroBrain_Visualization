"""Read-only verification. Recompute the network and validate geometry, pressure,
periodic samples and time-dependent K012 pathlines in their original tetrahedra.
"""
from transient import unpack, load, arr, vtkProbeFilter, pointset
from common import *
from contour import filter_faces
from wave import solve
import argparse, re

def verify(d):
    info,b=unpack(d,'brain')
    meta,part=unpack(d,'traces')
    flow,data=unpack(d,'flow')
    for table in [b,part,data]:
        assert all(np.isfinite(field).all() for field in table.values())
    v,f=part['clean'].reshape(-1,3),part['cleanTri'].reshape(-1,3)
    assert len(filter_faces(v,f)[1])==len(f)
    assert part['lineIndex'][-1]*5==part['lines'].size
    assert part['zone'].size==len(v)
    assert data['radial'].shape==data['wall'].shape
    solution=solve()
    for key,name in [('flowRate','Q'),('pressure','P')]:
        a=part[key].reshape(33,3,-1)
        assert np.allclose(a,solution[name],atol=1.e-5)
    q=part['flowRate'].reshape(33,3,-1)
    err=abs(q[4,2]-q[9,0]-q[10,0]).max()
    assert err<1.e-5
    assert meta['model']['meanBalanceError']<1e-8
    assert flow['maxWallOffset']<.025 and flow['peak']==int(q[4,2].argmax())
    path=data['unsteady'].reshape(-1,5)
    assert data['unsteadyIndex'][-1]==len(path)
    assert np.all(np.diff(data['unsteadyIndex'].astype(int))>1)
    mask=np.ones(len(path)-1,bool)
    mask[data['unsteadyIndex'][1:-1]-1]=False
    assert np.max(abs(np.diff(path[:,4])[mask]-.0025))<2e-6
    test=vtkProbeFilter()
    test.SetSourceData(load('_fluid.vtu'))
    test.SetInputData(pointset(path[:,[0,2,1]]*[1,-1,1]+flow['center']))
    test.Update()
    outside=(arr(test.GetOutput().GetPointData().GetArray('vtkValidPointMask'))==0).sum()
    assert outside==0
    print(info['subject'],len(v),'vertices',len(f),'triangles, closed edge check and connectivity OK')
    print('33 x 3 x 256 Q/P. LCCA junction max error (mL/s)',err)
    print('distal LCCA mL/s',q[4,2].min(),q[4,2].mean(),q[4,2].max())
    print('K012:',len(data['unsteadyIndex'])-1,'tracks,',len(path),'samples outside:',outside)
    print('OK')

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--version',default='v1')
    args=parser.parse_args()
    if not re.fullmatch(r'v[0-9]+',args.version):raise SystemExit('Invalid version')
    cfg=json.loads((ROOT/'config/neuro'/(args.version+'.json')).read_text(encoding='utf8'))
    data=cfg.get('dataVersion',args.version)
    if not re.fullmatch(r'v[0-9]+',data):raise SystemExit('Invalid assets')
    verify(ROOT/'assets/prepared/neuro'/data)
