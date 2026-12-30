const $=i=>document.getElementById(i),red=matchMedia('(prefers-reduced-motion: reduce)');
function fallback(){const d=l=>l.map(a=>'M'+a.map(p=>p[0]+' '+-p[1]).join('L')+'Z').join('');
 document.documentElement.classList.remove('webgl-ready');$('c').remove();$('reset').remove();
 $('fb').innerHTML=`<svg viewBox="-4.6 -4.6 9.2 9.2" role="img" aria-label="HAMXELL emblem">${GEO.blue.map(p=>`<path fill="#1240e0" d="${d(p)}"/>`).join('')}${GEO.arcs.map(p=>`<path fill="#a6e01f" d="${d(p)}"/>`).join('')}<circle r="${GEO.r}" fill="#a6e01f"/></svg>`}
// Re-evaluate the experience when the OS motion preference changes. A reload
// selects the static fallback or restores the interactive scene consistently.
red.addEventListener('change',()=>location.reload());
if(red.matches){fallback()}else try{const c=$('c'),lite=innerWidth<700||(navigator.hardwareConcurrency||4)<=4,h=HX(c,GEO,{lite});h.word.forEach(w=>w.visible=false);
const fit=()=>{h.size(innerWidth,innerHeight,Math.min(devicePixelRatio,lite?1.5:2))};addEventListener('resize',fit);fit();document.documentElement.classList.add('webgl-ready');
let hk=0,p=0,rx=0,ry=0,vx=0,vy=0,mx=0,my=0,drag=null,tap=-9,last=0;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),sm=(a,b)=>{const k=clamp((p-a)/(b-a),0,1);return k*k*(3-2*k)},bump=(a,b,c,d)=>sm(a,b)*(1-sm(c,d));
c.onpointerdown=e=>{drag={x:e.clientX,y:e.clientY,d:0,t:performance.now()/1000};vx=vy=0;c.setPointerCapture(e.pointerId)};
c.onpointermove=e=>{mx=e.clientX/innerWidth*2-1;my=e.clientY/innerHeight*2-1;if(!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
 drag.d+=Math.abs(dx)+Math.abs(dy);vy=dx*.006;vx=dy*.006;ry+=vy;rx=clamp(rx+vx,-1.3,1.3);drag.x=e.clientX;drag.y=e.clientY};
c.onpointerup=()=>{if(drag&&drag.d<8&&performance.now()/1000-drag.t<.3)tap=performance.now()/1000;drag=null};c.onpointercancel=()=>drag=null;
const reset=()=>{rx=vx=vy=0;ry=ry%(Math.PI*2);if(ry>Math.PI)ry-=Math.PI*2;if(ry<-Math.PI)ry+=Math.PI*2;home=true;scrollTo({top:0,behavior:red.matches?'auto':'smooth'})};let home=false;
$('reset').onclick=reset;
addEventListener('keydown',e=>{const k={ArrowLeft:[0,-.2],ArrowRight:[0,.2],ArrowUp:[-.2,0],ArrowDown:[.2,0]}[e.key];
 if(k&&e.shiftKey){rx+=k[0];ry+=k[1];e.preventDefault()}if(e.key==='Home'||e.key==='Escape')reset();if(e.key==='Enter'&&e.target===c)tap=performance.now()/1000});
c.addEventListener('pointerdown',()=>home=false);
c.addEventListener('webglcontextlost',e=>{e.preventDefault();location.reload()});
function frame(ms){requestAnimationFrame(frame);if(document.hidden)return;const t=ms/1000,dt=Math.min(.05,t-last);last=t;
 const max=document.documentElement.scrollHeight-innerHeight,goal=max>0?clamp(scrollY/max,0,1):0,still=red.matches;
 p=still?goal:p+(goal-p)*Math.min(1,dt*7);
 if(home){rx*=.88;ry*=.88}else if(!drag&&!still){ry+=vy;rx=clamp(rx+vx,-1.3,1.3);vx*=.88;vy*=.88}
 h.world(still?3:t,1-.55*sm(.85,1));const hold=drag&&drag.d<8&&t-drag.t>.25;hk+=((hold?1:0)-hk)*(still?1:.12);
 const intro=1-sm(0,.2),orbit=bump(.05,.25,.75,.93),split=bump(.25,.45,.72,.92),travel=bump(.48,.62,.66,.8),q=t-tap,kick=q<1?Math.sin(Math.PI*q)*(1-q*.5):0;
 h.arcs.forEach((g,i)=>{const b=g.userData.c,a=orbit*(1.8+sm(.1,.8)*2.5),R=1+orbit*.55+kick*.12+hk*.45,s=Math.sin(a),k=Math.cos(a);
  g.position.set((b.x*k-b.y*s)*R,(b.x*s+b.y*k)*R,orbit*(i%2?1.5:-1.5));g.rotation.set(orbit*(i%2?.9:-.9),orbit*.6,a)});
 h.blue.forEach((g,i)=>{const b=g.userData.c,R=1+split*.9+kick*.22+hk*.5;g.position.set(b.x*R,b.y*R,(split+hk*.7)*(i-1.5)*1.3);g.rotation.set(split*b.y*.5+hk*(i%2?.4:-.4),-split*b.x*.5,split*.5)});
 h.ball.scale.set(1+kick*.15,1+kick*.15,.5+split*.5);
 h.energy(.25+hk+kick*.8+split*.3+(still?0:.05*Math.sin(t*1.6)));h.pulse(q/1.1);
 const idle=still||drag?0:1;h.root.rotation.set(rx+idle*.04*Math.sin(t*.5)*(1-goal),ry+idle*.1*Math.sin(t*.33)*(1-goal),0);
 h.key.position.set(-4+mx*6,6-my*5,8);
 const half=5.3+orbit*2.4+split*1.4+hk*1.8,d=half/Math.tan(.2618)/Math.min(1,h.C.aspect*1.05),dist=d*(1+intro*.15+travel*.12),yaw=travel*.8-intro*.6,lift=intro*.3;
 h.C.position.set(dist*Math.sin(yaw)*Math.cos(lift)+(still?0:mx*.7*(1-goal)),dist*Math.sin(lift)+(still?0:-my*.5*(1-goal)),dist*Math.cos(yaw)*Math.cos(lift));h.C.lookAt(0,0,0);
 if(!still)h.dust.rotation.y=t*.012+p;h.draw();
 window.__s={p,rx,ry,tap,arc:h.arcs[0].position.length(),home:h.arcs[0].userData.c.length()}}
requestAnimationFrame(frame)}catch(e){console.warn(e);fallback()}
