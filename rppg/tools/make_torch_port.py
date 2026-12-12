# Writes FacePhysTorch.py: open-rppg's FacePhys.py with the Keras backend switched to PyTorch.
# Usage: python make_torch_port.py OPEN_RPPG_DIR   (the installed "rppg" package folder of open-rppg 0.1.1)
import sys
s = open(sys.argv[1] + "/models_code/FacePhys.py").read()
s = s.replace('os.environ["KERAS_BACKEND"] = "jax"', 'os.environ["KERAS_BACKEND"] = "torch"')
shim = '''
# The step() path uses only keras.ops. JAX is needed only by the chunked training path, which runs once
# on zeros while the layers build; these stand-ins let that path execute under PyTorch.
class _Lax:
    @staticmethod
    def scan(fn, state, xs, unroll=1):
        ys = []
        for i in range(xs.shape[0]):
            state, y = fn(state, xs[i]); ys.append(y)
        return state, ops.stack(ys)
class jax:
    lax = _Lax
    @staticmethod
    def remat(f): return f
jnp = ops
'''
s = s.replace("import jax\nfrom jax import numpy as jnp\n", shim)
s = s.replace("'mixed_float16'", "'float32'")
s = s.replace("x *= mask\n", "x = x * ops.convert_to_tensor(mask)\n")
s = s.replace("x_segsum -= ops.exp(ops.array(1000)*mask)-1", "x_segsum = x_segsum - (ops.exp(ops.convert_to_tensor(1000.*mask))-1)")
open("FacePhysTorch.py", "w").write(s)
