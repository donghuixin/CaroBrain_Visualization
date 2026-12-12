"""Negative control. Same network, same inlet, only turn off the three-way loss law."""
from reproduce import ROOT,RESULTS,solve
from acquire import emit
import sys,re
if __name__=='__main__':
    from compare import align,metrics
    batch=sys.argv[1]
    assert re.fullmatch('[A-Za-z0-9_-]+',batch)
    library=ROOT/'tools'/(sys.argv[2] if len(sys.argv)>2 else 'bridge_c.dll')
    sol=solve('v5',library,loss=0)
    x,y,info=align('v5',sol)
    m=metrics(x,y)
    emit(RESULTS/batch/'control-v5.json',dict(case='v5',loss=False,cycles=sol['cycles'].tolist(),
         hashes=sol['digests'].tolist(),reference='v5 baseline with losses',fields=m))
    print(m)
