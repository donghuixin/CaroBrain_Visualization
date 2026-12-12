"""IXI165 specific T1 tissue envelope and TOF surface in a common millimetre frame."""
from common import *
import nibabel as nib, scipy.ndimage as nd
from skimage import measure
import fast_simplification
from scipy import sparse
SOURCE=ROOT/'assets/source/IXI165'

import SimpleITK as sitk
def register():
 sitk.ProcessObject.SetGlobalDefaultNumberOfThreads(6)
 t=sitk.ReadImage(str(next(SOURCE.glob('*T1.nii.gz'))),sitk.sitkFloat32)
 m=sitk.ReadImage(str(next(SOURCE.glob('*MRA.nii.gz'))),sitk.sitkFloat32)
 m=sitk.Clamp(m,upperBound=90)
 initial=sitk.Euler3DTransform()
 initial.SetCenter(m.TransformContinuousIndexToPhysicalPoint([255,255,50]))
 reg=sitk.ImageRegistrationMethod()
 reg.SetMetricAsMattesMutualInformation(numberOfHistogramBins=42)
 reg.SetMetricSamplingStrategy(reg.RANDOM)
 reg.SetMetricSamplingPercentagePerLevel([.085,.028,.009],165)
 reg.SetInterpolator(sitk.sitkLinear)
 reg.SetOptimizerAsRegularStepGradientDescent(learningRate=1.0,minStep=.008,numberOfIterations=85,relaxationFactor=.6)
 reg.SetOptimizerScalesFromPhysicalShift()
 reg.SetShrinkFactorsPerLevel([4,2,1])
 reg.SetSmoothingSigmasPerLevel([1.8,1.0,.5])
 reg.SmoothingSigmasAreSpecifiedInPhysicalUnitsOn()
 reg.SetInitialTransform(initial,inPlace=True)
 reg.Execute(m,t)
 a=np.eye(4)
 a[:3,:3]=np.reshape(initial.GetMatrix(),(3,3))
 a[:3,3]=initial.TransformPoint([0.,0.,0.])
 flip=np.diag([-1.,-1.,1.,1.])
 print('MI',reg.GetMetricValue(),initial.GetParameters(),flush=True)
 return flip@a@flip

def largest(a):
    ids,n=nd.label(a)
    return ids==np.argmax(np.bincount(ids.ravel())[1:])+1

def tissue(v):
    # Local tissue reference partially compensates for receive-field nonuniformity.
    sub=v[::3,::3,::3]
    ref=nd.gaussian_filter(nd.percentile_filter(sub,88,size=11),2)
    norm=v/nd.zoom(np.maximum(ref,300),np.array(v.shape)/np.array(ref.shape),order=1,mode='nearest')
    seeds=nd.gaussian_filter(norm,.8)>.59
    # Subject-specific bounds on inferior face / neck in canonical voxel indices.
    seeds[:,:,:77]=False
    seeds[:,130:,:118]=False
    seeds[:,103:,:90]=False
    core=largest(nd.binary_erosion(seeds,iterations=4))
    allow=(norm>.50)
    allow[:,:,:74]=False
    allow[:,137:,:112]=False
    allow[:,113:,:85]=False
    grown=nd.binary_dilation(core,iterations=12,mask=allow)
    mask=largest(nd.gaussian_filter(grown.astype('f'),.72)>.5)
    return nd.binary_fill_holes(mask)

def xyz(a,p):
    return np.asarray(p) @ a[:3,:3].T+a[:3,3]

def smooth(v,f,n):
    pairs=np.vstack([f[:,[0,1]],f[:,[1,2]],f[:,[2,0]]])
    m=sparse.csr_matrix((np.ones(len(pairs),dtype='f'),(pairs[:,0],pairs[:,1])),shape=(len(v),len(v)))
    m=m+m.T
    m=sparse.diags(1/np.maximum(m.sum(1).A1,1))@m
    for _ in range(n):
        v+=.54*(m@v-v)
        v-=.51*(m@v-v)
    return v

