"""Periodic linear 1-D elastic transmission lines, with matched RCR outlets.
Input and segment IDs: openBF 2.8.0 alastruey2007. Not an openBF run.
"""
from common import *
from scipy.interpolate import PchipInterpolator
import yaml

BASE = ROOT/'assets/source/openBF-2.8.0/models/alastruey2007'
# Table 1, Alastruey et al., J Biomech 40, 1794 (2007). Wall thickness in mm.
H = np.array([1.63,1.26,.80,1.15,.63,.63,.67,1.10,.67,.38,.50,.50,.38,.34,
              .67,.67,.34,.50,.18,.18,.50,.40,.36,.36,.29,.29,.27,.27,
              .30,.30,.19,.26,.26]) * .001

def solve(n=256, harmonics=64):
    cfg = yaml.safe_load((BASE/'circle_of_willis.yaml').read_text())
    net = cfg['network']
    assert len(net)==33 and all(int(s['label'].split('-')[0])==i+1 and s['Rp']==s['Rd'] for i,s in enumerate(net))
    source = np.loadtxt(BASE/'circle_of_willis_inlet.dat')
    period = source[-1,0]
    # Inlet digitization can have unordered or duplicate timestamps.
    t,idx=np.unique(source[:,0],return_index=True)
    q0=PchipInterpolator(t,source[idx,1])(np.arange(4096)*period/4096)
    excitation=np.fft.rfft(q0)/len(q0)
    # A periodic 7 ms Gaussian removes sub-sample digitisation noise and
    # regularises the slope at valve opening without changing mean inflow.
    excitation *= np.exp(-.5*(2*np.pi*.007*np.arange(len(excitation))/period)**2)
    rho,mu=cfg['blood']['rho'],cfg['blood']['mu']
    col=lambda key:np.array([s[key] for s in net])
    r=col('Rp')
    A=np.pi*r**2
    c=np.sqrt(col('E')*H/(1.5*rho*r))
    inert=rho/A
    elastic=A/(rho*c**2)
    drag=2*np.pi*(col('gamma profile')+2)*mu/A**2
    src,dst=col('sn')-1,col('tn')-1
    nn=dst.max()+1
    ends=[(i,seg) for i,seg in enumerate(net) if 'outlet' in seg]
    qspec=[];pspec=[];errors=[]; balance=0.
    for k in range(harmonics+1):
        w=2j*np.pi*k/period
        z=drag+w*inert
        g=np.sqrt(z*w*elastic)
        a=g*col('L')
        # Flow at each end leaving its network node. Evaluate DC exactly.
        same=1/(z*col('L')) if k==0 else g/(z*np.tanh(a))
        cross=-same if k==0 else -g/(z*np.sinh(a))
        m=np.zeros((nn,nn),complex)
        for rows,cols,values in [(src,src,same),(dst,dst,same),(src,dst,cross),(dst,src,cross)]:
            np.add.at(m,(rows,cols),values)
        for i,seg in ends:
            rp=rho*c[i]/A[i]
            rd=seg['R1']-rp
            assert rd>0
            m[dst[i],dst[i]]+=1/(rp+rd/(1+w*rd*seg['Cc']))
        rhs=np.zeros(nn,complex);rhs[0]=excitation[k]
        p=np.linalg.solve(m,rhs)
        qi=same*p[src]+cross*p[dst]
        qo=-same*p[dst]-cross*p[src]
        # Check independently reconstructed nodal continuity.
        res=-rhs
        np.add.at(res,src,qi);np.add.at(res,dst,-qo)
        for i,seg in ends:
            rp=rho*c[i]/A[i]; rd=seg['R1']-rp
            res[dst[i]]+=p[dst[i]]/(rp+rd/(1+w*rd*seg['Cc']))
        errors.append(abs(res).max()/excitation[0].real)
        if k==0: balance=abs(qi[0]-sum(qo[i] for i,_ in ends))/abs(qi[0])
        # State at inlet, midpoint and outlet of each uniform artery.
        qmid=(qi+qo)/(2*np.cosh(a/2))
        pmid=(p[src]+p[dst])/(2*np.cosh(a/2))
        qspec.append([qi,qmid,qo]);pspec.append([p[src],pmid,p[dst]])
    def samples(spec):
        return np.fft.irfft(np.array(spec)*n,n=n,axis=0).transpose(2,1,0)
    q=samples(qspec)*1.e6
    p=samples(pspec)/133.322368
    assert max(errors)<1e-8 and balance<1e-8 and p.min()>0 and np.isfinite(q).all()
    return dict(period=float(period),n=n,harmonics=harmonics,segments=[s['label'] for s in net],
                meanInletMLs=float(q[0,0].mean()),maxNodeResidual=float(max(errors)),
                meanBalanceError=float(balance),Q=q,P=p)

def waves():
    result=solve()
    check=solve(512,104)
    for k in ['Q','P']:
        err=float(np.max(abs(result[k]-check[k][:,:,::2])))
        result[k+'RefinementMax']=err
    assert result['QRefinementMax']<.2 and result['PRefinementMax']<.05
    for sid in [5,10,11,22,23,24,25,26,32]:
        print(sid,[(round(x.min(),2),round(x.mean(),2),round(x.max(),2)) for x in
                   [result[k][sid-1,1] for k in ['Q','P']]])
    return result
if __name__=='__main__':
    v=waves()
    print({k:x for k,x in v.items() if k not in ('Q','P','segments')})
