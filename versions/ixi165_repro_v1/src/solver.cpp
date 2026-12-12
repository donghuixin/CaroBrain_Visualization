// Independent C++ translation for elastic arteries, based on INSIGNEO
// openBF 928c046 (Apache-2.0, copyright 2023 INSIGNEO, see inputs/openBF/LICENSE).
// Modified: memory-only execution, reduced junction system and reconstructed
// three-way junction loss model. No Julia or third party patches are loaded.
#include <vector>
#include <cmath>
#include <algorithm>
#include <map>
#include <array>
#include <stdexcept>
using namespace std;
constexpr double PI=3.14159265358979323846;
inline double sq(double a){return a*a;}
struct Pair {double A,Q;};
struct V {
  bool sealL=false,sealR=false;
  int n,src,dst,sample[5];
  double dx,rest,root,beta,g,k,drag,R1,R2,C,Pc=0;
  vector<Pair> u,y,f;
  double axis[2][3];
  struct Cell {double g,k,beta,rest,root,srcA,srcB;};
  vector<Cell> cell;
  bool tapered=false;
  V(const double *r,double rho,double mu,double rd) {
    src=int(r[0]); dst=int(r[1]); n=int(r[2]); dx=r[3]/n;
    double a=r[4];
    rest=PI*a*a; root=sqrt(rest);
    beta=r[5]*(.2802*exp(-505.3*a)+.1324*exp(-11.14*a))/.75;
    g=beta/(3*rho*a*sqrt(PI)); k=sqrt(1.5*g);
    drag=2*(r[6]+2)*PI*mu/rho;
    R1=r[7]; R2=r[8]; C=r[9];
    for(int j=0;j<6;j++)axis[j/3][j%3]=r[10+j];
    for(int j=0;j<5;j++)sample[j]=max(1,int(nearbyint(n*j*.25)));
    u.assign(n+2,{rest,0});y=u;f=u;
    cell.assign(n+2,{g,k,beta,rest,root,0.,0.});
    // Reproduce the legacy openBF 2.8.0 radius_slope * (i-1) * dx, including
    // the additional dx and the 1e-4 m threshold used for momentum source terms.
    if(rd!=a){
      tapered=abs(rd-a)>1e-4;
      double slope=(rd-a)/(n-1);
      for(int i=1;i<=n;i++){
        double rr=a+(i-1)*slope*dx,A=PI*rr*rr;
        double e=.2802*exp(-505.3*rr),f2=.1324*exp(-11.14*rr);
        double B=r[5]*(e+f2)/.75,G=B/(3*rho*rr*sqrt(PI));
        double dA=2*PI*rr*slope,dT=sqrt(PI)*r[5]*slope*1.3*(e+f2-rr*(505.3*e+11.14*f2));
        cell[i]={G,sqrt(1.5*G),B,A,sqrt(A),.5*B*dA/(A*rho),dT/rho};
        u[i].A=A;
      }
      cell[0]=cell[1];cell[n+1]=cell[n];u[0]=u[1];u[n+1]=u[n];
    }
  }
  double speed(double A,int i) const {return sqrt(1.5*cell[i].g*sqrt(A));}
  double pressure(double A,int i) const {return cell[i].beta*(sqrt(A/cell[i].rest)-1);}
  double cfl(){
    double a=0;
    for(int i=1;i<=n;i++){
      auto &s=u[i]; if(!(s.A>0))throw runtime_error("area");
      a=max(a,abs(s.Q/s.A+speed(s.A,i)));
    }
    return dx/a;
  }
  // The v2.8.0 inlet's two characteristic updates leave area unchanged up
  // to roundoff. The RCR update overwrites A and u, and keeps the pre-step Q.
  void outlet(double dt){
    Pair &s=u[n]; double vel=s.Q/s.A;
    Pc+=dt/C*(s.Q-Pc/R2);
    double root=cell[n].root,k=cell[n].k;
    const double base=vel+4*speed(s.A,n),coeff=cell[n].beta/root;
    double a=s.A;
    for(int i=0;i<10;i++){
      double b=sqrt(a),c=k*sqrt(b);
      double step=(a*R1*(base-4*c)-coeff*(b-root)+Pc)/(R1*(base-5*c)-.5*coeff/b);
      a-=step;if(abs(step)<1.e-15*a)break;
    }
    s.A=a;
  }
  static inline double slope(double m,double x,double p){
    double a=x-m,b=p-x;
    return a*b<=0 ? 0 : copysign(min(min(abs(a),abs(b)),.5*max(abs(a),abs(b))),a);
  }
  inline void flux(const Pair *x,double z) {
    double Al=x[0].A,Ql=x[0].Q;
    for(int i=1;i<=n+1;i++){
      double a=x[i].A,q=x[i].Q;
      double sa=i<=n?slope(x[i-1].A,a,x[i+1].A):0;
      double sqv=i<=n?slope(x[i-1].Q,q,x[i+1].Q):0;
      double Ar=a-sa,Qr=q-sqv;
      double Fl=Ql*Ql/Al+cell[i-1].g*Al*sqrt(Al),Fr=Qr*Qr/Ar+cell[i].g*Ar*sqrt(Ar);
      f[i-1]={.5*(Ql+Qr-z*(Ar-Al)),.5*(Fl+Fr-z*(Qr-Ql))};
      Al=a+sa; Ql=q+sqv;
    }
  }
  // Reconstructed zero-flux boundary, one characteristic on each side.
  void seal(int i,int direction){
    double x=sqrt(sqrt(u[i].A))+direction*u[i].Q/(4*cell[i].k*u[i].A);
    u[i]={sq(sq(x)),0.};
  }
  void wall_flux(const Pair *x){
    if(sealL)f[0]={0.,cell[1].g*x[1].A*sqrt(x[1].A)};
    if(sealR)f[n]={0.,cell[n].g*x[n].A*sqrt(x[n].A)};
  }
  void step(double dt){
    if(sealL){seal(1,-1); u[0]=u[1];}
    if(sealR){seal(n,1); u[n+1]=u[n];}
    double z=dx/dt,r=1./z;
    flux(u.data(),z); wall_flux(u.data());
    for(int i=1;i<=n;i++)y[i]={u[i].A+r*(f[i-1].A-f[i].A),u[i].Q+r*(f[i-1].Q-f[i].Q)};
    y[0]=y[1];y[n+1]=y[n];flux(y.data(),z); wall_flux(y.data());
    for(int i=1;i<=n;i++){
      u[i].A=.5*(u[i].A+y[i].A+r*(f[i-1].A-f[i].A));
      u[i].Q=.5*(u[i].Q+y[i].Q+r*(f[i-1].Q-f[i].Q));
      u[i].Q-=drag*dt*u[i].Q/u[i].A;
      if(tapered){
        double A=u[i].A;
        u[i].Q+=dt*A*(cell[i].srcA*sqrt(A)-cell[i].srcB*(sqrt(A/cell[i].rest)-1.));
      }
    }
    u[0]=u[1];u[n+1]=u[n];
  }
};
struct End {V *v; int d;}; // d=1: the vessel's positive axis points toward this node
struct Node {
  int m=0; Pair *s[3]; double dir[3],b[3],k4[3],pc[3],tang[3][3],proj[3][3];
  void init(vector<End> &es){
    m=es.size(); if(m>3)throw runtime_error("degree");
    for(int i=0;i<m;i++){
      V &v=*es[i].v;int d=es[i].d;
      s[i]=&v.u[d>0?v.n:1];dir[i]=d;
      auto &c=v.cell[d>0?v.n:1];b[i]=c.beta;k4[i]=4*c.k;pc[i]=c.beta/c.root;
      for(int j=0;j<3;j++)tang[i][j]=d*v.axis[d>0][j];
    }
    for(int i=0;i<m;i++)for(int j=0;j<m;j++){
      double x=0;for(int l=0;l<3;l++)x-=tang[i][l]*tang[j][l];
      proj[i][j]=cos(.75*acos(clamp(x,-1.,1.)));
    }
  }
  // Characteristic invariants reduce each junction to m fourth roots of A.
  // Loss terms are refreshed every nonlinear iteration, never from saved waves.
  void apply(double rho,int loss){
    double x[3],w[3],vel[3],p[3],dp[3],dq[3],q[3];
    for(int i=0;i<m;i++){
      x[i]=sqrt(sqrt(s[i]->A));
      w[i]=dir[i]*s[i]->Q/s[i]->A+k4[i]*x[i];
    }
    for(int it=0;it<40;it++){
      double sum=0,inc=0; int ns=0,last=0;
      for(int i=0;i<m;i++){
        double a=x[i]*x[i];
        vel[i]=w[i]-k4[i]*x[i];
        q[i]=vel[i]*a*a; sum+=q[i];
        dq[i]=a*x[i]*(4*vel[i]-k4[i]*x[i]);
        p[i]=pc[i]*a-b[i];dp[i]=2*pc[i]*x[i];
        if(m==2){p[i]+=.5*rho*sq(vel[i]);dp[i]-=rho*vel[i]*k4[i];}
        if(vel[i]>0){inc+=q[i];ns++;last=i;}
      }
      if(loss&&m==3&&inc>0){
        for(int j=0;j<m;j++)if(vel[j]<0){
          double ref=0;
          if(ns==1)ref=vel[last]*proj[last][j];
          else {
            for(int i=0;i<m;i++)if(q[i]>0)ref+=q[i]/inc*vel[i]*proj[i][j];
          }
          p[j]+=rho*(-vel[j])*(-vel[j]-ref);
          dp[j]+=rho*k4[j]*(-2*vel[j]-ref);
        }
      }
      double res=sum*sum;
      for(int i=1;i<m;i++)res+=sq(p[i]-p[0]);
      if(res<=1e-10){
        for(int i=0;i<m;i++){double A=sq(sq(x[i]));*s[i]={A,dir[i]*vel[i]*A};}
        return;
      }
      double top=-sum,den=0;
      for(int i=0;i<m;i++){double r=dq[i]/dp[i];den+=r;top+=r*(p[i]-p[0]);}
      double corr=top/den;
      for(int i=0;i<m;i++)x[i]+=(corr+p[0]-p[i])/dp[i];
    }
    throw runtime_error("junction");
  }
};
#ifdef _WIN32
#define API extern "C" __declspec(dllexport)
#else
#define API extern "C"
#endif
// All input is limited to vessel coefficients, global solver controls and inflow.
// output[checkpoint,segment,station,field], with SI units for Q, P, u, A.
API int run1d_v3taper(int nv,const double *net,int nt,const double *in,const double *params,int losses,
              double *out,double *times,double *hist){
 try{
  double rho=params[0],mu=params[1],cfl=params[2],tol=params[3],period=in[nt*2-2];
  int maxcycles=int(params[4]),frames=int(params[5]);
  vector<V> vessels;vessels.reserve(nv);
  map<int,vector<End>> ends;
  for(int j=0;j<nv;j++){
    vessels.emplace_back(net+j*16,rho,mu,params[7+j]);
    auto &v=vessels.back();
    ends[v.src].push_back({&v,-1});ends[v.dst].push_back({&v,1});
  }
  vector<Node> nodes;vector<V*> beds;V *heart=nullptr;
  for(auto &kv:ends){
    auto &es=kv.second;
    if(kv.first==int(params[6])){
      if(es.size()!=2 || es[0].d==es[1].d)return -9;
      for(auto &e:es){if(e.d==1)e.v->sealR=true;else e.v->sealL=true;}
    }else if(es.size()==1){
      if(es[0].d==-1){if(heart)return -1;heart=es[0].v;}
      else{if(es[0].v->R2<=0)return -2;beds.push_back(es[0].v);}
    }else{nodes.emplace_back();nodes.back().init(es);}
  }
  if(!heart)return -3;
  vector<double> prev(nv*frames);
  int cycle=0,frame=0,nstep=0; double time=0;
  while(cycle<maxcycles){
    double dt=1;
    for(auto &v:vessels)dt=min(dt,v.cfl());
    dt*=cfl;
    if(!(dt>1e-10))return -4;
    double t=time-floor(time/period)*period;
    // Julia searchsortedlast on the supplied file in its original order.
    int lo=0,hi=nt+1;
    while(hi-lo>1){int mid=(lo+hi)/2;if(t<in[2*(mid-1)])hi=mid;else lo=mid;}
    int a=2*clamp(lo-1,0,nt-2);
    heart->u[1].Q=in[a+1]+(t-in[a])*(in[a+3]-in[a+1])/(in[a+2]-in[a]);
    for(auto v:beds)v->outlet(dt);
    for(auto &node:nodes)node.apply(rho,losses);
    for(auto &v:vessels)v.step(dt);
    nstep++;
    if(frame<frames&&time>=period*(cycle+double(frame)/(frames-1))){
      times[frame]=time;
      for(int j=0;j<nv;j++){
        V &v=vessels[j];
        for(int k=0;k<5;k++){
          auto x=v.u[v.sample[k]];
          double *p=out+((frame*nv+j)*5+k)*4;
          p[0]=x.Q;p[1]=v.pressure(x.A,v.sample[k]);p[2]=x.Q/x.A;p[3]=x.A;
        }
      }
      frame++;
    }
    if(time>=period*(cycle+1)){
      if(frame!=frames)return -5;
      double err=0;
      for(int j=0;j<nv;j++){
        double ss=0;
        for(int l=0;l<frames;l++){
          double p=out[((l*nv+j)*5+2)*4+1];
          ss+=sq((p-prev[j*frames+l])/133.332);prev[j*frames+l]=p;
        }
        err=max(err,sqrt(ss/frames));
      }
      hist[2*cycle]=err;hist[2*cycle+1]=nstep;cycle++;frame=nstep=0;
      if(cycle>1&&err<tol)return cycle;
    }
    time+=dt;
  }
  return -6;
 }catch(const exception &e){return e.what()[0]=='j'?-8:-7;}
}