def surface(field,a,level,count,steps):
    v,f,_,_=measure.marching_cubes(np.pad(field,1),level,allow_degenerate=False)
    v=xyz(a,v-1)
    if len(f)>count:
        v,f=fast_simplification.simplify(np.ascontiguousarray(v),np.ascontiguousarray(f,dtype=np.int32),target_count=count)
    v=smooth(v,f,steps)
    # Orient outer faces by signed volume.
    tri=v[f]
    if (tri[:,0]*np.cross(tri[:,1],tri[:,2])).sum()<0:f=f[:,::-1]
    return v,f

def neural():
    t=nib.as_closest_canonical(nib.load(next(SOURCE.glob('*T1.nii.gz'))))
    m=nib.as_closest_canonical(nib.load(next(SOURCE.glob('*MRA.nii.gz'))))
    tr=register()
    ma=tr@m.affine
    mask=tissue(np.asarray(t.dataobj,dtype='f'))
    ml=float(mask.sum()*abs(np.linalg.det(t.affine[:3,:3]))/1000)
    print('brain ml',ml,flush=True)
    if not 1150<ml<1750:raise ValueError('tissue extent check failed')
    vb,fb=surface(nd.gaussian_filter(mask.astype('f'),1.04),t.affine,.48,255000,6)
    dens=nd.gaussian_filter(mask.astype('f'),4.5)
    occ=nd.map_coordinates(dens,xyz(np.linalg.inv(t.affine),vb).T,order=1)
    print('brain surface',len(vb),np.percentile(occ,[2,50,98]),flush=True)
    img=np.asarray(m.dataobj,dtype='f')
    score=img-np.maximum(46,nd.gaussian_filter(img,(4,4,2.4)))
    def big(a,cut):
        lab,n=nd.label(a,np.ones((3,3,3)))
        sizes=np.bincount(lab.ravel());sizes[0]=0
        return (sizes>cut)[lab]
    base=big((img>=83)&(score>32),6200)
    # Grow only to weaker measured signal near brain tissue. Avoid connecting the
    # two primary vascular trees across ambiguous gaps or the high orbital signal.
    near=nd.binary_dilation(mask,iterations=4)
    weak=(img>=74)&(score>25)
    weak[:,326:,:55]=False
    ids=np.argwhere(weak)
    ok=nd.map_coordinates(near.astype('u1'),xyz(np.linalg.inv(t.affine)@ma,ids).T,order=0)
    weak[tuple(ids[ok==0].T)]=False
    extra=nd.binary_dilation(base,np.ones((3,3,3)),iterations=32,mask=weak|base)&~base
    # Display extension layer is separate. Thin branches must have voxel support.
    ext=big(extra,14)
    print('TOF',base.sum(),ext.sum(),flush=True)
    def tubes(binary):
        strength=nd.gaussian_filter(binary.astype('f'),(.68,.68,.46))
        return surface(strength,ma,.307,238000,9)
    va,fa=tubes(base)
    ve,fe=tubes(ext|(base&nd.binary_dilation(ext,iterations=2)))
    center=(vb.min(0)+vb.max(0))/2
    def out(q):
        return (q-center)[...,[0,2,1]]*[1,1,-1]
    print('ranges',out(vb).min(0),out(vb).max(0),out(va).min(0),out(va).max(0),len(va),len(ve),flush=True)
    return encoded({'brain':out(vb),'brainTri':fb,'ao':occ,'arteries':out(va),'arteriesTri':fa,'fine':out(ve),'fineTri':fe},
        dict(subject='IXI165-HH-1589',registrationRAS=tr.tolist(),mraToT1=ma.tolist(),centerRAS=center.tolist(),
            tissueMaskML=ml,primaryVoxels=int(base.sum()),weakVoxels=int(ext.sum())))

