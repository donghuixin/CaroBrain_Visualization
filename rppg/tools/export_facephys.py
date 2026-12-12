# Convert open-rppg FacePhys (rlap weights) to a single-frame ONNX graph with explicit state inputs/outputs.
# Usage: python export_facephys.py OPEN_RPPG_DIR   (after make_torch_port.py and reference_jax.py, in the same folder)
import os, sys, json, numpy as np
os.environ['KERAS_BACKEND']='torch'; sys.path.insert(0,'.')
import torch, keras
from keras import tree
from FacePhysTorch import FacePhys
torch.set_grad_enabled(False)
OUT='./out'; os.makedirs(OUT,exist_ok=True)
m=FacePhys([2]*4,[32]*4); m.build((1,1,36,36,3)); m.load_weights(sys.argv[1]+'/weights/FacePhys.rlap.weights.h5')
state0=m.init_state((1,1,36,36,3)); leaves0=[torch.as_tensor(np.asarray(l.detach().cpu() if hasattr(l,'detach') else l),dtype=torch.float32).contiguous() for l in tree.flatten(state0)]
names=[f's{i:02d}' for i in range(len(leaves0))]
class Step(torch.nn.Module):
    def __init__(s): super().__init__(); s.m=m
    def forward(s, frame, dt, *leaves):
        st=tree.pack_sequence_as(state0, list(leaves))
        y,new=s.m.step(frame.reshape(1,1,36,36,3), st, dt=dt)
        return (y.reshape(1),)+tuple(tree.flatten(new))
w=Step().eval(); frame=torch.rand(1,36,36,3); dt=torch.tensor([1/30])
out=w(frame,dt,*leaves0); assert len(out)==1+len(leaves0) and all(a.shape==b.shape for a,b in zip(out[1:],leaves0))
torch.onnx.export(w,(frame,dt,*leaves0),f'{OUT}/facephys_rlap.onnx',input_names=['frame','dt']+names,output_names=['bvp']+['n'+n for n in names],opset_version=17,dynamo=False,do_constant_folding=True)
blob=np.concatenate([l.numpy().ravel() for l in leaves0]).astype('<f4'); blob.tofile(f'{OUT}/facephys_rlap.state.bin')
json.dump({'frame':[1,36,36,3],'states':[{'name':n,'shape':list(l.shape)} for n,l in zip(names,leaves0)]},open(f'{OUT}/facephys_rlap.json','w'))
print('exported', os.path.getsize(f'{OUT}/facephys_rlap.onnx'), 'bytes; state floats', blob.size)
# verify with onnxruntime against the JAX reference sequence
import onnxruntime as ort, time
sess=ort.InferenceSession(f'{OUT}/facephys_rlap.onnx',providers=['CPUExecutionProvider'])
ref=np.load('./ref.npz'); st=[l.numpy() for l in leaves0]; ys=[]; t=time.time()
for f,d in zip(ref['frames'],ref['dts']):
    o=sess.run(None,{'frame':f.reshape(1,36,36,3),'dt':np.array([d],'float32'),**dict(zip(names,st))}); ys.append(o[0][0]); st=o[1:]
ys=np.array(ys); print('onnx vs jax: max abs diff',np.abs(ys-ref['y']).max(),'corr',np.corrcoef(ys,ref['y'])[0,1],'| ms/frame',(time.time()-t)/len(ys)*1000)
import onnx; g=onnx.load(f'{OUT}/facephys_rlap.onnx'); print('ops',sorted({n.op_type for n in g.graph.node}))
