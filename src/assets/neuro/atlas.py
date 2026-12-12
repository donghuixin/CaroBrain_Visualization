"""Prepare lightweight head and neck layers from the existing Z-Anatomy projects.
Run from Blood. Only writes a new staging pair. No atlas or v1 data are changed.
"""
from common import *
import struct
import fast_simplification
from scipy.spatial import cKDTree

def source(filename):
    with (ROOT/'assets/prepared'/filename).open('rb') as f:
        assert f.read(4)==b'glTF'
        f.seek(12)
        size,kind=struct.unpack('<II',f.read(8))
        assert kind==0x4e4f534a
        m=json.loads(f.read(size))
        f.read(8)
        raw=f.read()
    def content(item,dtype,dimensions):
        view=m['bufferViews'][item['bufferView']]
        assert 'byteStride' not in view
        return np.frombuffer(raw,dtype=dtype,offset=view.get('byteOffset',0)+item.get('byteOffset',0),
                             count=view['byteLength']//np.dtype(dtype).itemsize).reshape(-1,dimensions)
    def access(i):
        obj=m['accessors'][i]
        k=3 if obj['type']=='VEC3' else 1
        dtype={5123:'<u2',5125:'<u4',5126:'<f4'}[obj['componentType']]
        ret=content(obj,dtype,k) if 'bufferView' in obj else np.zeros((obj['count'],k),dtype)
        if 'sparse' in obj:
            sparse=obj['sparse']
            idx=content(sparse['indices'],{5125:'<u4',5123:'<u2'}[sparse['indices']['componentType']],1)
            ret[idx.ravel()]=content(sparse['values'],dtype,k)
        assert len(ret)==obj['count']
        return ret
    def piece(i):
        node=m['nodes'][i]
        assert not set(node).intersection({'translation','scale','rotation','matrix'})
        p=m['meshes'][node['mesh']]['primitives'][0]
        v=access(p['attributes']['POSITION'])*1000
        f=access(p['indices']).reshape(-1,3)
        delta=None
        if 'targets' in p:
            delta=access(p['targets'][0]['POSITION'])*1000
        return v,f,delta
    return m['nodes'],piece

def mesh(parts,budget):
    allV=[];allF=[];n=0
    for v,f,_ in parts:
        allV.append(v);allF.append(f.astype('i')+n);n+=len(v)
    ov=np.vstack(allV)
    v,ids=np.unique(ov.round(4),axis=0,return_inverse=True)
    f=ids[np.vstack(allF)].astype('i')
    f=f[(f[:,0]!=f[:,1])&(f[:,0]!=f[:,2])&(f[:,1]!=f[:,2])]
    if len(f)>budget:
        v,f=fast_simplification.simplify(np.ascontiguousarray(v),np.ascontiguousarray(f),target_count=budget)
    assert f.max()<len(v) and np.isfinite(v).all()
    if parts[0][2] is not None:
        dist,idx=cKDTree(ov).query(v,k=5)
        wt=1/(.001+dist**2)
        d=np.einsum('ij,ijk->ik',wt/wt.sum(1,keepdims=True),parts[0][2][idx])
        # Suppress movement above the cervical segment.
        d[v[:,1]>=74]=0
        assert .20<np.linalg.norm(d,axis=1).max()<.32
    else:d=None
    return v,f,d

def pack(values):
    a=np.ascontiguousarray(values,dtype='<u2').ravel()
    if len(a)%2:a=np.r_[a,np.uint16(0)]
    return a.view('<u4')

def atlas():
    nodes,part=source('neck.glb')
    brain,brain_part=source('brain_envelope.glb')
    assert nodes[19]['name']=='Carotid_L' and nodes[16]['name'].startswith('Internal jugular')
    layers=[
        ('carotid',[19],83500),('jugular',[16],5000),
        ('arteries',[18,76,77,80,84,85,100],205000),
        ('veins',[78,79,81,82,83],95000),
        ('skull',[7,8,93,94,95,98,99],111000),
        ('spine',list(range(9,16)),20000),
        ('organs',[4,5,6,101,102,105,106,107],21000),
        ('eyes',[103,104],8400),('iris',[96,97],3800),
        ('scm',[0],5000),('deep',[1,2,3,70,71,72,73],25000),
        ('muscle',[86,87,91,92],105000),
        ('nerve',[17],5000),('brain',list(range(len(brain))),129000)]
    fields={};info={}
    for key,indices,budget in layers:
        extract=brain_part if key=='brain' else part
        v,f,delta=mesh([extract(i) for i in indices],budget)
        assert abs(v).max()<300
        # 0.01 mm quantisation, all coordinates are millimetres, Y up.
        quant=np.rint(v*100+30000).astype('i')
        # A few sub-quantisation slivers collapse when coordinates are packed.
        aa,bb,cc=quant[f].astype('int64').transpose(1,0,2)
        f=f[np.any(np.cross(bb-aa,cc-aa)!=0,axis=1)]
        if key=='carotid':f=f[:,::-1].copy()
        fields[key]=pack(quant)
        fields[key+'Tri']=pack(f) if len(v)<65536 else f
        if delta is not None:fields['morph']=delta
        info[key]=dict(nodes=indices,verts=len(v),triangles=len(f))
        print(key,len(v),len(f),flush=True)
    lines=json.loads((ROOT/'config/centerlines.json').read_text('utf8'))
    for key in ('cca','ica','eca'):
        arr=np.array(lines[key])
        arr=arr[(arr[:,1]>=-67.0)&(arr[:,1]<=70)]
        fields[key]=arr
    return encoded(fields,dict(layers=info,atlas='Z-Anatomy / BodyParts3D',scale=.01,bias=-300,
                               orientation='X left, Y superior, Z anterior',unit='mm',
                               origin=['neck.glb','brain_envelope.glb','config/centerlines.json']))
if __name__=='__main__':
    write_set(ROOT/'_work/neuro_local','atlas',atlas())

