// Head/neck atlas uses millimetres and its own orientation. Never map the IXI
// segmentation or K012 simulation coordinates onto this independent specimen.
import * as T from 'three';
const $=id=>document.getElementById(id),V=(...args)=>new T.Vector3(...args);
const segments={5:['cca','颈总动脉',.46],11:['ica','颈内动脉',.54],10:['eca','颈外动脉',.36]};
const layerNames=['cortex','skeleton','muscles','organs','blue','red'];
// Neck bending. The head turns by (bendAxis, bendAngle) relative to the trunk. The cervical column between the base of C7
// and the skull base takes that turn evenly along its length, so it bends as an arc of constant curvature and keeps its
// length; everything above the skull base follows rigidly and everything below C7 stays where it is.
// NECK: heights of the C7 base and the skull base; SPINE: x and z of the column axis (vertebral bodies). Atlas millimetres.
const NECK=[-38,66],SPINE=[0,-15];
// Level markers for the hydrostatic column, left side (the right side mirrors x): carotid bifurcation (end of the common
// carotid centreline) and temple (superficial temporal artery in front of the ear, above the zygomatic arch).
const FORK=V(31.2,6.1,-.1),TEMPLE=V(57,124,24);
// Blood density 1060 kg/m3, g 9.80665 m/s2, 133.322 Pa per mmHg: mmHg of hydrostatic pressure per millimetre of height.
const MMHG_PER_MM=1060*9.80665/133.322/1000;
export const bendGLSL=`
uniform vec3 bendAxis;uniform float bendAngle;
vec3 bendTurn(vec3 v,float a){float c=cos(a),s=sin(a);return v*c+cross(bendAxis,v)*s+bendAxis*dot(bendAxis,v)*(1.-c);}
vec3 bend(vec3 p,out float a){
  const float low=${NECK[0].toFixed(1)},len=${(NECK[1]-NECK[0]).toFixed(1)};
  float u=clamp((p.y-low)/len,0.,1.);a=bendAngle*u;
  vec3 up=vec3(0.,1.,0.),along=bendAxis*bendAxis.y,across=up-along,side=cross(bendAxis,up);
  vec3 arc=abs(bendAngle)<1e-4?across*(u*len):(len/bendAngle)*(sin(a)*across+(1.-cos(a))*side);
  vec3 base=vec3(${SPINE[0].toFixed(1)},low,${SPINE[1].toFixed(1)});
  return base+along*(u*len)+arc+bendTurn(p-base-up*(u*len),a);
}`;
const vert=`
attribute vec3 shift;
varying vec3 N,P;
varying float lateral;
uniform float pulse;
${bendGLSL}
void main(){
  P=position+shift*pulse;
  float turn;
  vec3 W=bend((modelMatrix*vec4(P,1.)).xyz,turn);
  N=normalize(mat3(viewMatrix)*bendTurn(mat3(modelMatrix)*normal,turn));
  lateral=(mat3(viewMatrix)*vec3(W.x,0.,W.z+5.)).z;
  gl_Position=projectionMatrix*viewMatrix*vec4(W,1.);
}`;
const frag=`
uniform vec3 tint;
uniform float alpha,cut,pulse,facing;
varying vec3 N,P;
varying float lateral;
void main(){
 if(P.y>cut)discard;
 vec3 n=normalize(N)*(gl_FrontFacing?1.:-1.)*facing; // facing is -1 while the picture is mirrored, which swaps front and back
 float edge=pow(1.-clamp(n.z,0.,1.),2.15);
 float light=max(0.,dot(n,normalize(vec3(-.36,.68,.68))));
 float bounce=max(0.,dot(n,normalize(vec3(.86,-.26,.4))));
 float shine=pow(max(0.,dot(n,normalize(vec3(-.27,.42,.86)))),25.);
 float glint=pow(max(0.,dot(n,normalize(vec3(.62,.21,.69)))),44.);
 vec3 col=tint*(.46+.56*light+.19*bounce);
 float opacity=alpha;
 float proximity=smoothstep(-43.,20.,lateral);
 #if KIND==1
  col=tint*(.32+.67*light+.16*bounce+.019*pulse);
  col+=vec3(.22,.13,.07)*shine+vec3(.23,.12,.085)*glint+vec3(.31,.059,.031)*edge;
  col*=.80+.20*proximity;
  opacity*=.28+.72*proximity;
 #elif KIND==2
  col+=vec3(.10,.21,.43)*edge+vec3(.12,.17,.22)*shine;
  opacity*=.38+.62*proximity;
 #elif KIND==3
  col+=vec3(.31,.34,.40)*edge+vec3(.19,.16,.14)*shine;
  opacity*=.72+.54*edge+.27*light;
 #elif KIND==4
  float fibre=sin(P.x*5.1+P.z*3.41+P.y*.96+sin(P.y*.11)*3.);
  col+=tint*(.14*fibre+.1*edge)+vec3(.29,.21,.16)*shine+vec3(.44,.27,.21)*edge;
  opacity*=.72+.64*edge;
 #elif KIND==5
  col+=vec3(.30,.39,.49)*edge+vec3(.19,.175,.14)*shine;
  opacity*=.72+.71*edge;
 #else
  col+=vec3(.17,.12,.09)*shine+vec3(.23,.19,.15)*edge;
 #endif
 gl_FragColor=vec4(col,clamp(opacity,0.,1.));
}`;
function decode(data,name){
 const {verts,triangles}=data.meta.layers[name];
 const unpack=(a,n)=>new Uint16Array(a.buffer,a.byteOffset,n);
 const coords=Float32Array.from(unpack(data[name],verts*3),v=>v*data.meta.scale+data.meta.bias);
 const faces=data[name+'Tri'];
 const geo=new T.BufferGeometry();
 geo.setAttribute('position',new T.BufferAttribute(coords,3));
 geo.setAttribute('shift',new T.BufferAttribute(name==='carotid'?data.morph:new Float32Array(coords.length),3));
 geo.setIndex(new T.BufferAttribute(verts<65536?unpack(faces,triangles*3):faces,1));
 geo.computeVertexNormals();
 return geo;
}
export function createAtlas(data,uniforms,streaks,choose){
 const displacement={value:0};
 const groups=[],controls=[],selectable=[];
 function layer(name,parts) {
   const scene=new T.Scene(),rows=[];
   for(const [id,kind,tint,factor=1] of parts){
     const geo=decode(data,id);
     const mat=new T.ShaderMaterial({uniforms:{cut:uniforms.cut,bendAxis:uniforms.bendAxis,bendAngle:uniforms.bendAngle,facing:uniforms.facing,tint:{value:V(...tint)},alpha:{value:1},
       pulse:id==='carotid'?displacement:{value:0}},defines:{KIND:kind},
       vertexShader:vert,fragmentShader:frag,transparent:true,side:T.DoubleSide,depthWrite:true});
     mat.forceSinglePass=true;
     const mesh=new T.Mesh(geo,mat);
     mesh.frustumCulled=false;scene.add(mesh);
     if(id==='carotid')selectable.push(mesh);
     if(id==='deep'){
       // Opposite deep strap muscles were absent in the first neck extraction.
       const mirror=mesh.clone();mirror.scale.x=-1;scene.add(mirror);
     }
     rows.push({mat,factor});
   }
   groups.push({name,scene,rows});
 }
 // Each context layer has its own depth buffer. This avoids accumulating
 // opacity from all hidden surfaces behind the skull and cortical folds.
 layer('cortex',[['brain',5,[.39,.48,.63]]]);
 layer('skeleton',[['spine',3,[.83,.77,.65]],['skull',3,[.92,.83,.69]]]);
 layer('organs',[['organs',0,[.82,.40,.29]],['eyes',0,[.74,.79,.83],.63],['iris',0,[.13,.19,.24],.87]]);
 layer('muscles',[['deep',4,[.76,.27,.21]],['muscle',4,[.74,.33,.27]],['scm',4,[.86,.32,.24]]]);
 layer('nerve',[['nerve',0,[.95,.72,.32]]]);
 layer('blue',[['veins',2,[.058,.28,.86],.84],['jugular',2,[.054,.30,.91]]]);
 layer('red',[['arteries',1,[.87,.042,.089],.90],['carotid',1,[.89,.055,.088]]]);
 const blood=new T.Scene();
 const points=[],zones=[],breaks=[0],paths={};
 for(const [site,[key]] of Object.entries(segments)){
   const p=data[key],line=[];let length=0;
   for(let i=0;i<p.length;i+=4){
     const pos=V().fromArray(p,i);
     if(i)length+=pos.distanceTo(line.at(-1).pos);
     points.push(pos.x,pos.y,pos.z,p[i+3],length);zones.push(+site);
     line.push({pos,radius:p[i+3],length});
   }
   breaks.push(zones.length);paths[site]=line;
 }
 const streams=streaks(points,breaks,false,{cervical:true,lineFocus:new Float32Array(zones.length).fill(1),lineZone:zones});
 blood.add(streams);
 const halo=new T.Group();blood.add(halo);
 for(const [scale,width,opacity] of [[1,.028,1],[1.18,.009,.58]]){
   const ring=new T.Mesh(new T.TorusGeometry(scale,width,8,96),
     new T.MeshBasicMaterial({color:0xffd181,transparent:true,opacity,depthTest:false,depthWrite:false,side:T.DoubleSide}));
   ring.renderOrder=10;halo.add(ring);
 }
 const annotations=$('landmarks'),ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
 annotations.append(svg);
 for(const [site,[key,name]] of Object.entries(segments)){
   const btn=document.createElement('button'),line=document.createElementNS(ns,'path'),dot=document.createElementNS(ns,'circle');
   btn.textContent=name;btn.className='tag';btn.setAttribute('aria-label','观察'+name);dot.setAttribute('r','3.4');
   svg.append(line,dot);annotations.append(btn);btn.onclick=()=>choose(+site);
   controls.push({site:+site,btn,line,dot});
 }
 let current=5,fraction=.46,zoom=4,gain=5,showLabels=true;
 // Same deformation as bendGLSL, for points placed from JavaScript (labels, measuring ring, level markers).
 const UP=V(0,1,0),BASE=V(SPINE[0],NECK[0],SPINE[1]),LENGTH=NECK[1]-NECK[0];
 function bent(p){
   const axis=uniforms.bendAxis.value,angle=uniforms.bendAngle.value;
   if(!angle)return p.clone();
   const u=T.MathUtils.clamp((p.y-NECK[0])/LENGTH,0,1),a=angle*u;
   const along=axis.clone().multiplyScalar(axis.y),across=UP.clone().sub(along),side=axis.clone().cross(UP);
   const arc=Math.abs(angle)<1e-4?across.multiplyScalar(u*LENGTH):across.multiplyScalar(Math.sin(a)).addScaledVector(side,1-Math.cos(a)).multiplyScalar(LENGTH/angle);
   const local=p.clone().sub(BASE).addScaledVector(UP,-u*LENGTH).applyAxisAngle(axis,a);
   return BASE.clone().addScaledVector(along,u*LENGTH).add(arc).add(local);
 }
 // Head rotation relative to the trunk as a quaternion in atlas axes, or null for the resting anatomy. strength 0..1 fades it in.
 function pose(q,strength=1){
   let angle=0;
   if(q&&strength>0){
     const w=Math.min(1,Math.abs(q.w)),sine=Math.sqrt(1-w*w);
     angle=Math.min(2*Math.acos(w),1.05)*strength;
     if(sine>1e-5)uniforms.bendAxis.value.set(q.x,q.y,q.z).multiplyScalar((q.w<0?-1:1)/sine);else angle=0;
   }
   uniforms.bendAngle.value=angle;level.hidden=!(q&&strength>0);
 }
 // Level overlay, shown while the head pose drives the model: dashed lines at the resting heights of the temple and the
 // carotid bifurcation, and on each side the present height difference between the two with its hydrostatic pressure.
 const level=document.createElement('div');level.id='level';level.className='atlasOnly';level.hidden=true;
 level.innerHTML='<svg><path class="ref"/><path class="ref"/><path class="now"/><path class="now"/><circle r="3.2"/><circle r="3.2"/><circle r="3.2"/><circle r="3.2"/></svg>'+
   '<span class="mark">太阳穴 · 原位</span><span class="mark">颈动脉分叉 · 原位</span><span class="side"></span><span class="side"></span><span class="sum"></span>';
 annotations.after(level);
 const [refTemple,refFork,...nowPaths]=level.querySelectorAll('path'),dots=level.querySelectorAll('circle');
 const [tagTemple,tagFork,...sideText]=level.querySelectorAll('span'),summary=sideText.pop();
 // Height of the temple above the bifurcation on one side (+1 left, -1 right) in the present pose, in millimetres.
 const mirrorX=(p,side)=>V(side*p.x,p.y,p.z);
 function column(side){
   const temple=bent(mirrorX(TEMPLE,side)),fork=bent(mirrorX(FORK,side));
   return {temple,fork,height:temple.y-fork.y};
 }
 function drawLevel(camera){
   if(level.hidden)return;
   const w=innerWidth,h=innerHeight,small=w<=800;
   const screen=p=>{const v=p.clone().project(camera);return {x:(1+v.x)*w*.5,y:(1-v.y)*h*.5}};
   const span=(path,tag,point,half)=>{
     const a=screen(V(-half,point.y,point.z)),b=screen(V(half,point.y,point.z));
     path.setAttribute('d',`M${a.x} ${a.y} L${b.x} ${b.y}`);
     // named on the midline: the readouts and the vessel labels use the space beside the head
     tag.style.left=(a.x+b.x)/2+'px';tag.style.top=a.y-9+'px';
   };
   span(refTemple,tagTemple,TEMPLE,small?92:128);span(refFork,tagFork,FORK,small?92:128);
   const middle=screen(V(0,TEMPLE.y,TEMPLE.z)).x,rest=TEMPLE.y-FORK.y;
   [1,-1].forEach((side,i)=>{
     const {temple,fork,height}=column(side),t=screen(temple),f=screen(fork);
     const out=screen(mirrorX(TEMPLE,side)).x>=middle?1:-1,x=t.x+out*(small?22:44);
     nowPaths[i].setAttribute('d',`M${t.x} ${t.y} L${x} ${t.y} L${x} ${f.y} L${f.x} ${f.y}`);
     dots[2*i].setAttribute('cx',t.x);dots[2*i].setAttribute('cy',t.y);dots[2*i+1].setAttribute('cx',f.x);dots[2*i+1].setAttribute('cy',f.y);
     const change=+((height-rest)*MMHG_PER_MM).toFixed(1),text=sideText[i];
     text.innerHTML=`${side>0?'左':'右'}侧 Δh ${height.toFixed(0)} mm<br>ΔP ${(height*MMHG_PER_MM).toFixed(1)} mmHg（${change<0?'−':change>0?'+':''}${Math.abs(change).toFixed(1)}）`;
     // above the bracket's upper corner, clear of the vessel labels, and kept inside a narrow window
     text.classList.toggle('inward',out<0);text.style.top=t.y-22+'px';
     text.style.left=(out<0?Math.max(x-2,text.offsetWidth+4):Math.min(x+2,w-text.offsetWidth-4))+'px';
   });
   // where the head's own vertical axis points now
   const axis=uniforms.bendAxis.value,up=UP.clone().applyAxisAngle(axis,uniforms.bendAngle.value),deg=180/Math.PI;
   const off=Math.acos(T.MathUtils.clamp(up.y,-1,1))*deg,lateral=Math.atan2(up.x,up.y)*deg,sagittal=Math.atan2(up.z,up.y)*deg;
   const part=(value,plus,minus)=>Math.abs(value)<.5?'':` · ${value>0?plus:minus} ${Math.abs(value).toFixed(0)}°`;
   summary.textContent=`头轴偏离竖直 ${off.toFixed(0)}°`+part(lateral,'左倾','右倾')+part(sagittal,'前屈','后仰');
   const top=screen(V(0,232,-5));
   summary.style.left=top.x+'px';summary.style.top=Math.max(small?152:124,top.y-22)+'px';
 }
 function point(site,at){
   const list=paths[site],z=at*list.at(-1).length;
   let k=1;while(k<list.length-1&&list[k].length<z)k++;
   const a=list[k-1],b=list[k],t=(z-a.length)/(b.length-a.length);
   const pos=a.pos.clone().lerp(b.pos,t),r=T.MathUtils.lerp(a.radius,b.radius,t);
   return {pos,r,axis:b.pos.clone().sub(a.pos).normalize(),distance:z};
 }
 function select(site){
   if(!segments[site])return;
   current=site;fraction=zoom===6?({5:.71,10:.24,11:.32})[site]:segments[site][2];
   $('station').value=Math.round(fraction*100);
   for(const label of controls)label.btn.classList.toggle('chosen',label.site===site);
 }
 function reset(index,config){
   zoom=index;
   layerNames.forEach((key,i)=>$(key).value=config.layers[i]);
   select(5);
 }
 function sync(){
   for(const {scene,name,rows} of groups){
     const value=name==='nerve'?($('nerve').checked?.94:0):+$(name).value/100;
     if(name!=='nerve')$(name+'Pct').textContent=Math.round(value*100)+'%';
     scene.visible=value>0;
     for(const {mat,factor} of rows)mat.uniforms.alpha.value=value*factor;
   }
   fraction=+$('station').value/100;
   gain=+$('gain').value;
   streams.visible=$('particles').checked&&+$('red').value>0;
   showLabels=$('showNames').checked&&+$('red').value>0;
   annotations.hidden=!showLabels;
 }
 function project(camera){
   if(!showLabels)return;
   const w=innerWidth,h=innerHeight,small=w<=800;
   const centerX=w/2;
   const f=id=>current===id?fraction:zoom===6?({5:.71,10:.24,11:.32})[id]:segments[id][2];
   const nearRight=bent(point(11,f(11)).pos).project(camera).x>=bent(point(10,f(10)).pos).project(camera).x;
   const right=nearRight?11:10;
   for(const {site,btn,line,dot} of controls){
     const origin=point(site,f(site)).pos;
     const v=bent(origin).project(camera);
     const x=(1+v.x)*w*.5,y=(1-v.y)*h*.5;
     const hide=origin.y>uniforms.cut.value||Math.abs(v.x)>.94||y<(small?139:110)||y>h-65;
     btn.hidden=hide;line.style.display=dot.style.display=hide?'none':'';
     if(hide)continue;
     const side=site===5?(x>centerX?1:-1):site===right?1:-1;
     const title=segments[site][1]+(site===current&&gain>1?' · '+gain+'×':'');
     if(btn.textContent!==title)btn.textContent=title;
     const reach=Math.min(w*(small?.33:.207),zoom===4?218:260);
     const min=small?61:Math.min(w*.36,309);
     const max=small?w-61:w-Math.min(w*.36,336);
     const ex=T.MathUtils.clamp(centerX+side*reach,min,max);
     const ey=T.MathUtils.clamp(y+(site===5?14:site===10?-35:-53),small?178:139,h-(small?161:128));
     btn.style.left=ex+'px';btn.style.top=ey+'px';
     line.setAttribute('d','M'+x+' '+y+' L'+(ex-side*52)+' '+ey+' L'+ex+' '+ey);
     dot.setAttribute('cx',x);dot.setAttribute('cy',y);
     dot.setAttribute('fill',current===site?'#ffce77':'#ff796b');
   }
 }
 function render(renderer,camera,phase){
   displacement.value=phase*gain;
   const {pos,r,axis,distance}=point(current,fraction);
   const damp=1-T.MathUtils.smoothstep(pos.y,55,85);
   const diameter=2*r*(1+.08*phase*damp);
   const centre=bent(pos);
   halo.position.copy(centre);halo.quaternion.setFromUnitVectors(V(0,0,1),bent(pos.clone().add(axis)).sub(centre).normalize());
   halo.scale.setScalar((r+.62)*(1+.08*phase*gain*damp));
   halo.visible=showLabels&&pos.y<=uniforms.cut.value;
   $('atlasD').textContent=diameter.toFixed(2)+' mm';
   $('atlasAt').textContent=distance.toFixed(1)+' mm';
   $('atlasDelta').textContent='+'+(8*phase*damp).toFixed(1)+'%';
   for(const {scene} of groups)if(scene.visible){
     renderer.clearDepth();renderer.render(scene,camera);
   }
   renderer.clearDepth();renderer.render(blood,camera);
   project(camera);drawLevel(camera);
 }
 return {sync,reset,render,select,selectable,pose};
}
