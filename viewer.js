import * as T from 'three';
// the ?v= number must match the one in index.html; raise both when viewer.js, head.js or style.css change (see README)
import {createAtlas,bendGLSL} from './head.js?v=5';
import {OrbitControls} from './OrbitControls.js';
const $=id=>document.getElementById(id), $$=s=>Array.from(document.querySelectorAll(s));
const V=(...a)=>new T.Vector3(...a);
const narrow=()=>innerWidth<=800;
const showError=e=>{$('load').hidden=false;$('load').textContent='三维预览载入失败 · '+e.message;console.error(e)};
async function fetchOk(url){const r=await fetch(url);if(!r.ok)throw Error(url+' '+r.status);return r}
async function read(name){
 const [meta,raw]=await Promise.all([fetchOk('./data/'+name+'.json').then(x=>x.json()),fetchOk('./data/'+name+'.bin').then(x=>x.arrayBuffer())]);
 const data={meta};
 for(const [key,[off,count,kind]] of Object.entries(meta.fields))data[key]=new (kind==='float32'?Float32Array:Uint32Array)(raw,off,count);
 return data;
}
const uniforms={intensity:{value:1},transit:{value:new Float32Array(34)},cycle:{value:0},mixField:{value:1},expand:{value:0},focus:{value:0},paintFlow:{value:1},drive:{value:new Float32Array(34)},time:{value:0},cut:{value:1e3},fade:{value:1},density:{value:.78},tissue:{value:.49},wall:{value:.36},tone:{value:0},artery:{value:1},range:{value:new T.Vector2(0,1)},bendAxis:{value:new T.Vector3(0,0,1)},bendAngle:{value:0},facing:{value:1}};
const palette=`
vec3 heat(float t){
 t=clamp(t,0.,1.)*4.;
 vec3 a=vec3(.19,.39,.91), b=vec3(.19,.79,.95), c=vec3(.61,.93,.75), d=vec3(1.,.8,.36), e=vec3(1.,.31,.18);
 return t<1.?mix(a,b,t):t<2.?mix(b,c,t-1.):t<3.?mix(c,d,t-2.):mix(d,e,t-3.);
}
`;
const envelope=`
float window3d(vec3 p){
  float r=length((p-vec3(-3.,-23.,-20.))/vec3(47.,34.,37.));
  return 1.-smoothstep(.69,1.075,r);
}`;
const vertex=`
attribute float value;
attribute float weight;
attribute vec3 radial;
attribute float secondary;
uniform float expand,mixField;
varying float focusWeight;uniform float drive[34];
varying vec3 N; varying vec3 P; varying float field;
void main(){
 N=normalize(normalMatrix*normal);P=position+expand*radial;field=mix(secondary,value,mixField);focusWeight=drive[int(clamp(floor(value+.5),0.,33.))];
 gl_Position=projectionMatrix*modelViewMatrix*vec4(P,1.);
}`;
const pre=`
varying vec3 N;varying vec3 P;varying float field;uniform float cut, tissue, wall, tone, artery;
uniform vec2 range;
varying float focusWeight;
uniform float focus,paintFlow,drive[34];
`+palette;
const cortex=`
void main(){
 if(P.y>cut) discard;
 vec3 n=normalize(N);
 float f=pow(1.-clamp(n.z,0.,1.),2.);
 float b=clamp((.84-field)*1.94,.035,1.);
 float l=.12+.68*max(0.,dot(n,normalize(vec3(-.48,.74,.51))))+.20*max(0.,dot(n,normalize(vec3(.75,.25,-.13))));
 float sheen=pow(max(0.,dot(n,normalize(vec3(-.39,.38,.83)))),16.);
 vec3 dark=vec3(.055,.067,.10);
 vec3 col=dark+vec3(.41,.47,.55)*(l*.78+.21)*b+vec3(.15,.13,.12)*sheen*b+vec3(.26,.40,.55)*f*(.3+.7*b);
 col+=vec3(.05,.018,.018)*b*(1.-n.y);
 gl_FragColor=vec4(col,clamp(tissue*(.86+f*.55)+smoothstep(.80,1.,tissue)*.3,0.,1.));
}`;
const blood=envelope+`
void main(){
 if(P.y>cut)discard;
 vec3 n=normalize(N);
 float d=max(0.,dot(n,normalize(vec3(-.42,.65,.56))));
 float g=pow(max(0.,dot(n,normalize(vec3(-.25,.53,.83)))),21.);
 float side=pow(1.-max(n.z,0.),2.);
 float back=max(0.,dot(n,normalize(vec3(.67,-.45,.23))));
 vec3 c=vec3(.335,.012,.042)+vec3(.61,.105,.081)*d+vec3(.24,.03,.025)*back+vec3(.23,.22,.15)*g+side*vec3(.26,.122,.115);
 float pulse=focusWeight;
 float visibility=mix(1.,window3d(P),focus);
 if(visibility<.012)discard;
 c=mix(c*.79,c*vec3(1.13,1.29,1.12)+vec3(.14,.12,.014)*pow(pulse,2.),paintFlow*pulse+(1.-paintFlow)*.55);
 gl_FragColor=vec4(c,visibility);
}`;
const lumen=`
void main(){
 if(P.y>cut) discard;
 vec3 n=normalize(N);
 float f=pow(1.-abs(n.z),1.42);
 float l=max(0.,dot(n,normalize(vec3(-.55,.35,.68))));
 float shine=pow(max(0.,dot(n,normalize(vec3(-.5,.24,.83)))),48.);
 vec3 c=mix(vec3(.37,.028,.052),vec3(.88,.14,.09),l);
 float a=wall*(.43+.72*f);
 if(tone>.5){ c=heat((field-range.x)/(range.y-range.x))*(.63+.38*l);a=wall*(.99+.32*f); }
 c+=vec3(.43,.31,.26)*shine+vec3(.65,.57,.51)*f;
 gl_FragColor=vec4(c,min(1.,a+wall*(.55*shine+.66*f)));
}`;
function surface(data,k,fragment,values,trans=false){
 const geo=new T.BufferGeometry();
 geo.setAttribute('position',new T.BufferAttribute(data[k],3));
 geo.setIndex(new T.BufferAttribute(data[k+'Tri'],1));geo.computeVertexNormals();
 const zeros=new Float32Array(data[k].length/3);
 geo.setAttribute('value',new T.BufferAttribute(values||zeros,1));
 geo.setAttribute('secondary',new T.BufferAttribute(values||zeros,1));
 geo.setAttribute('weight',new T.BufferAttribute(zeros,1));
 geo.setAttribute('radial',new T.BufferAttribute(new Float32Array(data[k].length),3));
 const material=new T.ShaderMaterial({uniforms,vertexShader:vertex,fragmentShader:pre+fragment,transparent:trans,depthWrite:!trans});
 return new T.Mesh(geo,material);
}
// Each path stores either measured geometry and illustrative path distance or
// RK4 samples with local velocity and nonuniform travel time in milliseconds.
function streaks(points,offsets,sim,layer=null){
 let random=371;const rnd=()=>{random=(1664525*random+1013904223)>>>0;return random/4294967296};
 const positions=[],attrib=[],pointPos=[],pointAttrs=[],weights=[],pointWeights=[];
 for(let k=0;k<offsets.length-1;k++){
  const a=offsets[k],b=offsets[k+1],length=points[5*(b-1)+4];
  if(length<=0&&sim!==2)continue;
  let rad=0;for(let i=a;i<b;i++)rad=Math.max(rad,points[5*i+3]);
  const bundles=sim?1:layer?.cervical?Math.min(14,Math.ceil(rad*4.5)):Math.min(25,Math.max(2,Math.round(rad*9)));
  for(let j=0;j<bundles;j++){
   const r=sim?0:Math.sqrt(rnd())*.72, angle=rnd()*Math.PI*2;
   const seed=rnd(),randomPhase=rnd(),step=sim?Math.max(31,length/Math.ceil(length/90)):Math.max(10,Math.min(27,length));
   const dir=V(),axis=V(Math.cos(angle),Math.sin(angle),.37).normalize(),tmp=V(),pos=V();
   let prev,pa,pw;
   for(let i=a;i<b;i++){
    const ix=5*i,sp=points[ix+3],t=points[ix+4];
    pos.fromArray(points,ix);
    if(!sim){
     dir.fromArray(points,5*Math.min(i+1,b-1)).sub(tmp.fromArray(points,5*Math.max(i-1,a))).normalize();
     axis.addScaledVector(dir,-axis.dot(dir)).normalize();
     pos.addScaledVector(axis,Math.max(.08,sp-.24)*r);
    }
    const phase=sim===2?t:t/step+randomPhase;
    const rate=sim?50/step:0;
    const color=sim?sp/.8:Math.min(1.,sp*.48);
    const p=[pos.x,pos.y,pos.z],av=[phase,sim===2?0:rate,color,seed],aw=layer?[layer.lineFocus[i],layer.lineZone[i]]:[1,0];
    if(prev){positions.push(...prev,...p);attrib.push(...pa,...av);weights.push(...pw,...aw)}
    pointPos.push(...p);pointAttrs.push(...av);
    pointWeights.push(...aw);prev=p;pa=av;pw=aw;
   }
  }
 }
 const group=new T.Group();
 for(const dots of [false,true]){
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(dots?pointPos:positions,3));
  geo.setAttribute('region',new T.Float32BufferAttribute(dots?pointWeights:weights,2));
  geo.setAttribute('params',new T.Float32BufferAttribute(dots?pointAttrs:attrib,4));
  const mat=new T.ShaderMaterial({uniforms,transparent:true,depthTest:false,depthWrite:false,blending:T.AdditiveBlending,
   defines:{ISCFD:Number(sim),DOTS:dots?1:0,ISNECK:layer?.cervical?1:0},
   vertexShader:envelope+(layer?.cervical?bendGLSL:'')+`attribute vec4 params;attribute vec2 region;varying vec4 D; varying float depth,weight,boost;uniform float time,cycle,focus,drive[34],transit[34];
    void main(){D=params;
    #if ISCFD==2
     D.x-=cycle;
    #elif ISCFD==0
     D.x-=transit[int(region.y+.5)];
    #else
     D.x-=time*params.y;
    #endif
    boost=drive[int(region.y+.5)];weight=mix(1.,window3d(position),focus);depth=position.y;
    #if ISNECK==1
     float turn;gl_Position=projectionMatrix*modelViewMatrix*vec4(bend(position,turn),1.);
    #else
     gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    #endif
    gl_PointSize=1.7+min(2.6,params.z*2.4);}`,
   fragmentShader:palette+`
    varying vec4 D;varying float depth,weight,boost;uniform float cut,density,tone,intensity;
    void main(){
      if(depth>cut||D.w>density)discard;
      float t=fract(D.x),s=clamp(D.z,0.,1.);
      float streak=smoothstep(.64,.98,t)*(1.-smoothstep(.975,1.,t));
      #if ISCFD==2
        if(t<.965)discard;
        streak=smoothstep(.965,.998,t)*(1.-smoothstep(.998,1.,t));
      #endif
      vec3 c=mix(vec3(1.,.14,.17),vec3(1.,.8,.34),s);
      float a=.059+1.06*streak;
      #if ISCFD>0
        if(tone<.5)c=heat(s);
        else c=vec3(1.,.76,.4);
        a=.012+.38*streak;
        #if ISCFD==2
          a=.09+1.18*streak;
        #endif
      #endif
      #if DOTS==1
        float f=1.-smoothstep(.02,.5,distance(gl_PointCoord,vec2(.5)));
        a=f*smoothstep(.82,.975,t)*(1.-smoothstep(.97,1.,t))*.51;
        #if ISCFD==1
         a*=.44;
        #elif ISCFD==2
         a=f*streak*.89;
        #endif
      #endif
      #if ISCFD==0
        a*=intensity*weight*(.82+boost*.4);
        #if ISNECK==1
          a*=.52;
          c=mix(vec3(.95,.11,.024),vec3(1.,.58,.15),s);
        #endif
      #endif
      gl_FragColor=vec4(c,a);
    }`});
  group.add(dots?new T.Points(geo,mat):new T.LineSegments(geo,mat));
 }
 return group;
}

