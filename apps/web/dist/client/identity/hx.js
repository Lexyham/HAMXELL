function HX(canvas,geo,o){
const T=THREE,R=new T.WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:!!o.film,powerPreference:'high-performance'});
R.toneMapping=T.ACESFilmicToneMapping;R.outputColorSpace=T.SRGBColorSpace;R.setClearColor(0x050608);
const S=new T.Scene,C=new T.PerspectiveCamera(30,1,.1,200),root=new T.Group;S.add(root);
const env=new T.Scene;env.background=new T.Color(0x07080a);
[[0,9,4,12,3,5],[-10,1,3,2,12,3],[10,-2,2,1.5,10,2],[2,-8,6,8,1,1]].forEach(([x,y,z,w,h,i])=>{const m=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({color:new T.Color(i,i,i),side:2}));m.position.set(x,y,z);m.lookAt(0,0,0);env.add(m)});
S.environment=new T.PMREMGenerator(R).fromScene(env,.03).texture;
const key=new T.DirectionalLight(0xffffff,1.1);key.position.set(-4,6,8);S.add(key);
const core=new T.PointLight(0xaee62e,0,30,1.5);core.position.z=1.6;root.add(core);
const mat=(c,e)=>new T.MeshPhysicalMaterial({color:c,roughness:.32,metalness:.15,clearcoat:1,clearcoatRoughness:.18,emissive:c,emissiveIntensity:e,envMapIntensity:.7});
const bm=mat(0x1240e0,.3),gm=mat(0xa6e01f,.22),wm=mat(0xf4f4f4,.38);
function part(loops,m){
 const P=a=>a.map(p=>new T.Vector2(p[0],p[1])),s=new T.Shape(P(loops[0]));loops.slice(1).forEach(h=>s.holes.push(new T.Path(P(h))));
 const g=new T.ExtrudeGeometry(s,{depth:.34,bevelThickness:.05,bevelSize:.025,bevelOffset:-.025,bevelSegments:3});
 g.computeBoundingBox();const c=g.boundingBox.getCenter(new T.Vector3);g.translate(-c.x,-c.y,-c.z);
 const mesh=new T.Mesh(g,m),grp=new T.Group;grp.add(mesh);grp.userData={c:new T.Vector3(c.x,c.y,0),mesh};root.add(grp);grp.position.copy(grp.userData.c);return grp}
const blue=geo.blue.map(p=>part(p,bm)),arcs=geo.arcs.map(p=>part(p,gm)),word=geo.word.map(p=>part(p,wm));
const r=geo.r,ball=new T.Mesh(new T.SphereGeometry(r,64,48),gm.clone());ball.scale.z=.5;root.add(ball);
const cv=document.createElement('canvas');cv.width=cv.height=128;const x=cv.getContext('2d'),gr=x.createRadialGradient(64,64,0,64,64,64);
gr.addColorStop(0,'rgba(255,255,255,.9)');gr.addColorStop(.25,'rgba(255,255,255,.25)');gr.addColorStop(1,'rgba(255,255,255,0)');x.fillStyle=gr;x.fillRect(0,0,128,128);
const tex=new T.CanvasTexture(cv),sm=c=>new T.SpriteMaterial({map:tex,color:c,transparent:true,blending:T.AdditiveBlending,depthWrite:false});
const glow=new T.Sprite(sm(0x8ccc18));root.add(glow);
const ring=new T.Mesh(new T.RingGeometry(.98,1,128),new T.MeshBasicMaterial({color:0xaee62e,transparent:true,blending:2,depthWrite:false}));root.add(ring);
const N=o.lite?150:420,pa=new Float32Array(N*3);let q=7;const rnd=()=>(q=q*16807%2147483647)/2147483647;
for(let i=0;i<N*3;i+=3){pa[i]=(rnd()-.5)*30;pa[i+1]=(rnd()-.5)*18;pa[i+2]=(rnd()-.7)*22}
const pg=new T.BufferGeometry;pg.setAttribute('position',new T.BufferAttribute(pa,3));
const dust=new T.Points(pg,new T.PointsMaterial({map:tex,color:0x6f8cff,size:.13,transparent:true,opacity:.6,depthWrite:false,blending:2}));S.add(dust);
dust.visible=false;ring.visible=false;
const W=new T.Group;S.add(W);
const ob=new T.MeshStandardMaterial({color:0x0b0d12,metalness:.9,roughness:.26,envMapIntensity:1.4});
for(let i=0;i<18;i++){const m=new T.Mesh(new T.BoxGeometry(1.1+rnd()*1.8,14+rnd()*16,.7),ob),s=i%2?1:-1;
 m.position.set(s*(5+rnd()*13),(rnd()-.5)*12,-7-rnd()*13);m.rotation.set(0,-s*(.3+rnd()*.5),-.55);W.add(m)}
const tc=document.createElement('canvas');tc.width=256;tc.height=16;const tx=tc.getContext('2d'),tg=tx.createLinearGradient(0,0,256,0);
tg.addColorStop(0,'#0000');tg.addColorStop(.85,'#fff');tg.addColorStop(1,'#0000');tx.fillStyle=tg;tx.fillRect(0,6,256,4);
const tt=new T.CanvasTexture(tc),trails=[0,1,2,3,4].map(i=>{const m=new T.Mesh(new T.PlaneGeometry(13,.32),new T.MeshBasicMaterial({map:tt,color:i%2?0xaee62e:0x2458ff,transparent:true,blending:2,depthWrite:false}));m.rotation.z=.55;W.add(m);return m});
const glass=new T.Mesh(new T.BoxGeometry(2.4,30,.9),new T.MeshPhysicalMaterial({transmission:1,thickness:2.5,ior:1.6,roughness:.04,metalness:0,clearcoat:1,envMapIntensity:1.5}));glass.rotation.z=-.55;glass.visible=false;S.add(glass);
return{world(t,dim){W.scale.x=Math.min(1,C.aspect*.75);trails.forEach((m,i)=>{const u=((t*(.09+i*.013)+i*.23)%1)*50-25,o=(i-2)*4.2;m.position.set(u*.852-o*.523,u*.523+o*.852,-5-i);m.material.opacity=.8*dim});ob.envMapIntensity=1.4*dim;ob.color.setScalar(.012*dim)},
 sweep(k){glass.visible=k>0&&k<1;glass.position.set(-18+36*k,0,5)},T,R,S,C,root,blue,arcs,word,ball,glow,ring,core,key,dust,
 pulse(p){ring.visible=false;ring.scale.setScalar(r+p*6);ring.material.opacity=(1-p)*.7},
 energy(e){core.intensity=8*e;ball.material.emissiveIntensity=.2+.35*e;glow.scale.setScalar(.01+e*3.2);glow.material.opacity=Math.min(1,e)*.55},
 size(w,h,d){R.setPixelRatio(d||1);R.setSize(w,h,false);C.aspect=w/h;C.updateProjectionMatrix()},
 draw(){R.render(S,C)}}}
