# Reference output from the unmodified open-rppg FacePhys (Keras + JAX), frame-by-frame step path.
# Usage: python reference_jax.py OPEN_RPPG_DIR   (writes ref.npz)
import os, sys, numpy as np
os.environ['KERAS_BACKEND']='jax'; sys.path.insert(0,sys.argv[1]+'/models_code')
import keras, jax
from FacePhys import FacePhys
m=FacePhys([2]*4,[32]*4); m.build((1,1,36,36,3)); m.load_weights(sys.argv[1]+'/weights/FacePhys.rlap.weights.h5')
state=m.init_state((1,1,36,36,3))
rng=np.random.default_rng(0); N=90
frames=rng.integers(0,256,(N,1,1,36,36,3)).astype('float32')/255.
# slow common-mode pulse so the output is not pure noise response
frames=np.clip(frames*0.2+0.5+0.02*np.sin(2*np.pi*1.2*np.arange(N)/30)[:,None,None,None,None,None],0,1).astype('float32')
dts=np.where(np.arange(N)%7==3,1/20,1/30).astype('float32')
ys=[]
for i in range(N):
    y,state=m.step(frames[i],state,dt=float(dts[i])); ys.append(np.asarray(y).ravel())
ys=np.concatenate(ys); print('ref', ys.shape, ys[:5], ys[-3:])
np.savez('./ref.npz',frames=frames,dts=dts,y=ys)
flat=jax.tree_util.tree_leaves(m.init_state((1,1,36,36,3))); print('state leaves',len(flat),[tuple(a.shape) for a in flat][:12], 'params', m.count_params())