async function init(){
 const [config,b,tracks,flow,head,parts]=await Promise.all([fetchOk('./scene.json').then(r=>r.json()),read('brain'),read('traces'),read('flow'),read('atlas'),read('vessels')]);
 document.querySelector('#info .eyebrow').textContent='CAROBRAIN  /  '+config.id.toUpperCase();
 const renderer=new T.WebGLRenderer({canvas:$('view'),antialias:true,alpha:true,powerPreference:'high-performance'});
 renderer.autoClear=false;
 const camera=new T.OrthographicCamera(-1,1,1,-1,.15,2300);
 const ctl=new OrbitControls(camera,$('view'));ctl.enableDamping=true;ctl.dampingFactor=.12;ctl.autoRotateSpeed=.8;
 ctl.minZoom=.32;ctl.maxZoom=14;ctl.zoomSpeed=1.12;ctl.screenSpacePanning=true;
 const neuro=new T.Scene(),t1=new T.Scene(),cfd=new T.Scene();
 const primary=surface(b,'arteries',blood),extra=surface(b,'fine',blood),shell=surface(b,'brain',cortex,b.ao,true);
 const depth=new T.Mesh(shell.geometry,new T.ShaderMaterial({uniforms,vertexShader:vertex,fragmentShader:pre+'void main(){if(P.y>cut)discard;gl_FragColor=vec4(0.);}',colorWrite:false}));
 shell.material.depthFunc=T.LessEqualDepth;shell.renderOrder=4;
 const anatomical=streaks(tracks.paths,tracks.offsets,false);
 const repaired=surface(tracks,'clean',blood,tracks.zone);
 repaired.geometry.setAttribute('weight',new T.BufferAttribute(tracks.importance,1));
 repaired.material.transparent=true;repaired.renderOrder=-1;
 const circulation=streaks(tracks.lines,tracks.lineIndex,false,tracks);
 neuro.add(repaired,circulation);
 neuro.add(primary,extra,anatomical);t1.add(depth,shell);
 const wall=surface(flow,'wall',lumen,flow.wss0,true);
 wall.geometry.setAttribute('radial',new T.BufferAttribute(flow.radial,3));
 wall.material.side=T.DoubleSide;wall.material.forceSinglePass=true;wall.renderOrder=2;
 const jets=[0,1].map(i=>streaks(flow['paths'+i],flow['offsets'+i],true));
 jets.push(streaks(flow.unsteady,flow.unsteadyIndex,2));
 const probe=new T.Mesh(new T.TorusGeometry(1,.017,8,80),new T.MeshBasicMaterial({color:0xffeda7,transparent:true,depthTest:false}));
 probe.renderOrder=8;
 const local=new T.Group();local.add(wall,probe,...jets);cfd.add(local);
 const presets=config.cameras;
 const tiltAxis=V(...presets[3].dir).normalize();
 local.rotation.y=-2.06;local.rotateOnWorldAxis(tiltAxis,presets[3].tilt);
 const state={view:0,phase:2,frac:.16,site:24,route:0,playing:true,extent:1,anim:null,travel:0};
 const isCF=()=>state.view===3;
 const isHead=()=>state.view>=4;
 const section=i=>i>=4?'head':i===3?'cfd':'brain';
 const atlas=createAtlas(head,uniforms,streaks,id=>{
   if(!isHead())return;
   stopCamera();state.site=id;$('site').value=id;atlas.select(id);sync();
 },parts);
 const defaultView=Math.max(0,presets.findIndex(p=>p.slug===config.defaultView));
 const address=()=>{const n=presets.findIndex(p=>p.slug===location.hash.slice(1));return n<0?defaultView:n};
 const tags=tracks.meta.markers, svgNS='http://www.w3.org/2000/svg';
 const wires=document.createElementNS(svgNS,'svg');$('tags').append(wires);
 tags.forEach((tag,i)=>{
  tag.original=tag.xyz;
  let best=Infinity;
  for(let j=0;j<tracks.lines.length;j+=5){
    const v=V().fromArray(tracks.lines,j),d=v.distanceToSquared(V(...tag.xyz));
    if(d<best){best=d;tag.snap=v.toArray()}
  }
  const line=document.createElementNS(svgNS,'path'),dot=document.createElementNS(svgNS,'circle'),btn=document.createElement('button');
  dot.setAttribute('r',3.7);dot.setAttribute('fill','#ff7450');dot.setAttribute('stroke','#ffeacc');
  btn.className='tag';btn.textContent=tag.label;btn.title='聚焦该区域';
  btn.onclick=()=>{state.site=[22,24,25][i];$('site').value=state.site;moveLocator();timeSeries();stopOrbit();animate(V(...tag.xyz),camera.position.clone().sub(ctl.target).normalize(),55)};
  wires.append(line,dot);$('tags').append(btn);Object.assign(tag,{line,dot,btn});
 });
 function labels(){
  const show=!isCF()&&!isHead()&&$('labels').checked&&($('artery').checked||$('particles').checked);
  $('tags').hidden=!show;if(!show)return;
  const offsets=[[.20,.16],[-.20,-.08],[.18,-.15]];
  tags.forEach(({xyz,line,dot,btn},i)=>{
   const v=V(...xyz).project(camera),w=innerWidth,h=innerHeight,x=(1+v.x)*w/2,y=(1-v.y)*h/2;
   const hide=Math.abs(v.x)>.93||Math.abs(v.y)>.86||xyz[1]>uniforms.cut.value||ctl.zoom>2.8;
   line.style.display=dot.style.display=hide?'none':'';btn.hidden=hide;if(hide)return;
   const end=T.MathUtils.clamp(x+offsets[i][0]*Math.min(w,1220),narrow()?56:Math.min(310,w*.35),narrow()?w-55:w-Math.min(325,w*.35));
   const top=T.MathUtils.clamp(y+offsets[i][1]*Math.min(h,900),narrow()?181:110,h-(narrow()?145:112));
   btn.style.left=end+'px';btn.style.top=top+'px';
   line.setAttribute('d','M'+x+' '+y+'L'+(end+(end>x?-1:1)*Math.min(64,Math.abs(x-end)*.45))+' '+top+'L'+end+' '+top);
   dot.setAttribute('cx',x);dot.setAttribute('cy',y);
  })
 }
 function resize(){
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.65,Math.sqrt(2700000/(innerWidth*innerHeight))));
  renderer.setSize(innerWidth,innerHeight,false);frame();
 }
 function frame(){
  const aspect=innerWidth/innerHeight;
  const headerFit=state.view===4?Math.max(1,innerHeight*.755/Math.max(210,innerHeight-(narrow()?278:232))):1;
  const hh=state.extent/2*Math.max(headerFit,(isHead()?(state.view===4?.64:state.view===5?.89:.80):isCF()?.63:.99)/aspect);
  camera.top=hh;camera.bottom=-hh;camera.right=hh*aspect;camera.left=-camera.right;
  const shift=0;
  const yShift=isCF()?0:narrow()?(innerWidth<=550?3:10):14;
  camera.setViewOffset(innerWidth,innerHeight,-shift,-yShift,innerWidth,innerHeight);
  camera.updateProjectionMatrix();
  const ppm=innerHeight/(2*hh)*camera.zoom;
  uniforms.intensity.value=T.MathUtils.clamp(ppm/5.3,.34,1.12);
  const size=[.5,1,2,5,10,20,50,100].find(n=>n*ppm>43)||100;
  $('ruler').style.width=(size*ppm)+'px';$('ruler').textContent=size+' mm';
 }
 function aim(center,dir,extent){
  ctl.target.copy(center);camera.position.copy(dir).normalize().multiplyScalar(420).add(center);
  state.extent=extent;camera.zoom=1;frame();camera.lookAt(center);ctl.update();
 }
 function animate(to,dir,extent,swap=null){
  const from=ctl.target.clone(),startDir=camera.position.clone().sub(from).normalize();
  state.anim={from,startDir,fromH:state.extent/camera.zoom,to,dir:dir.normalize(),extent,swap,start:performance.now()};
  ctl.enabled=false;
 }
 // Idle rotation: the model turns slowly by itself so visitors see it is a 3D scene they can move.
 // Any interaction or view change pauses it; it resumes after a few seconds unless switched off with the rotate button.
 let spin=true,spinTimer=0;
 function resumeOrbit(delay=5000){
  clearTimeout(spinTimer);
  if(spin)spinTimer=setTimeout(()=>{if(spin&&!following){ctl.autoRotate=true;$('rotate').classList.add('active')}},delay);
 }
 // Mirror following: while rppg/embed.js reports a locked head pose (window.caroPose.q, rotation relative to the pose held
 // during locking, already flipped left to right), the model moves with the visitor's head. Without a pose the usual slow
 // rotation returns.
 // Brain view: the brain is rigid, so the camera circles it and only the direction of motion is mirrored.
 // Head and neck view: the camera goes to the front and stays there with the trunk; the picture is mirrored left to right
 // like a real mirror (the visitor's left side is on the left), and the neck bends to carry the head (head.js, bendGLSL).
 // Scene axes as [left, superior, anterior]: the atlas is X left, Y up, Z front; the IXI brain is X right, Y up, Z back.
 const front={head:new T.Quaternion(),brain:new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(V(-1,0,0),V(0,1,0),V(0,0,-1)))};
 const poseQ=new T.Quaternion(),easedQ=new T.Quaternion(),viewQ=new T.Quaternion(),ease=k=>k*k*(3-2*k);
 let following=false,blend=0,flex=0;
 // Mirror the rendered picture left to right. OrbitControls and frame() rebuild the projection, so this is checked every frame.
 function mirrorPicture(on){
  const e=camera.projectionMatrix.elements;
  if(e[0]<0!==on){e[0]*=-1;e[4]*=-1;e[8]*=-1;e[12]*=-1;camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()}
  uniforms.facing.value=on?-1:1;
 }
 function release(){blend=flex=0;mirrorPicture(false);atlas.pose(null)}
 function follow(dt){
  const pose=globalThis.caroPose,on=!!pose&&!isCF(),head=isHead();
  if(on!==following){
   following=on;ctl.enableRotate=!on;
   if(on){clearTimeout(spinTimer);ctl.autoRotate=false;$('rotate').classList.remove('active')}else resumeOrbit(1500);
  }
  if(on){
   poseQ.fromArray(pose.q);
   if(blend===0)easedQ.copy(poseQ);
   // small differences are mostly landmark jitter and are smoothed more than large, deliberate movements
   const tau=T.MathUtils.lerp(.16,.05,T.MathUtils.smoothstep(easedQ.angleTo(poseQ),.02,.2));
   easedQ.slerp(poseQ,1-Math.exp(-dt/tau));
  }
  if(head){
   // In order: camera to the front, mirror the picture there (the model is nearly symmetric from the front), then let the
   // neck bend. Leaving runs the same steps backwards.
   if(on){blend=Math.min(1,blend+dt/.9);if(blend===1)flex=Math.min(1,flex+dt/.4)}
   else{flex=Math.max(0,flex-dt/.3);if(flex===0)blend=Math.max(0,blend-dt/.6)}
   mirrorPicture(flex>0||on&&blend===1);
   // the reported rotation is flipped for an unmirrored picture; with the picture itself mirrored the model takes the true one
   atlas.pose(flex>0?viewQ.set(easedQ.x,-easedQ.y,-easedQ.z,easedQ.w):null,ease(flex));
  }else{
   flex=0;mirrorPicture(false);atlas.pose(null);
   blend=T.MathUtils.clamp(blend+dt/(on?.9:.6)*(on?1:-1),0,1);
  }
  if(blend===0)return;
  // OrbitControls has just set an upright camera on the current viewing direction. Blend from it to the followed view,
  // and put the camera back on its own axis so the controls keep a consistent direction for zoom and for the handover.
  // Brain: front view times the inverse head rotation, which shows the model turned by that rotation.
  if(head)viewQ.copy(front.head);else viewQ.copy(easedQ).conjugate().premultiply(front.brain);
  const distance=camera.position.distanceTo(ctl.target)||420;
  camera.quaternion.slerp(viewQ,ease(blend));
  camera.position.set(0,0,distance).applyQuaternion(camera.quaternion).add(ctl.target);
 }
 function stopOrbit(){ctl.autoRotate=false;$('rotate').classList.remove('active');resumeOrbit()}
 ctl.addEventListener('start',()=>{clearTimeout(spinTimer);ctl.autoRotate=false;$('rotate').classList.remove('active')});
 ctl.addEventListener('end',()=>resumeOrbit());
 function updateView(i){
  state.view=i;
  document.body.classList.toggle('cf',isCF());document.body.classList.toggle('atlas',isHead());
  $$('#modes a').forEach(a=>{
    const active=a.hash==='#'+section(i);
    a.classList.toggle('active',active);
    if(active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')
  });
  $$('#views button').forEach((v,j)=>{
    v.hidden=section(i)!==section(j)||j===3;
    v.classList.toggle('active',i===j);v.setAttribute('aria-pressed',String(i===j))
  });
  // data source label, hidden for now (its element is commented out in index.html)
  // $('case').textContent=isHead()?'Z-ANATOMY  /  ATLAS':isCF()?'K012  /  LEFT  ·  CFD':'IXI165  /  3T  ·  MRA';
  $('title').textContent=isCF()?'颈动脉分叉':presets[i].title;
  $('detail').textContent=isHead()?'双侧图谱 · 左颈动脉搏动':isCF()?'K012 左侧 · 局部流场':'T1 脑组织  +  TOF 血管造影';
  if(isHead())atlas.reset(i,presets[i]);
  else if(!isCF())$('tissue').value=presets[i].tissue;
  state.site=(isCF()||isHead())?5:i===1?22:24;
  $('site').value=state.site;
  $('display').value='clean';
  $('section').checked=false;$('slice').value=64;
  if(narrow()){collapse('controls',true);collapse('analysis',true)}
  sync();
 }
 function preset(i,now=false){
  stopOrbit();const p=presets[i],dir=V(...p.dir),to=V(...p.target);
  if(now){updateView(i);aim(to,dir,p.height);return}
  if(state.anim){state.anim=null;ctl.enabled=true;$('view').style.opacity=1}
  if(section(state.view)!==section(i))animate(to,dir,p.height,i);
  else {updateView(i);animate(to,dir,p.height)}
 }
 function step(now){
  const a=state.anim;
  if(!a)return;
  const t=Math.max(0,Math.min(1,(now-a.start)/720)),s=t*t*(3-2*t);
  if(a.swap!==null){
   const q=Math.abs(s*2-1);
   $('view').style.opacity=Math.min(1,1.45*q);
   if(s>=.5&&!a.swapped){a.swapped=true;updateView(a.swap)}
   if(s<.5)aim(a.from,a.startDir,a.fromH*(.73+.27*q));
   else aim(a.to,a.dir,a.extent*(1.27-.27*q));
  }else{
   aim(a.from.clone().lerp(a.to,s),a.startDir.clone().lerp(a.dir,s),a.fromH*(1-s)+s*a.extent);
  }
  if(t>=1){state.anim=null;ctl.enabled=true;$('view').style.opacity=1}
 }
 function stopCamera(){
   if(state.anim){
     const swap=state.anim.swap;
     if(swap!==null&&!state.anim.swapped){const next=presets[swap];updateView(swap);aim(V(...next.target),V(...next.dir),next.height)}
     state.anim=null;ctl.enabled=true;$('view').style.opacity=1;
   }
   stopOrbit()
 }
 presets.forEach((p,i)=>{
  const btn=document.createElement('button');btn.textContent=p.title;btn.onclick=()=>{if(address()===i)preset(i);else location.hash=p.slug};$('views').append(btn);
 });
 function collapse(id,closed){
  const panel=$(id);panel.classList.toggle('minimized',closed);
  const btn=panel.querySelector('.head button');btn.textContent=closed?'+':'−';
  btn.setAttribute('aria-expanded',String(!closed));btn.setAttribute('aria-label',(closed?'展开':'收起')+(id==='controls'?'显示设置':'观测面板'));
 }
 for(const id of ['controls','analysis']){
  $(id).querySelector('.head').onclick=()=>{
   if(narrow())collapse(id==='controls'?'analysis':'controls',true);
   collapse(id,!$(id).classList.contains('minimized'));
  }
 }
 function styleRange(e){e.style.setProperty('--fill',((+e.value-e.min)/(e.max-e.min)*100)+'%')}
 const model=tracks.meta.model,N=model.n;
 const sites={5:'左颈总动脉',6:'右颈总动脉',10:'左颈外动脉',11:'左颈内动脉',12:'右颈内动脉',13:'右颈外动脉',14:'右椎动脉',17:'左椎动脉',18:'左颈内动脉 · 颅内段',21:'右颈内动脉 · 颅内段',22:'基底动脉',23:'左大脑中动脉',24:'右大脑中动脉',25:'左大脑前动脉',26:'右大脑前动脉',32:'左大脑后动脉',33:'右大脑后动脉'};
 for(const [k,label] of Object.entries(sites))$('site').add(new Option(label,k));
 const locator=probe.clone();locator.renderOrder=8;neuro.add(locator);
 const locations={11:[-13,-32,-22],12:[5,-32,-22],22:[-1,-35,-6],23:[-27,-22,-22],24:[18,-21,-28],25:[-10,-19,-23],26:[4,-17,-23],32:[-14,-22,-1],33:[9,-22,-2]};
 function moveLocator(){
  const target=locations[state.site],L=tracks.lines;
  locator.visible=!!target&&$('labels').checked&&repaired.visible;
  if(!locator.visible)return;
  let best=Infinity,ki=0;
  for(let i=1;i<tracks.lineZone.length-1;i++)if(tracks.lineZone[i]===state.site){
    const r=Math.hypot(L[5*i]-target[0],L[5*i+1]-target[1],L[5*i+2]-target[2]);
    if(r<best){best=r;ki=i*5}
  }
  if(best>6||L[ki+1]>uniforms.cut.value){locator.visible=false;return}
  locator.position.fromArray(L,ki);
  const tangent=V().fromArray(L,ki+5).sub(V().fromArray(L,ki-5)).normalize();
  locator.quaternion.setFromUnitVectors(V(0,0,1),tangent);
  locator.scale.setScalar(L[ki+3]*1.29);
 }
 const cycle=()=>!isCF()||state.phase===2;
 const waveforms=Array.from({length:34},(_,id)=>{
    const offset=((Math.max(1,id)-1)*3+(id===5?2:1))*N;
    const q=tracks.flowRate.subarray(offset,offset+N),p=tracks.pressure.subarray(offset,offset+N);
    const travel=new Float32Array(N+1);
    // Accumulate each branch's own flux. Integer cycles close the particle phase.
    const mean=q.reduce((a,b)=>a+b,0)/N;
    const area=q.reduce((a,b)=>a+Math.abs(b),0)/N;
    const turns=Math.abs(mean)<.18*area?0:Math.sign(mean)*(Math.abs(mean)>2?2:1);
    for(let j=0;j<N;j++){
     const u=(q[j]+q[(j+1)%N])*.5;
     travel[j+1]=travel[j]+(turns?turns*u/mean:(u-mean)/area)/N;
    }
    travel[N]=turns;
    return {q,p,travel,qmin:Math.min(...q),qmax:Math.max(...q),pmin:Math.min(...p),pmax:Math.max(...p)};
 });
 const interp=arr=>{
   const u=state.frac*N,i=Math.floor(u),x=u-i;
   return (1-x)*arr[i%N]+x*arr[(i+1)%N]
 };
 function waveState(){
  const {q,p,qmin,qmax,pmin,pmax}=waveforms[5];
  state.mix=(interp(q)-qmin)/(qmax-qmin);
  state.pressure=interp(p)*.133322368;
  state.distention=(interp(p)-pmin)/(pmax-pmin);
  uniforms.cycle.value=state.frac;
  uniforms.expand.value=isCF()&&cycle()?.095*state.distention:0;
  uniforms.mixField.value=isCF()?(cycle()?state.mix:1-state.phase):1;
  for(let i=1;i<=33;i++){
   const w=waveforms[i];
   uniforms.drive.value[i]=(interp(w.q)-w.qmin)/(w.qmax-w.qmin);
   const u=state.frac*N,j=Math.min(N-1,Math.floor(u));
   uniforms.transit.value[i]=w.travel[j]+(u-j)*(w.travel[j+1]-w.travel[j]);
  }
  uniforms.drive.value[0]=uniforms.drive.value[22];uniforms.transit.value[0]=uniforms.transit.value[22];
 }
 function timeSeries(){
  if(!cycle())return;
  const w=waveforms[state.site],q=interp(w.q),p=interp(w.p);
  $('qr').textContent=q.toFixed(2);$('pr').textContent=p.toFixed(1);
  $('clock').value=Math.round(1000*state.frac);
  $('phaseValue').textContent=(100*state.frac).toFixed(0)+'%';
  $('stamp').textContent=(state.frac*(globalThis.caroPulse?.period||model.period)).toFixed(3)+' s';
  styleRange($('clock'));
  const el=$('wave');
  if(el.width!==480){el.width=480;el.height=221}
  const c=el.getContext('2d');
  c.clearRect(0,0,480,221);
  for(let k=0;k<=4;k++){c.fillStyle='#aec6df24';c.fillRect(k*119.5,10,1.3,203);c.fillRect(0,16+k*47,480,1.2)}
  c.fillStyle='#ffffff88';c.fillRect(state.frac*480,9,2,200);
  for(const [arr,val,lo,hi,ink,y0] of [[w.q,q,w.qmin,w.qmax,'#ff8569',99],[w.p,p,w.pmin,w.pmax,'#61d5ef',207]]){
   const Y=x=>y0-83*(x-lo)/(hi-lo);
   c.beginPath();
   for(let k=0;k<=N;k++)c.lineTo(k*480/N,Y(arr[k%N]));
   c.strokeStyle=ink;c.lineWidth=3.7;c.stroke();c.lineTo(480,y0+4);c.lineTo(0,y0+4);
   const fade=c.createLinearGradient(0,y0-85,0,y0);fade.addColorStop(0,ink+'3a');fade.addColorStop(1,ink+'02');
   c.fillStyle=fade;c.fill();
   c.beginPath();c.arc(state.frac*480,Y(val),6.9,0,Math.PI*2);c.fillStyle=ink;c.fill();c.strokeStyle='#fff';c.lineWidth=1.8;c.stroke();
  }
 }
 function requestPhase(frac){
  if(!cycle())return;
  state.frac=T.MathUtils.clamp(frac,0,1);state.playing=false;
  uniforms.time.value=state.frac;sync();
 }
 $('wave').onpointerdown=e=>{$('wave').setPointerCapture(e.pointerId);const r=$('wave').getBoundingClientRect();requestPhase((e.clientX-r.left)/r.width)};
 $('wave').onpointermove=e=>{if($('wave').hasPointerCapture(e.pointerId)){const r=$('wave').getBoundingClientRect();requestPhase((e.clientX-r.left)/r.width)}};
 const probeInfo=()=>flow['probe'+state.route];
 function measure(){
  if(!isCF())return;
  const p=probeInfo(),n=p.length/9,len=p[p.length-5],at=len*Number($('probe').value)/1000;
  let j=0;while(j<n-1&&p[9*j+4]<at)j++;
  const ix=9*j;
  probe.position.fromArray(p,ix);
  const tangent=V().fromArray(p,9*Math.min(n-1,j+3)).sub(V().fromArray(p,9*Math.max(0,j-3))).normalize();
  probe.quaternion.setFromUnitVectors(V(0,0,1),tangent);probe.scale.setScalar(p[ix+3]*(1+uniforms.expand.value));
  probe.visible=p[ix+1]<=uniforms.cut.value;
  $('distance').textContent=p[ix+4].toFixed(1)+' mm';
  const k=uniforms.mixField.value;
  const speed=i=>p[i+5]*k+p[i+7]*(1-k);
  const pressure=i=>p[i+6]*k+p[i+8]*(1-k);
  $('u').textContent=speed(ix).toFixed(3);
  $('p').textContent=(cycle()?state.pressure+pressure(ix)-pressure(0):pressure(ix)).toFixed(2);
  const el=$('plot'),w=460,h=170;if(el.width!==w){el.width=w;el.height=h}
  const c=el.getContext('2d');c.clearRect(0,0,w,h);
  for(let k=0;k<4;k++){c.fillStyle='#aec6df23';c.fillRect(0,12+k*48,w,1)}
  for(const k of (cycle()?[0,1,2]:[0,1])){
   c.beginPath();
   for(let z=0;z<n;z++)c.lineTo(p[z*9+4]*w/len,158-144*(k===2?speed(9*z):p[z*9+5+2*k])/.8);
   c.strokeStyle=['#ff876d','#5ecbef','#fff3b3'][k];c.lineWidth=state.phase===k?3.8:1.9;c.stroke();
  }
  const x=w*p[ix+4]/len;c.fillStyle='#fff8';c.fillRect(x,5,2,155);c.beginPath();c.arc(x,158-144*speed(ix)/.8,6,0,Math.PI*2);c.fillStyle='#fff';c.fill();
  styleRange($('probe'))
 }
 function updateScale(){
  if(!isCF())return;
  const mode=$('paint').value,k=uniforms.mixField.value;
  const [a,b]=flow.meta.limits;
  let low=0,high=.8,unit='m/s';
  if(mode==='wss'){high=30;unit='Pa'}
  if(mode==='press'){
    unit='kPa';
    const base=flow.probe0[6]*k+flow.probe0[8]*(1-k);
    const delta=cycle()?state.pressure-base:0;
    low=a[2]*k+b[2]*(1-k);high=a[3]*k+b[3]*(1-k);
    $('min').textContent=(low+delta).toFixed(2);$('max').textContent=(high+delta).toFixed(2)+' '+unit;
  }else{$('min').textContent=low;$('max').textContent=high+' '+unit}
  uniforms.range.value.set(low,high);
 }
 // Heart rate shown in the bar: the camera measurement when rppg/embed.js provides one, else the model's 60 bpm.
 function pulseLabel(){
  const live=globalThis.caroPulse;
  $('mode').textContent=cycle()?(live?live.bpm+' bpm · RPPG':'60 bpm · '+(isCF()?'重建':'1D')):'流场示踪';
  $('cycleEnd').textContent=+(live?.period||model.period).toFixed(2)+' s';
  // the speed selector is locked to 1x while the heart rate drives the cycle
  if(live&&!$('rate').disabled){$('rate').dataset.before=$('rate').value;$('rate').value='1';$('rate').disabled=true}
  else if(!live&&$('rate').disabled){$('rate').disabled=false;$('rate').value=$('rate').dataset.before||'1'}
 }
 addEventListener('caropulse',pulseLabel);
 function sync(){
  for(const id of ['tissue','amount','wall']){
   uniforms[id==='amount'?'density':id].value=Number($(id).value)/100;
   $(id+'Value').textContent=$(id).value+'%';
  }
  const sec=$('section').checked;
  $('slice').hidden=!sec;
  uniforms.cut.value=sec?(isHead()?(-76+3.04*Number($('slice').value)):($('slice').value-50)*(isCF()?.74:1.42)):1e3;
  if(isHead())atlas.sync();
  const clean=$('display').value==='clean',particles=$('particles').checked;
  primary.visible=!clean&&$('artery').checked;extra.visible=$('fine').checked&&primary.visible;
  repaired.visible=clean&&$('artery').checked;
  $('fineBox').hidden=clean;
  for(const t of tags)t.xyz=clean?t.snap:t.original;
  circulation.visible=clean&&particles;anatomical.visible=!clean&&particles;
  uniforms.focus.value=clean&&state.view===2?1:0;
  uniforms.paintFlow.value=$('pulse').checked?1:0;
  jets.forEach((g,i)=>g.visible=state.phase===i&&particles);
  const mode=$('paint').value;
  uniforms.tone.value=mode==='vel'?0:1;
  if(mode!=='vel'){
    wall.geometry.setAttribute('value',new T.BufferAttribute(flow[mode+'0'],1));
    wall.geometry.setAttribute('secondary',new T.BufferAttribute(flow[mode+'1'],1));
  }
  $('heart').hidden=$('scrub').hidden=!cycle();
  $('scopeTitle').textContent=cycle()?'周期观测':'中心线采样';
  pulseLabel();
  $('signalNote').textContent=cycle()?(isCF()?'1D 驱动 · CFD':'33 段动脉网络'):(state.phase?'舒张期':'收缩期')+' · 稳态示踪';
  if(isCF())$('detail').textContent=cycle()?'周期重建 · CFD 双场约束':'K012 左侧 · CFD 快照';
  $('site').disabled=isCF();
  for(const opt of $('site').options)opt.hidden=isHead()?!atlas.sites().includes(+opt.value):isCF()?(+opt.value!==5):!(opt.value in locations);
  moveLocator();
  $('site').title=isCF()?'颈总动脉分叉入口':'切换周期观测血管';
  waveState();timeSeries();updateScale();
  $('play').classList.toggle('paused',!state.playing);
  $('play').setAttribute('aria-label',state.playing?'暂停示踪':'播放示踪');
  $('currentLine').hidden=!cycle();
  $$('input[type=range]').forEach(styleRange);
  measure();
 }
 for(const id of ['phase','branch']){
  for(const [i,btn] of $$('#'+id+' button').entries())btn.onclick=()=>{
   state[id==='phase'?'phase':'route']=id==='phase'?Number(btn.dataset.phase):i;
   $$('#'+id+' button').forEach(b=>b.classList.toggle('active',b===btn));sync()
  }
 }
 function seek(e){
  let rect=$('plot').getBoundingClientRect();
  $('probe').value=1000*(e.clientX-rect.left)/rect.width;measure();
 }
 $('plot').onpointerdown=e=>{$('plot').setPointerCapture(e.pointerId);seek(e)};
 $('plot').onpointermove=e=>{if($('plot').hasPointerCapture(e.pointerId))seek(e)};
 $$('input,select').forEach(e=>e.oninput=e.id==='probe'?measure:sync);
 $('clock').oninput=()=>requestPhase(Number($('clock').value)/1000);
 // choosing a vessel to label also moves the cycle panel to that vessel's segment of the 1D model
 for(const id of ['vessel','vesselR'])$(id).oninput=()=>{
  atlas.sync();state.site=atlas.sitesOf(+$(id).value)[0]??atlas.sites()[0];$('site').value=state.site;atlas.select(state.site);sync();
 };
 $('site').oninput=()=>{state.site=Number($('site').value);if(isHead()){atlas.select(state.site);sync()}else{moveLocator();timeSeries()}};
 $('play').onclick=()=>{state.playing=!state.playing;sync()};
 $('home').onclick=()=>{
   const p=presets[state.view];stopCamera();animate(V(...p.target),V(...p.dir),p.height);
 };
 $('rotate').onclick=()=>{spin=following?!spin:!ctl.autoRotate;clearTimeout(spinTimer);ctl.autoRotate=spin&&!following;$('rotate').classList.toggle('active',spin)};
 $('clean').onclick=()=>document.body.classList.toggle('clean');
 $('about').onclick=()=>$('info').showModal();
 $('full').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}catch{$('clean').click()}};
 addEventListener('keydown',e=>{if($('info').open||e.target.matches('input,select,button'))return;if(e.key==='h'||e.key==='H')$('clean').click();if(e.key==='Escape')document.body.classList.remove('clean');if(e.key===' '){e.preventDefault();$('play').click()}});
 $('view').addEventListener('pointerdown',stopCamera,true);$('view').addEventListener('wheel',stopCamera,{passive:true});
 $('view').ondblclick=e=>{
   const ray=new T.Raycaster();ray.setFromCamera(new T.Vector2(2*e.clientX/innerWidth-1,1-2*e.clientY/innerHeight),camera);
   const hits=ray.intersectObjects(isHead()?atlas.selectable:isCF()?[wall]:[repaired.visible?repaired:primary,shell]).filter(x=>x.object.worldToLocal(x.point.clone()).y<=uniforms.cut.value);
   if(hits.length)animate(hits[0].point,camera.position.clone().sub(ctl.target),Math.max(18,state.extent/camera.zoom*.6))
 };
 let wasNarrow;
 function resized(){resize();if(wasNarrow!==narrow()){wasNarrow=narrow();collapse('controls',wasNarrow);collapse('analysis',wasNarrow)}measure()}
 window.addEventListener('resize',resized);
 ctl.addEventListener('change',frame);
 addEventListener('hashchange',()=>preset(address()));
 preset(address(),true);resized();resumeOrbit(1500);
 let last=0;
 function tick(ms){
  const real=last===0?0:Math.max(0,Math.min(1,(ms-last)*.001)),dt=Math.min(.12,real);last=ms;
  if(state.playing){
   const delta=dt*Number($('rate').value),live=globalThis.caroPulse;
   if(cycle()){
    // With RPPG sync the phase follows real elapsed time at 1x, so cycles per minute equal the measured heart rate
    // even when frames are slow; otherwise the capped step and the speed selector apply.
    state.frac=(state.frac+(live?real/live.period:delta/model.period))%1;
    waveState();
    if(!state.lastUI||ms-state.lastUI>30){
      state.lastUI=ms;timeSeries();measure();updateScale();
    }
   }
   uniforms.time.value+=delta*(cycle()?.50+uniforms.drive.value[22]:1);
  }
  if(state.anim){step(ms);release()}else{ctl.update(dt);follow(real)}
  renderer.clear();
  if(isHead())atlas.render(renderer,camera,state.distention);
  else if(isCF())renderer.render(cfd,camera);
  else{
   renderer.render(neuro,camera);renderer.clearDepth();
   if(uniforms.tissue.value>0)renderer.render(t1,camera);
  }
  labels();requestAnimationFrame(tick)
 }
 requestAnimationFrame(ms=>{tick(ms);$('load').hidden=true});
}
init().catch(showError);
