/* 碎片变形。每一片正面是这张画、背面是下一张；飞起来进到一条绕着画转的环里，再从环里落进新位置。
   位置分两份：home() 是编排好的路线，只由进度算出来；aO 是被指针惊动后的偏离，由变换反馈逐帧推演 */
codimgStage(async (kit) => {
  const { gl, spec, clamp } = kit;
  const count = kit.pics.length;
  const solo = count === 1 && spec.alone !== 'self'; // 只有一张：揉成星球
  const self = count === 1 && !solo; // 只有一张：碎了再拼回自己
  // 画在屏幕上很小时少碎几片：每片至少三个点宽，再小就是一团灰
  const room = Math.min(...kit.pics.map((p) => ((f) => (f.w * f.h) / kit.dpr ** 2 / 9)(kit.fit(p))));
  const want = Math.round(clamp(spec.pieces, 200, Math.max(1500, Math.min(room, kit.low ? 8000 : 60000))));
  const D = 2.4; // 镜头到画面的距离，以窗口高度为 1
  const LOOSE = 3.4; // 被惊起的碎片，最后一次碰过以后几秒全部归位
  const SNAP = 0.8; // 归位的最后这几秒越收越紧；一程飞完还在外面的，也在这么久以内收回来

  /* ── 着色器 ── */
  const WAY = `
uniform float uT,uTime,uTurn,uBall,uSpread; uniform vec4 uA,uB,uRing,uSpin; uniform vec4 uHalf; uniform vec2 uFrom,uTo,uReach,uRoom; uniform int uWay,uForm;
const float PI=3.14159265;
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
float ease(float x){x=clamp(x,0.,1.);return x*x*x*(x*(x*6.-15.)+10.);}
float hump(float a,float b,float p){return smoothstep(0.,a,p)*(1.-smoothstep(b,1.,p));}
vec2 spot(vec4 P,vec2 c){return vec2(c.x-P.x*.5,P.y*.5-c.y)*P.z;}
// 无散度的流场：挨着的碎片去向相近，像一群鸟
vec3 flow(vec3 p){vec3 a=p*3.1+vec3(0.,uTime*.21,1.7),b=p.yzx*6.3+vec3(uTime*.17,2.,0.);
 return vec3(sin(a.y)+cos(a.z*1.3),sin(a.z)+cos(a.x*1.2),sin(a.x)+cos(a.y*1.1))*.7+vec3(sin(b.y)+cos(b.z),sin(b.z)+cos(b.x),sin(b.x)+cos(b.y))*.3;}
vec4 quat(vec3 ax,float a){return vec4(ax*sin(a*.5),cos(a*.5));}
vec4 qmul(vec4 a,vec4 b){return vec4(a.w*b.xyz+b.w*a.xyz+cross(a.xyz,b.xyz),a.w*b.w-dot(a.xyz,b.xyz));}
vec3 turn(vec4 q,vec3 v){return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);}
vec4 facing(vec3 n){vec3 a=vec3(-n.y,n.x,0.);float w=1.+n.z;return w<.001?vec4(1.,0.,0.,0.):normalize(vec4(a,w));} // 把 z 轴转到 n
// 环：绕着画转，前半圈从画前面过，后半圈从画后面过
vec3 orbit(float th,float r,float h){vec3 q=vec3(cos(th)*r,h,sin(th)*r);q.yz=rot(-uRing.z)*q.yz;q.xy=rot(uRing.w)*q.xy;return q;}
vec3 ball(vec2 k){float a=k.x+uSpin.x;vec3 n=vec3(cos(k.y)*sin(a),sin(k.y),cos(k.y)*cos(a));n.yz=rot(uSpin.y)*n.yz;n.xy=rot(.32)*n.xy;return n;}
// 每一片什么时候走、什么时候到：离起点近的先走，离新画焦点远的先到，脸总是最后拼上
vec2 span(vec2 a,vec2 b,vec4 s){float oa=min(length(a-uFrom)/uReach.x,1.),ob=1.-min(length(b-uTo)/uReach.y,1.);
 if(uForm==1)ob=s.z;
 if(uWay==1)return vec2(.13*(pow(oa,.85)*.8+s.x*.2),1.-.42*(1.-(ob*.86+s.y*.14))); // 炸开：一下子传遍，慢慢收拢
 if(uWay==3){float t=uSpread*(pow(oa,.85)*.86+s.x*.14);return vec2(t,t+1.-uSpread);}
 return vec2(uSpread*(pow(oa,.85)*.84+s.x*.16),1.-uSpread*(1.-(ob*.86+s.y*.14)));}
// 编排好的路线。air：离开原位多少；p：这一片自己的进度；n：落点的朝向
void home(vec4 a,vec4 b,vec4 s,vec4 k,out vec3 P,out float air,out float p,out vec4 q){
 vec3 up=normalize(orbit(0.,0.,1.));vec2 A=spot(uA,a.xy),B2=spot(uB,b.xy);vec3 B=vec3(B2,0.);vec4 qB=vec4(0.,0.,0.,1.);
 if(uForm==1){vec3 n=ball(k.yz);B=n*uBall;
  if(k.w>1.5){B=orbit(k.y+uSpin.x*(1.5-k.z*.5),uBall*mix(1.36,2.05,k.z),(s.z-.5)*.012);n=normalize(up+(s.xyw-.5)*.5);}
  qB=facing(n);}
 vec2 w=span(A,B2,s);p=clamp((uT-w.x)/(w.y-w.x),0.,1.);
 vec3 H=mix(vec3(A,0.),B,ease((p-.35)/.3));q=vec4(0.,0.,0.,1.);
 float e=0.;vec3 M=H;
 vec2 nA=A/uHalf.xy,nB=uForm==1?nA:B.xy/uHalf.zw; // 在画里的位置，-1..1：换算到整个窗口，横画在竖屏上也飞得满
 if(uWay==0){ // 环
  float r=mix(uRing.x,uRing.y,k.x)+(s.w-.5)*.05;vec2 m=vec2(cos(uRing.w),sin(uRing.w));
  float ta=acos(clamp(dot(A,m)/r,-.97,.97)),tb=acos(clamp(dot(B.xy,m)/r,-.97,.97)),base=uTurn*(w.y-w.x),d=tb-ta-base;
  d-=6.2831853*floor((d+.7*PI)/6.2831853);
  float th=ta+(base+d)*ease(p*.94+.03)+(s.z-.5)*2.1*hump(.5,.5,p); // 拉开成长长一条，首尾相接就是一圈
  M=orbit(th,r,(s.z-.5)*.055+.03*sin(th*2.+uTime*.5+k.x*4.));
  e=hump(.34,.66,p);
  q=facing(normalize(mix(vec3(0.,0.,1.),up,.55*e)));
 }else if(uWay==1){ // 炸开，悬在空中，再合上
  float x=1.-clamp(p/.3,0.,1.);e=(1.-x*x*x)*(1.-ease((p-.5)/.5));
  vec2 away=A-uFrom;away/=length(away)+.02;
  M=vec3((mix(nA,nB,ease((p-.35)/.45))*.9+away*.35*s.w+(s.zx-.5)*.4)*uRoom*(.8+.3*p),-.45+1.35*s.w*s.w+.2*k.w);
  M+=flow(H*.8+vec3(s.w))*.07;
 }else if(uWay==2){ // 龙卷风
  float y=mix(nA.y,nB.y,p)*uRoom.y,hh=clamp(y+.5,0.,1.),R=min(uRing.y*1.15,uRoom.x*1.55),r=.07+.5*pow(hh,1.5)+.12*s.w*hh+.03*sin(uTime*2.+hh*7.),ta=atan(A.x,.3),tb=atan(B.x,.3);
  float th=ta+(floor((uTurn*1.7*(w.y-w.x))/6.2831853+.5)*6.2831853+tb-ta)*ease(p);
  M=vec3(sin(th)*r*R+.05*sin(hh*4.+uTime),y,cos(th)*r*R);e=hump(.3,.7,p);
  q=facing(normalize(mix(vec3(0.,0.,1.),vec3(sin(th),.25,cos(th)),e*.8)));
 }else{ // 原地翻牌
  e=sin(PI*p);M=vec3(mix(A,B.xy,ease(p)),.12+.1*s.w);
 }
 P=mix(H,M,e);air=clamp(e*1.6,0.,1.);
 if(uForm==1){float g=ease((p-.6)/.4);q=normalize(mix(q,dot(q,qB)<0.?-qB:qB,g));air=max(air,g);}
}`;
  const ATTR = `layout(location=0) in vec4 aA;layout(location=1) in vec4 aB;layout(location=2) in vec4 aS;layout(location=3) in vec4 aK;`;
  const SIM = `${ATTR}layout(location=5) in vec3 aO;layout(location=6) in vec3 aV;
uniform float uDt,uHold,uHit,uLoose,uKeep;uniform vec2 uM,uMV;out vec3 vO;out vec3 vV;
${WAY}
void main(){
 vec3 h;float air,p;vec4 q;home(aA,aB,aS,aK,h,air,p,q);
 vec3 at=h+aO,v=aV,f=vec3(0.);vec2 d=at.xy-uM;float r=length(d)+1e-4,far=length(aO);
 // 划过：离指针越近、划得越快，惊得越远
 float near=exp(-r*r/.007)*uHit*min(length(uMV),5.);
 f+=vec3(d/r*(5.+aS.x*8.)+uMV*2.6*aS.y,(aS.z*1.4-.2)*13.)*near;
 // 离巢之后跟着流场成群飞；流场会一直推着几片不放，所以要慢慢撤掉
 f+=flow(at+vec3(0.,0.,aS.y*.25))*smoothstep(.03,.3,length(v))*smoothstep(0.,.12,far)*(1.-uHold)*min(length(v),1.2)*2.6*uLoose;
 // 按住：绕着指针盘旋的鸟群
 vec3 c=vec3(d,at.z-.12);float R=.09+.24*aS.x*aS.x+.05*sin(uTime*1.3+aS.w*6.3),rq=length(c)+1e-4;vec3 ax=normalize(vec3(.35*sin(uTime*.4),1.,.55));
 f+=uHold*(-c/rq*(rq-R)*34.+cross(ax,c/rq)*(3.2+2.*aS.y)+(flow(at*1.4)-flow(vec3(uM,0.)*1.4))*2.6);
 f-=aO*mix(6.+16.*aS.z,0.,uHold);
 v=(v+f*uDt)*exp(-uDt*mix(4.2+2.4*aS.z,2.6,uHold))*uKeep;vec3 o=(aO+v*uDt)*uKeep;
 if(near<.001&&uHold<.01&&length(o)<.0006&&length(v)<.004){o=vec3(0.);v=vec3(0.);}
 vO=o;vV=v;gl_Position=vec4(0.);
}`;
  /** 一片的摆放：位置、朝向、正反面，画面和影子共用。c：这个点是哪个角，-1..1，z 是厚度方向 */
  const PLACE = `${ATTR}layout(location=4) in uvec2 aI;layout(location=5) in vec3 aO;
uniform vec4 uCam;uniform vec4 uView;uniform float uGrow,uDeep;
${WAY}
#define CARD vec3(vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.,0.)
vec3 P,N,mid;vec4 r,box;vec2 uv,big;float high,air,p,f;int face;uint who;
void place(vec3 c){
 vec4 q;home(aA,aB,aS,aK,P,air,p,q);float far=length(aO);P+=aO;high=P.z;
 f=clamp(max(air,far*4.),0.,1.);
 // 翻奇数个半圈，正面换成背面；被惊起时也会翻
 float turns=1.+2.*floor(aS.y*1.99),th=PI*turns*ease(p)+far*(9.+22.*aS.x)*(aS.z>.5?1.:-1.)+f*sin(uTime*(1.1+aS.x*1.7)+aS.w*6.3)*.5;
 float n=floor(th/PI+.5),ph=th-n*PI;face=int(mod(n,2.));
 vec4 b=face==0?aA:aB;float u=face==0?uA.z:uB.z;vec2 S=face==0?uA.xy:uB.xy;
 vec2 pad=b.zw+.4/u*uView.w;u*=1.+f*(.16+.3*aS.w)+(uForm==1?ease((p-.6)/.4)*uGrow:0.); // 四周放宽一点点，拼合处才不漏缝
 float g=aS.w*6.2832;r=qmul(q,quat(vec3(cos(g),sin(g),0.),ph));
 N=turn(r,vec3(0.,0.,1.));mid=P;P+=turn(r,vec3(c.xy*pad*u,c.z*uDeep*f));
 uv=(b.xy+vec2(c.x,-c.y)*pad)/S;box=vec4(b.xy,pad)/S.xyxy;big=u*S;who=face==0?aI.x:aI.y;
}
vec3 cam(vec3 v){v.xz=rot(uCam.x)*v.xz;v.yz=rot(uCam.y)*v.yz;v.z+=uCam.z;return v;}
vec4 lens(vec3 v){float w=max(.05,1.-v.z/${D.toFixed(2)});return vec4(v.xy*uView.xy+vec2(uView.z,uCam.w)*w,-v.z*.3*w,w);}`;
  // 受光：lum 是迎光多少。深底上背光的压暗；浅底上只压一点，再照原来的色相加浓，不然橙的发褐、白的发灰
  const LIGHT = `uniform float uLit;const vec3 L=vec3(-.36,.55,.75);
vec3 shine(vec3 c,float lum,float f){float m=max(c.r,max(c.g,c.b));return mix(c,mix(c*(.3+.92*lum),(m-(m-c)*(1.3-.3*lum))*(.86+.16*lum),uLit),f);}`;
  // 画碎片。片大时（SLAB）看得出厚度：画的是一块板的外壳，在片元里沿视线走进去，先碰到正面就是画，先碰到侧面就是断口
  const DRAW = `${PLACE}
${LIGHT}
out vec2 vU;out vec3 vW;flat out vec4 vL;flat out uint vI;flat out int vF;
#ifdef SLAB
out float vZ;flat out vec3 vX,vY;flat out vec4 vE,vB;
#endif
vec3 look(vec3 v){return cam(v)-vec3(0.,0.,uCam.z);}
void main(){
#ifdef SLAB
 place(vec3((ivec3(0x287a,0x2af,0x31e3)>>gl_VertexID)&1)*2.-1.);
#else
 place(CARD);
#endif
 vec3 e=cam(P);gl_Position=lens(e);if(e.z>${(D * 0.82).toFixed(2)})gl_Position=vec4(2.,2.,2.,1.);
 vec3 n=look(N);
#ifdef SLAB
 // 眼睛的位置换算到碎片自己的坐标里：横竖和贴图一致，z 是离板子正中多远，w 是板子的半厚
 vec3 E=vec3(0.,0.,${D.toFixed(2)})-cam(mid);vX=look(turn(r,vec3(1.,0.,0.)));vY=look(turn(r,vec3(0.,1.,0.)));
 vE=vec4(box.xy+vec2(dot(E,vX),-dot(E,vY))/big,dot(E,n),uDeep*f);vB=box;vZ=dot(P-mid,N);
#endif
 vec3 V=normalize(vec3(-e.xy*.4,${D.toFixed(2)}-e.z));if(dot(n,V)<0.)n=-n;
 vL=vec4(max(0.,dot(n,L)),pow(max(0.,dot(reflect(-L,n),V)),34.)*f*(.6+.8*aS.x),f,clamp((-e.z-.02)*1.05,0.,.72)*f);
 vU=uv;vI=who;vF=face;vW=P;
}`;
  const FRAG = `${LIGHT}
in vec2 vU;in vec3 vW;flat in vec4 vL;flat in uint vI;flat in int vF;
#ifdef SLAB
in float vZ;flat in vec3 vX,vY;flat in vec4 vE,vB;
#endif
uniform sampler2D uCA,uCB,uShade;uniform usampler2D uIA,uIB;uniform vec4 uSh;uniform vec3 uBack;uniform vec2 uBev;out vec4 o;
bool own(vec2 u){return (vF==0?textureLod(uIA,u,0.).r:textureLod(uIB,u,0.).r)==vI;}
// 飞近了，编号图的一格有好几个像素大：看四周四格各占多少，斜边就还是斜的，不是一级一级的台阶
float share(vec2 u){
 ivec2 z=vF==0?textureSize(uIA,0):textureSize(uIB,0);vec2 q=u*vec2(z)-.5,k=fract(q);ivec2 a=clamp(ivec2(floor(q)),ivec2(0),z-1),b=min(a+1,z-1);
 vec4 w=vF==0?vec4(equal(uvec4(texelFetch(uIA,a,0).r,texelFetch(uIA,ivec2(b.x,a.y),0).r,texelFetch(uIA,ivec2(a.x,b.y),0).r,texelFetch(uIA,b,0).r),uvec4(vI)))
  :vec4(equal(uvec4(texelFetch(uIB,a,0).r,texelFetch(uIB,ivec2(b.x,a.y),0).r,texelFetch(uIB,ivec2(a.x,b.y),0).r,texelFetch(uIB,b,0).r),uvec4(vI)));
 return mix(mix(w.x,w.y,k.x),mix(w.z,w.w,k.x),k.y);}
void main(){
 vec2 px=dFdx(vU)*.25+dFdy(vU)*.25,py=dFdx(vU)*.25-dFdy(vU)*.25,e=1./vec2(vF==0?textureSize(uIA,0):textureSize(uIB,0));
 float f=vL.z;int n,wall=0;
 ${kit.dpr > 1.5 ? 'const bool near=false;' : 'bool near=f>.02&&length(dFdx(vU)/e)<.8&&length(dFdy(vU)/e)<.8;'} // 高分屏上一格不到两个像素，看不出台阶，省下来
 if(near&&own(vU+e)&&own(vU-e)&&own(vU+vec2(e.x,-e.y))&&own(vU+vec2(-e.x,e.y)))n=4;
 else if(near){vec4 w=vec4(share(vU+px),share(vU-px),share(vU+py),share(vU-py));n=int(dot(step(.5,w),vec4(1.))+.5);}
 else n=int(own(vU+px))+int(own(vU-px))+int(own(vU+py))+int(own(vU-py));
#ifdef SLAB
 // 从这一点沿视线穿过板子，横着一共走多远；分几步走，每步问一次是不是到了碎片里面。两条视线的步子错开，步数少也不会漏
 vec3 at=vec3(vU,vZ),d=at-vE.xyz;d+=vec3(lessThan(abs(d),vec3(1e-7)))*2e-7;
 vec3 far=(mix(vec3(vB.xy-vB.zw,-vE.w),vec3(vB.xy+vB.zw,vE.w),step(0.,d))-at)/d;
 vec2 hit,go=d.xy*max(0.,min(min(far.x,far.y),far.z));
 if(abs(vZ)<vE.w*.999)n=0; // 从板子边上进来的，没有正面可碰
 float trek=length(go/e),steps=clamp(ceil(trek*.25),1.,6.);
 if(n<4&&trek>.5){
  for(int i=0;i<2;i++)for(float j=float(i)*.5;j<=steps;j++){vec2 h=vU+(i<1?px:-px)+go*(j/steps);if(near?share(h)>.5:own(h)){wall+=2;hit=h;break;}}
  wall=min(wall,4-n);
 }
#endif
 if(n+wall==0){ // 贴合着的时候，压在两格交界上的点两边都试一次，免得谁都不要
  if(f>.02||!(own(vU+vec2(e.x,0.)*.6)||own(vU-vec2(e.x,0.)*.6)||own(vU+vec2(0.,e.y)*.6)||own(vU-vec2(0.,e.y)*.6)))discard;}
 vec4 c=vF==0?texture(uCA,vU):texture(uCB,vU);
 float edge=0.;
 if(f>.01){vec2 s=e*(vF==0?uBev.x:uBev.y);edge=near?1.-share(vU-s)-.8*(1.-share(vU+s)):float(!own(vU-s))-.8*float(!own(vU+s));} // 迎光的边亮，背光的边暗
 vec3 k=shine(c.rgb,vL.x,f)*(1.+edge*mix(.3,.14,uLit)*f)+(vec3(1.,.97,.9)*.55+c.rgb*.5)*vL.y*
#ifdef SLAB
 .3; // 大片子整面反光会白成一块
#else
 .6;
#endif
#ifdef SLAB
 if(wall>0){ // 断口：颜色往碎片里面挪几格再取，边上那一格常混着隔壁的颜色；明暗看侧面朝哪，当成椭圆来算，照编号图算会一格一格地跳
  vec2 g=normalize((hit-vB.xy)*e/(vB.zw*vB.zw)+1e-9),s=2.*e;
  vec2 u=hit+s*(vec2(own(hit+vec2(s.x,0.)),own(hit+vec2(0.,s.y)))-vec2(own(hit-vec2(s.x,0.)),own(hit-vec2(0.,s.y))));if(!own(u))u=hit;
  vec4 b=vF==0?texture(uCA,u):texture(uCB,u);
  float part=float(wall)/float(n+wall);k=mix(k,shine(b.rgb,max(0.,dot(vX*g.x-vY*g.y,L)),f)*mix(.8,.9,uLit),part);c.a=mix(c.a,b.a,part);
 }
#endif
 if(c.a<.02)discard;
 float sh=texture(uShade,(vW.xy*uSh.xy)*.5+.5).r;k*=1.-mix(.62,.2,uLit)*sh*(1.-f*.8);
 k=mix(k,uBack,vL.w);
 o=vec4(mix(uBack,k,c.a),f<.02?1.:mix(1.,float(n+wall)*.25,smoothstep(0.,.08,f))); // 半透明的地方透出底色，不透出后面的碎片
}`;
  // 落在画面上的影子：沿光的方向把飞着的碎片压到画面上
  const CAST = `${PLACE}
uniform vec4 uSh;uniform float uLit;out vec2 vU;flat out uint vI;flat out int vF;flat out float vA;
void main(){place(CARD);vec2 g=P.xy+vec2(.3,-.45)*max(P.z,0.);gl_Position=vec4(g*uSh.xy,0.,1.);vA=smoothstep(.01,.05,high)*f*(1.-smoothstep(mix(.25,.02,uLit),mix(.9,.2,uLit),high)*mix(.75,1.,uLit));if(vA<=0.)gl_Position=vec4(2.,2.,2.,1.);vU=uv;vI=who;vF=face;}`;
  const CASTF = `in vec2 vU;flat in uint vI;flat in int vF;flat in float vA;uniform usampler2D uIA,uIB;out vec4 o;
void main(){if((vF==0?textureLod(uIA,vU,0.).r:textureLod(uIB,vU,0.).r)!=vI)discard;o=vec4(vA);}`;
  // 停着时的整张画 0、垫在后面的淡影 1、星球里的核 2、纸 3、纸上的影子 4
  const PLANE = `uniform vec4 uCam,uView,uBox;out vec2 vU;out vec2 vP;
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
void main(){vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;vec3 v=vec3(c*uBox.xy,uBox.z);if(uBox.w<.5){v.xz=rot(uCam.x)*v.xz;v.yz=rot(uCam.y)*v.yz;}v.z+=uCam.z;
 float w=max(.05,1.-v.z/${D.toFixed(2)});gl_Position=vec4(v.xy*uView.xy+vec2(uView.z,uCam.w)*w,-v.z*.3*w,w);vU=vec2(c.x*.5+.5,.5-c.y*.5);vP=c*uBox.xy;}`;
  const PLANEF = `in vec2 vU;in vec2 vP;uniform sampler2D uPic,uShade;uniform usampler2D uId;uniform vec4 uSh,uTone;uniform float uLit;uniform int uKind;out vec4 o;
void main(){
 if(uKind==0){o=texture(uPic,vU);if(o.a<.004)discard;o.rgb*=o.a;return;}
 if(uKind==1){vec4 c=texture(uPic,vU);float sh=texture(uShade,vP*uSh.xy*.5+.5).r;vec3 k=mix(c.rgb*.28,mix(uTone.rgb,c.rgb,.3),uLit)*(1.-mix(.5,.2,uLit)*sh);o=vec4(mix(uTone.rgb,k,c.a),1.)*uTone.a;return;}
 if(uKind==3){if(textureLod(uId,vU,0.).r!=0xfffffffeu)discard;o=vec4(texture(uPic,vU).rgb,1.)*uTone.a;return;} // 纸：画里和页面一样的底，出发时隐去
 if(uKind==4){vec2 d=smoothstep(vec2(1.),vec2(.8),abs(vU*2.-1.));o=vec4(uTone.rgb,1.)*(uTone.a*texture(uShade,vP*uSh.xy*.5+.5).r*d.x*d.y);return;} // 落在纸上的影子
 float r=length(vU*2.-1.);if(r>1.)discard;float z=sqrt(1.-r*r);vec2 n=vU*2.-1.;o=vec4(uTone.rgb*mix(mix(.25,.7,uLit),1.05,max(0.,dot(vec3(n.x,-n.y,z),vec3(-.36,.55,.75)))),1.)*uTone.a;
}`;
  // 近处和远处虚掉的光斑
  const MOTE = `layout(location=0) in vec4 aP;layout(location=1) in vec4 aC;uniform float uAir;uniform vec4 uCam,uView;${WAY}
out vec2 vP;out vec4 vC;
void main(){vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;float near=aP.w;float th=aP.x*6.2832+uTime*(.16+.2*aP.y)*(near>.5?1.5:.7);
 vec3 v=orbit(th,uRing.y*(near>.5?1.05+.5*aP.y:.75+.7*aP.y),(aP.z-.5)*(near>.5?.5:.25));v.z+=near>.5?.55:0.;
 v.xz=rot(uCam.x)*v.xz;v.yz=rot(uCam.y)*v.yz;v.z+=uCam.z;float w=max(.12,1.-v.z/${D.toFixed(2)});float r=near>.5?.012+.03*aP.z*max(0.,v.z):.0016+.0028*aP.z;
 vP=c;vC=vec4(aC.rgb,uAir*(near>.5?.055*smoothstep(-.1,.5,v.z):.55*(.4+.6*sin(uTime*(1.+aP.y*3.)+aP.x*40.))));
 gl_Position=vec4((v.xy+c*r)*uView.xy+vec2(uView.z,uCam.w)*w,-v.z*.3*w,w);if(vC.a<=.003)gl_Position=vec4(2.,2.,2.,1.);}`;
  const MOTEF = `in vec2 vP;in vec4 vC;out vec4 o;void main(){float r=dot(vP,vP);if(r>1.)discard;o=vec4(vC.rgb*vC.a*smoothstep(1.,.25,r),0.);}`;
  // 页面底色。uVig：四周压暗多少；纯底的画是 0，页面和画的底连成一片。uAmb：竖屏放横画时，上下用画自己的颜色晕开
  const BACK = `in vec2 v;out vec4 o;uniform vec3 uBack,uGlow;uniform vec2 uAsp,uAmb;uniform vec4 uCover;uniform float uAir,uVig,uMix;uniform sampler2D uSoftA,uSoftB;
void main(){vec2 d=(v-vec2(.5,.47))*uAsp;float r=dot(d,d);vec3 c=uBack*(1.+uVig*(.12-.75*min(r,.9)));c+=uGlow*exp(-r*7.)*.13*uAir;
 float shy=1.1-.8*abs(v.y-.47);if(uAmb.x+uAmb.y>0.)c=mix(mix(c,texture(uSoftA,(v-.5)*uCover.xy+.5).rgb*.52*shy,uAmb.x),mix(c,texture(uSoftB,(v-.5)*uCover.zw+.5).rgb*.52*shy,uAmb.y),uMix);
 float n=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5;o=vec4(c+n*min(1.,uVig+uAir)/255.,0.);}`;
  const LAST = `in vec2 v;out vec4 o;uniform sampler2D uPic,uBloom;uniform float uAir;
void main(){vec2 u=vec2(v.x,1.-v.y);vec3 c=texture(uPic,u).rgb,b=texture(uBloom,u).rgb;o=vec4(c+b*uAir,1.);}`;
  // 只有反光的那几片会泛光；白纸不会
  const GLINT = `in vec2 vU;in vec3 vW;flat in vec4 vL;flat in uint vI;flat in int vF;uniform sampler2D uCA,uCB;uniform usampler2D uIA,uIB;out vec4 o;
void main(){if(vL.y<.12||(vF==0?textureLod(uIA,vU,0.).r:textureLod(uIB,vU,0.).r)!=vI)discard;vec3 c=vF==0?texture(uCA,vU).rgb:texture(uCB,vU).rgb;o=vec4((vec3(1.,.96,.88)*.5+c*.7)*vL.y*(1.-vL.w),1.);}`;

  const sim = kit.prog(SIM, null, ['vO', 'vV']);
  const draw = kit.prog(DRAW, FRAG);
  const slab = kit.prog('#define SLAB\n' + DRAW, '#define SLAB\n' + FRAG);
  const cast = kit.prog(CAST, CASTF);
  const plane = kit.prog(PLANE, PLANEF);
  const mote = kit.prog(MOTE, MOTEF);
  const back = kit.prog(null, BACK);
  const glint = kit.prog(DRAW, GLINT);
  const last = kit.prog(null, LAST);

  /* ── 数据 ── */
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const data = (i) => document.getElementById(i ? `codimg-art-${i}` : 'codimg-art').textContent.trim();
  const fine = kit.low ? 1.6e6 : 3.4e6;
  const loaded = new Map();
  /** 第 i 张画：贴图、编号图、碎片。用到才算 */
  const load = (i) => {
    if (!loaded.has(i))
      loaded.set(
        i,
        (async () => {
          const pic = kit.pics[i];
          const [sheet, s] = await Promise.all([
            i ? kit.sheet(i, kit.fit(pic).k) : kit.first(),
            codimgShards.crack(data(i), Math.min(3, Math.sqrt(fine / (pic.w * pic.h))), want, spec.seed, 0, { paper: rgb(pic.bg).map((c) => c * 255) }),
          ]);
          const ids = kit.tex(s.W, s.H, { format: 'r32ui', filter: 'nearest', data: s.id });
          delete s.id;
          kit.shut(i);
          const h = Math.max(pic.w, pic.h);
          const f = new Float32Array(s.n * 6);
          const focus = spec.focus[i] || s.focus;
          for (let n = 0; n < s.n; n++) {
            const [r, g, b] = s.color.subarray(n * 3, n * 3 + 3);
            const [x, y] = [s.box[n * 4], s.box[n * 4 + 1]];
            const far = Math.hypot(x - focus[0], y - focus[1]) / h;
            f.set([((x - pic.w / 2) / h) * 0.9, ((y - pic.h / 2) / h) * 0.9, (r * 0.3 + g * 0.6 + b * 0.1) * 1.15, (r - b) * 0.85, (g - (r + b) / 2) * 0.85, far * 0.5], n * 6);
          }
          const mean = [0, 1, 2].map((c) => s.area.reduce((t, a, n) => t + a * s.color[n * 3 + c], 0) / s.area.reduce((t, a) => t + a, 0));
          return { ...s, pic, sheet, ids, focus, f, mean, bg: rgb(pic.bg), bare: s.plain || !!pic.open, sum: s.area.reduce((t, a) => t + a, 0) };
        })(),
      );
    return loaded.get(i);
  };
  /** 颜色在这张画里排第几（0..1）：决定飞在环的哪一圈，同色的碎片走成一股 */
  const bands = (s) => {
    const key = Float32Array.from({ length: s.n }, (_, n) => {
      const [r, g, b] = s.color.subarray(n * 3, n * 3 + 3);
      return -(0.3 * r + 0.6 * g + 0.1 * b) + 0.45 * (r - b);
    });
    const order = Uint32Array.from(key.keys()).sort((a, b) => key[a] - key[b]);
    const out = new Float32Array(s.n);
    order.forEach((n, i) => (out[n] = i / s.n));
    return out;
  };
  /** 星球：最鲜的颜色留在环上，其余铺满球面：浅的在上、深的在下，同一圈里按色相排，每片占的面积和它自己一样大。
      返回每片 [经度, 纬度, 0]，环上的是 [角度, 离内圈多远 0..1, 2] */
  const globe = (s) => {
    const r = kit.rng(spec.seed + 3);
    const list = Array.from({ length: s.n }, (_, n) => {
      const [R, G, B] = s.color.subarray(n * 3, n * 3 + 3);
      const top = Math.max(R, G, B);
      return { n, l: 0.3 * R + 0.6 * G + 0.1 * B, h: Math.atan2(1.732 * (G - B), 2 * R - G - B), a: s.area[n], c: (top - Math.min(R, G, B)) * (0.4 + 0.6 * top) };
    });
    const out = new Float32Array(s.n * 3);
    const total = list.reduce((t, v) => t + v.a, 0);
    list.sort((a, b) => b.c - a.c);
    let cut = 0;
    for (let sum = 0; cut < list.length && sum < total * 0.15; cut++) sum += list[cut].a;
    const belt = list.splice(0, cut).sort((a, b) => a.l + a.h * 0.2 - b.l - b.h * 0.2);
    belt.forEach((v, i) => out.set([r() * Math.PI * 2, clamp((i / belt.length) ** 0.9 + (r() - 0.5) * 0.12), 2], v.n * 3));
    list.sort((a, b) => b.l - a.l);
    const left = list.reduce((t, v) => t + v.a, 0);
    const rows = 30;
    for (let row = 0, i = 0, sum = 0; row < rows; row++) {
      const end = (left * (1 - Math.cos((Math.PI * (row + 1)) / rows))) / 2;
      const ring = [];
      while (i < list.length && (sum < end || row === rows - 1)) {
        sum += list[i].a;
        ring.push(list[i++]);
      }
      ring.sort((a, b) => a.h - b.h);
      const all = ring.reduce((t, v) => t + v.a, 0) || 1;
      let at = 0;
      for (const v of ring) {
        out.set([((at + v.a / 2) / all) * Math.PI * 2 + row * 0.07, Math.PI / 2 - (Math.PI * clamp(row + 0.5 + (r() - 0.5) * 1.5, 0.15, rows - 0.15)) / rows, 0], v.n * 3);
        at += v.a;
      }
    }
    return out;
  };
  const trips = new Map();
  /** 从第 i 张到第 j 张：配对，装进显存。同一对来回用同一份配对 */
  const trip = (i, j) => {
    const key = `${i}>${j}`;
    if (!trips.has(key))
      trips.set(
        key,
        (async () => {
          const [A, B] = await Promise.all([load(i), load(j)]);
          let pair;
          if (count === 1) pair = Uint32Array.from({ length: A.n * 2 }, (_, n) => n >> 1);
          else {
            const other = trips.get(`${j}>${i}`);
            if (other && j < i) pair = (await other).pair.slice().map((_, n, p) => p[n ^ 1]);
            else pair = await codimgShards.match({ n: A.n, f: A.f }, { n: B.n, f: B.f }, 6);
          }
          const n = pair.length / 2;
          const [a, b, s, k, ids] = [new Float32Array(n * 4), new Float32Array(n * 4), new Float32Array(n * 4), new Float32Array(n * 4), new Uint32Array(n * 2)];
          const r = kit.rng(spec.seed * 31 + i * 7 + j);
          const [ca, cb] = [bands(A), bands(B)];
          const lon = solo ? globe(A) : null;
          for (let m = 0; m < n; m++) {
            const [u, v] = [pair[m * 2], pair[m * 2 + 1]];
            a.set(A.box.subarray(u * 4, u * 4 + 4), m * 4);
            b.set(B.box.subarray(v * 4, v * 4 + 4), m * 4);
            s.set([r(), r(), r(), r()], m * 4);
            const size = Math.sqrt(A.area[u] / ((A.pic.w * A.pic.h) / A.n));
            k.set(lon ? [ca[u], ...lon.subarray(u * 3, u * 3 + 3)] : [(ca[u] + cb[v]) / 2, 0, 0, clamp(1.4 - size)], m * 4);
            ids.set([u, v], m * 2);
          }
          const [ba, bb, bs, bk, bi] = [a, b, s, k, ids].map((d) => kit.buffer(d));
          const zero = new Float32Array(n * 6);
          const state = [kit.buffer(zero, gl.DYNAMIC_COPY), kit.buffer(zero, gl.DYNAMIC_COPY)];
          const vao = (q, div) =>
            kit.vao([
              [0, ba, 4, { div }],
              [1, bb, 4, { div }],
              [2, bs, 4, { div }],
              [3, bk, 4, { div }],
              [5, q, 3, { stride: 24, div }],
              ...(div ? [[4, bi, 2, { int: gl.UNSIGNED_INT, div }]] : [[6, q, 3, { stride: 24, off: 12 }]]),
            ]);
          return { i, j, A, B, n, pair, ids, state, sims: state.map((q) => vao(q, 0)), draws: state.map((q) => vao(q, 1)), cur: 0, buffers: [ba, bb, bs, bk, bi, ...state] };
        })(),
      );
    return trips.get(key);
  };
  const feedback = gl.createTransformFeedback();

  let now = await trip(0, solo ? 0 : 1 % count);
  const opening = now; // 头一程一直留着：rest() 随时要回去
  let next = null; // 下一程，提前备好
  const motes = (() => {
    const n = 230;
    const r = kit.rng(5);
    const p = new Float32Array(n * 4);
    const c = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      p.set([r(), r(), r(), i < 34 ? 1 : 0], i * 4);
      const u = Math.floor(r() * now.A.n) * 3;
      const v = now.A.color.subarray(u, u + 3);
      const m = Math.max(0.25, ...v);
      c.set([...v].map((x) => (x / m) * 0.6 + 0.4), i * 4);
    }
    return { n, vao: kit.vao([[0, kit.buffer(p), 4, { div: 1 }], [1, kit.buffer(c), 4, { div: 1 }]]) };
  })();

  /* ── 状态 ── */
  let T = 0; // 这一程走到哪了
  let dir = 0; // 1 往前，-1 半路折回，0 停着
  let way = 0; // 用第几种飞法
  let stir = 0; // 离位的碎片还剩几秒全部归位；0 是都在原位
  let recall = false; // 刚飞完一程，正在收回还在外面的：这一阵再划也不延长
  let hold = 0;
  let hit = 0;
  let wait = false; // 等下一程备好
  let from = [0, 0];
  let [mx, my, vx, vy] = [0, 0, 0, 0];
  let spin = 0;
  let spinV = 0.35;
  let lean = 0;
  let moved = 0; // 按下以后挪了多远
  let poked = false; // 有人点过，下一次就多等一会儿再自己变
  let told = false;
  let landed = 0;
  let scene = null;
  let half = null;
  let shade = null;
  const ways = { ring: 0, burst: 1, tornado: 2, flip: 3 };
  const seconds = kit.calm ? 1.6 : spec.seconds;
  // 时间线（秒）：头一张停多久、两程之间停多久、最后停多久。平时开头长一些，演示要先划几下；只放一遍的，平时、演示、出片都照它走
  // loop：每张停一样久，从头一张停到一半开始、到一半结束，首尾是同一格
  const [HEAD, GAP, TAIL] = spec.once ? [1, 1.4, 2.5] : spec.loop ? [spec.loop / 2, spec.loop, spec.loop / 2] : [3, 1.4, 1.8];
  const flight = () => (kit.calm ? 'flip' : spec.flight[way % spec.flight.length]);
  const planet = () => solo && T > 0;
  /** 到头了没有：最后一张拼好了；揉成星球的，又变回了画 */
  const ended = () => (solo ? T <= 0 && way > 0 : T >= 1 && now.j === count - 1);

  /** 世界坐标：以画面中心为原点，窗口高度为 1 */
  const world = (px, py) => {
    const v = kit.view;
    return [(px - v.x - v.w / 2) / kit.H, (v.y + v.h / 2 - py) / kit.H];
  };
  const box = (s) => {
    const v = kit.fit(s.pic);
    return [s.pic.w, s.pic.h, v.k / kit.H, 0];
  };
  const toWorld = (s, [x, y]) => {
    const [w, h, u] = box(s);
    return [(x - w / 2) * u, (h / 2 - y) * u];
  };
  /** 碎片占的那一块，四条边：左、下、右、上。纯底的画只算主体 */
  const edges = (s) => {
    const [x0, y0] = toWorld(s, [s.frame[0], s.frame[3]]);
    return [x0, y0, ...toWorld(s, [s.frame[2], s.frame[1]])];
  };
  /** 从一点到四个角，最远多远 */
  const reach = (s, [x, y]) => {
    const [x0, y0, x1, y1] = edges(s);
    return Math.hypot(Math.max(x - x0, x1 - x), Math.max(y - y0, y1 - y));
  };
  const common = () => {
    const wide = kit.W > kit.H;
    const long = Math.max(kit.W / kit.H, 1) / 2; // 窗口长边的一半
    const [A, B] = [box(now.A), box(now.B)];
    const [ea, eb] = [edges(now.A), edges(now.B)];
    const need = Math.max(-ea[0], ea[2], -eb[0], eb[2]); // 画的半宽：环要套得住它
    const outer = wide ? Math.min(long * 0.94, Math.max(need * 1.9, 0.62)) : Math.min(0.47, (0.74 * kit.W) / kit.H);
    const to = toWorld(now.B, now.B.focus);
    // 星球的大小：装得下所有碎片，太小的撑大一点，碎片跟着放大
    const fair = Math.sqrt(now.A.sum / (4 * Math.PI)) * A[2] * 1.62;
    const globe = Math.min(Math.max(fair, 0.2), (kit.W / kit.H) * (wide ? 0.23 : 0.34));
    return {
      uT: T,
      uTime: kit.time,
      uTurn: 6.9,
      uSpread: flight() === 'flip' ? 0.62 : 0.4,
      uA: A,
      uB: B,
      uRing: [outer * 0.56, outer, wide ? 0.36 : 0.5, wide ? -0.2 : -1.12],
      uSpin: [spin, 0.28 + lean, 0, 0],
      uBall: globe,
      uGrow: Math.max(1, globe / fair) * 1.75 - 1,
      uHalf: [A, B].flatMap((b) => [(b[0] * b[2]) / 2, (b[1] * b[2]) / 2]),
      uRoom: [(kit.W / kit.H) * 0.48, 0.47],
      uFrom: from,
      uTo: to,
      uReach: [reach(now.A, from), reach(now.B, to)],
      uWay: ways[flight()],
      uForm: solo ? 1 : 0,
    };
  };
  const label = () => {
    if (solo) return kit.main(kit.t(dir > 0 || (!dir && T >= 1) ? 'back' : 'ball'), tap);
    if (self) return kit.main(kit.t(dir > 0 ? 'mend' : 'smash'), tap);
    // 半路上再点是折回去，停下来再点是去下一张
    const far = kit.pics[dir > 0 ? now.i : dir < 0 ? now.j : ((T >= 1 ? now.j : now.i) + 1) % count];
    kit.main(far.name ? kit.t('to', far.name) : kit.t('next'), tap);
  };
  /** 离开一程就把它的偏离清零，不然下次再飞这一程，上次没归位的碎片会缺在那里 */
  const wipe = (a) => {
    const zero = new Float32Array(a.n * 6);
    for (const b of a.state) {
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, zero);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  };
  /** 被惊动的那些碎片，换程时要接着飞：按编号把偏离抄过去 */
  const carry = (a, b) => {
    const st = new Float32Array(a.n * 6);
    gl.bindBuffer(gl.ARRAY_BUFFER, a.state[a.cur]);
    gl.getBufferSubData(gl.ARRAY_BUFFER, 0, st);
    const at = new Int32Array(a.B.n).fill(-1);
    for (let m = 0; m < a.n; m++) at[a.ids[m * 2 + 1]] = m;
    const out = new Float32Array(b.n * 6);
    for (let m = 0; m < b.n; m++) {
      const o = at[b.ids[m * 2]];
      if (o >= 0) out.set(st.subarray(o * 6, o * 6 + 6), m * 6);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, b.state[b.cur]);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, out);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  };
  /** 备好下一程；用过的旧数据扔掉，画多的时候不占显存 */
  let coming = null;
  const ahead = (i) => (coming = prepare(i));
  const prepare = async (i) => {
    const t = await trip(i, (i + 1) % count);
    next = t;
    if (count < 4) return;
    const keep = new Set([now.i, now.j, t.i, t.j, 0, 1]);
    for (const [key, p] of trips) {
      const o = await p;
      if (o !== now && o !== t && o !== opening) {
        trips.delete(key);
        for (const b of o.buffers) gl.deleteBuffer(b);
      }
    }
    for (const [k, p] of loaded)
      if (!keep.has(k)) {
        const o = await p;
        loaded.delete(k);
        o.sheet.drop();
        o.ids.drop();
      }
  };
  const tap = () => ((poked = true), launch());
  /** 出发。at：从哪一点开始碎，不给就从离脸最远的一角 */
  function launch(at) {
    if (dir) {
      // 半路上又点：原路折回
      dir = -dir;
      return label();
    }
    if (solo) {
      dir = T >= 1 ? -1 : 1;
    } else {
      if (T >= 1) {
        if (!next || next.i !== now.j) {
          wait = true;
          return;
        }
        if (stir > 0) {
          carry(now, next);
          wipe(now);
        }
        now = next;
        next = null;
        T = 0;
      }
      dir = 1;
    }
    if (dir > 0) {
      const f = toWorld(now.A, now.A.focus);
      const [x0, y0, x1, y1] = edges(now.A);
      const mid = [(x0 + x1) / 2, (y0 + y1) / 2];
      // 炸开从正中间炸；别的从离脸最远的一角开始
      from = Array.isArray(at) ? at : flight() === 'burst' ? mid : [f[0] > mid[0] + (x1 - x0) * 0.1 ? x0 : x1, f[1] > mid[1] + (y1 - y0) * 0.1 ? y0 : y1];
    }
    wait = false;
    kit.idle = 0;
    if (flight() === 'burst' && dir > 0) {
      kit.sound.play('whoosh', { gain: 0.5, dur: 1.1, from: 1900, to: 180 });
      for (let i = 0; i < 16; i++) kit.sound.play('glass', { f: 1300 + kit.sound.dice() * 3400, gain: 0.05 * (1 - i / 20), pan: kit.sound.dice() * 1.6 - 0.8, dur: 0.3 + kit.sound.dice() * 0.5, wait: i * 0.028 + kit.sound.dice() * 0.03 });
    } else kit.sound.play('whoosh', { gain: 0.45, dur: 2.2, from: 240, to: 1500 });
    label();
  }
  const arrive = () => {
    dir = 0;
    kit.idle = 0; // 从停稳算起，歇够了再变
    if (!solo || T <= 0) kit.sound.whole(T >= 1 ? now.j : now.i); // 揉成星球的不算拼好
    if (!(kit.at.down && hold)) {
      stir = Math.min(stir, SNAP);
      recall = stir > 0;
    }
    if (!solo) {
      if (T >= 1) {
        way++;
        ahead(now.j);
      }
    } else if (T <= 0) way++;
    if (solo && T >= 1 && !told) {
      told = true;
      kit.hint(kit.t('spin'), 7);
    }
    label();
  };

  const size = async (settled) => {
    const cap = Math.min(1, Math.sqrt((kit.low ? 1.6e6 : 5.2e6) / (kit.W * kit.H))) * kit.q;
    const [w, h] = [kit.W * cap, kit.H * cap];
    const deep = { depth: true, samples: kit.low ? 2 : 4 };
    scene = scene ? scene.size(w, h) : kit.target(w, h, deep);
    half = half ? half.size(w / 2, h / 2) : kit.target(w / 2, h / 2);
    shade ||= kit.target(384, 384);
    if (!settled) return;
    for (const [i, p] of loaded) {
      const s = await p;
      const k = kit.fit(s.pic).k;
      if (Math.abs(k * s.pic.w - s.sheet.w) < 1) continue;
      const old = s.sheet;
      s.sheet = await (i ? kit.sheet(i, k) : kit.first());
      old.drop();
      kit.shut(i);
    }
  };
  await size();

  const step = (dt) => {
    if (dir) {
      const was = T;
      T = clamp(T + (dir * dt) / seconds);
      // 落下来的那阵叮叮当当
      if (T > 0.55 && dir > 0 && !kit.calm) {
        landed += dt * 34 * Math.sin(Math.PI * clamp((T - 0.55) / 0.45));
        while (landed > 1) {
          landed--;
          const chance = kit.sound.dice;
          const r = chance();
          kit.sound.play('glass', { f: 1500 * 2 ** ([0, 2, 4, 7, 9, 12, 14][Math.floor(r * 7)] / 12) * (chance() < 0.4 ? 2 : 1), gain: 0.02 + 0.055 * chance(), pan: chance() * 1.6 - 0.8, dur: 0.35 + chance() * 0.5 });
        }
      }
      if ((T >= 1 || T <= 0) && was !== T) arrive();
    } else if (wait && next?.i === now.j) launch();
    else if (!(spec.once && ended()) && kit.due(poked ? spec.auto * 1.6 : spec.loop || (solo && T >= 1 ? spec.auto : spec.auto * 0.45), way || T ? GAP : HEAD)) launch((poked = false));
    const at = kit.at;
    const grab = planet() && !dir; // 星球上拖动是转它
    hold += ((at.down && !grab && at.held > 0.16 && (moved < 24 * kit.dpr || hold > 0.1) ? 1 : 0) - hold) * (1 - Math.exp(-dt * 7));
    if (hold < 0.002) hold = 0;
    if (hold && !recall) stir = LOOSE;
    const left = stir;
    stir = Math.max(0, stir - dt);
    if (!stir) recall = false;
    if (solo) {
      spinV += ((at.down && grab ? 0 : 0.35) - spinV) * (1 - Math.exp(-dt * (at.down ? 14 : 0.8)));
      spin += spinV * dt;
      if (!at.down) lean *= Math.exp(-dt * 0.8);
    }
    const air = Math.sin(Math.PI * T) * (dir || (T > 0 && T < 1) ? 1 : 0);
    kit.sound.scene(solo ? 1 - T * 0.7 : 1 - air * 0.75, T >= 0.5 ? now.j : now.i);
    kit.sound.bed('rustle', clamp(air * 0.09 + hold * 0.08 + Math.min(1, hit * Math.hypot(vx, vy)) * 0.13, 0, 0.24));
    if (left > 0) {
      const pull = (t) => ((t = Math.min(1, t / SNAP)), t * t * (3 - 2 * t));
      sim.set({ ...common(), uDt: dt, uHold: hold, uHit: hit, uM: [mx, my], uMV: [vx, vy], uLoose: clamp((left - SNAP) / 1.6), uKeep: pull(stir) / pull(left) });
      gl.bindVertexArray(now.sims[now.cur]);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, now.state[1 - now.cur]);
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, now.n);
      gl.endTransformFeedback();
      gl.disable(gl.RASTERIZER_DISCARD);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
      gl.bindVertexArray(null);
      now.cur = 1 - now.cur;
    }
    const q = Math.exp(-dt * 9);
    vx *= q;
    vy *= q;
    hit *= Math.exp(-dt * 5);
    if (hit < 0.002) hit = 0;
    if (spec.once && ended() && calmNow()) kit.tell('done');
  };

  let light = null; // 页面现在是不是亮的
  /** 垫在碎片底下的那层模糊的影子 */
  const ghost = (s) => {
    if (s.dimOf !== s.sheet) {
      s.dimOf = s.sheet;
      const k = 320 / Math.max(s.pic.w, s.pic.h);
      s.dim = kit.soften(s.sheet, s.pic.w * k, s.pic.h * k, 4, `ghost-${kit.pics.indexOf(s.pic)}`);
    }
    return s.dim;
  };
  /** 竖屏放横画，画只占一条：上下用它自己的颜色晕开。柔化好的留着，换了大小再算 */
  const haze = (s) => {
    if (s.bare || kit.H < kit.W || kit.fit(s.pic).h > kit.H * 0.5) return false;
    if (s.softOf !== s.sheet) {
      s.softOf = s.sheet;
      const k = 200 / Math.max(s.sheet.w, s.sheet.h);
      s.soft = kit.soften(s.sheet, s.sheet.w * k, s.sheet.h * k, 4, `haze-${kit.pics.indexOf(s.pic)}`);
    }
    return true;
  };
  const calmNow = () => !dir && stir <= 0 && (!solo || T <= 0);
  const mixed = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const paint = () => {
    const W = kit.W / kit.H;
    const air = solo ? kit.ease(T * 2.2) : Math.sin(Math.PI * T) ** 1.2;
    const { A, B } = now;
    const on = T >= 0.5 && !solo ? B : A;
    const t = kit.ease(T);
    const lum = ([r, g, b]) => r * 0.3 + g * 0.6 + b * 0.1;
    const dark = lum(A.bg) > 0.5 ? 1 : 0.6;
    // 页面颜色等碎片大半离开了才变，也赶在落定之前变完：不然纯底的画边上会露出一圈原来的底色
    const turn = solo ? t : kit.ease((T - 0.22) / 0.56);
    const bg = mixed(A.bg, solo ? A.bg.map((c) => c * dark) : B.bg, turn);
    const lit = kit.ease((lum(bg) - 0.4) / 0.4); // 页面是亮的：受光、影子都换一套
    const dusk = 1 - kit.ease((lum(bg) - 0.3) / 0.3); // 暗角、泛光、光斑只给深底；浅底上它们像脏东西，也让页面和外面的白接不上
    if (lum(bg) > 0.59 !== light) kit.tone((light = !light));
    const paper = solo ? +A.bare : A.bare * (1 - turn) + B.bare * turn; // 画的底就是页面
    // 两张画各自摆在整像素上，中心会差半个像素：跟着走，出发和落定时才和静止的画对得严丝合缝
    const mid = mixed(...[A, B].map((s) => ((f) => [((f.x + f.w / 2) / kit.W) * 2 - 1, 1 - ((f.y + f.h / 2) / kit.H) * 2])(kit.fit(s.pic))), t);
    const cam = [0, 0, 0, mid[1]];
    const turned = solo ? Math.sin(Math.PI * T) : air * kit.ease((0.66 - Math.abs(2 * T - 1)) / 0.36); // 落定以前先把画摆正：画铺满窗口时，斜着的那一两秒边上会露出底色
    if (!kit.calm) {
      cam[0] = Math.sin(kit.time * 0.31 + 0.6) * 0.2 * turned;
      cam[1] = Math.sin(kit.time * 0.23) * 0.07 * turned;
      cam[2] = -0.1 * turned;
    }
    const base = { uCam: cam, uView: [2 / W, 2, mid[0], 1 / kit.H] };
    const amb = [A, B].map((s) => (haze(s) ? (1 - 0.5 * air) * dusk : 0));
    const sky = {
      uBack: bg,
      uGlow: mixed(A.bg, B.bg, T).map((c) => Math.min(1, c * 7)),
      uAsp: [W, 1],
      uAir: air * dusk,
      uVig: (1 - paper + 0.12 * air) * dusk,
      uAmb: amb,
      uMix: solo ? 0 : turn,
      uCover: [A, B].flatMap(({ pic: p }) => [Math.min(1, (W * p.h) / p.w), Math.min(1, p.w / p.h / W)]),
      uSoftA: A.soft || A.sheet,
      uSoftB: B.soft || B.sheet,
    };
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    if (calmNow()) {
      // 停着：直接放整张画，一个像素都不差
      kit.screen();
      back.full(sky);
      const s = kit.fit(on.pic);
      gl.viewport(s.x, kit.H - s.y - s.h, s.w, s.h);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      plane.set({ uCam: [0, 0, 0, 0], uView: [1, 1, 0, 1], uBox: [1, 1, 0, 1], uPic: on.sheet, uShade: shade, uSh: [1, 1, 0, 0], uTone: [0, 0, 0, 1], uKind: 0, uId: on.ids });
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disable(gl.BLEND);
      return;
    }
    const all = common();
    const reachBox = [1 / Math.max(0.3, all.uHalf[0] + 0.1, all.uHalf[2] + 0.1, paper && W / 2), 1 / 0.62, 0, 0];
    // 影子
    shade.bind();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
    cast.set({ ...all, ...base, uSh: reachBox, uLit: lit, uIA: now.A.ids, uIB: now.B.ids });
    gl.bindVertexArray(now.draws[now.cur]);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, now.n);
    gl.bindVertexArray(null);
    const soft = kit.soften(shade, 384, 384, 3, 'shade');
    const under = on.bare ? null : ghost(on);
    // 场景
    scene.bind();
    gl.disable(gl.BLEND);
    back.full(sky);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.clearDepth(1);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    const whole = { ...base, uPic: on.sheet, uId: on.ids, uShade: soft, uSh: reachBox, uLit: lit };
    const quad = (u) => {
      plane.set({ ...whole, ...u });
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (under) {
      // 碎片被惊开的地方，底下是画自己模糊的影子。画拆空了、碎片都聚到手底下了，影子也隐去，看得见从后面绕过去的那一段
      const there = (1 - kit.ease((solo ? T : Math.min(T, 1 - T)) * 4.4)) * (1 - hold);
      gl.depthMask(there > 0.98);
      if (there > 0) quad({ uBox: [...all.uHalf.slice(on === B && !solo ? 2 : 0).slice(0, 2), -0.004, 0], uTone: [...bg, there], uKind: 1, uPic: under });
    }
    gl.depthMask(false);
    if (on.plain) {
      const there = (1 - kit.ease((solo ? T : Math.min(T, 1 - T)) * 9)) * (1 - hold);
      if (there > 0) quad({ uBox: [...all.uHalf.slice(on === B && !solo ? 2 : 0).slice(0, 2), -0.004, 0], uTone: [0, 0, 0, there], uKind: 3 });
    }
    // 浅底上到窗口边正好淡完：嵌进网页时看不出接缝
    if (paper > 0) quad({ uBox: [...mixed([1 / reachBox[0], 1 / reachBox[1]], [W / 2, 0.5], lit), -0.004, 0], uTone: [...bg.map((c) => c * 0.3), (0.34 - 0.24 * lit) * paper], uKind: 4 });
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    if (solo && T > 0.72) {
      // 核慢慢显出来，不是一下子冒出来
      const r = all.uBall * 0.97;
      const there = kit.ease((T - 0.72) / 0.24);
      gl.enable(gl.BLEND);
      gl.depthMask(there > 0.9);
      quad({ uBox: [r, r, 0, 1], uTone: [...A.mean.map((x) => x * (0.42 + 0.3 * lit)), there], uKind: 2 });
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    if (scene.w * scene.h && !kit.low) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    // 片够大时看得出厚度，画成一块板；片小、数量多时只是一张薄片
    const thick = Math.min(...[A, B].map((s) => (s.unit / s.K) * box(s)[2])) * 0.34;
    const chunky = thick * kit.H > 1.6 * kit.dpr && now.n < 9000;
    (chunky ? slab : draw).set({ ...all, ...base, uCA: now.A.sheet, uCB: now.B.sheet, uIA: now.A.ids, uIB: now.B.ids, uShade: soft, uSh: reachBox, uBack: bg, uLit: lit, uBev: [A, B].map((s) => clamp(s.unit * 0.09, 1.3, 7)), uDeep: thick / 2 });
    gl.bindVertexArray(now.draws[now.cur]);
    if (chunky) gl.enable(gl.CULL_FACE); // 只画朝着镜头的几面：一个点正好穿过一次
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, chunky ? 14 : 4, now.n);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    // 光斑
    if (!kit.calm && dusk > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      mote.set({ ...all, ...base, uAir: (solo ? Math.sin(Math.PI * Math.min(1, T * 0.8)) * 0.8 : air) * dusk });
      gl.bindVertexArray(motes.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, motes.n);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    scene.done();
    half.bind();
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
    glint.set({ ...all, ...base, uLit: lit, uCA: now.A.sheet, uCB: now.B.sheet, uIA: now.A.ids, uIB: now.B.ids });
    gl.bindVertexArray(now.draws[now.cur]);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, now.n);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    const glow = kit.soften(half, half.w, half.h, 4, 'glow');
    kit.screen();
    last.full({ uPic: scene, uBloom: glow, uAir: 0.9 * dusk });
  };

  const rest = () => {
    T = 0;
    dir = 0;
    way = 0;
    stir = 0;
    recall = false;
    hold = 0;
    hit = 0;
    spin = 0;
    spinV = 0.35;
    lean = 0;
    wait = false;
    wipe(now);
    now = opening;
    label();
  };
  // 第三张起不等它：先能玩，用到时没备好再等
  if (!solo) {
    const p = ahead(1 % count);
    if (count < 3) await p;
    else p.catch(console.error);
  }
  if (kit.ui) kit.hint(kit.t(self ? 'tap' : 'hint'), 9);
  kit.sound.room(0.3);

  // 演示变几程：每张都露一面，张数少就再变回第一张；只放一遍的，到最后一张为止
  const legs = solo ? 2 : count === 1 ? (spec.once || spec.loop ? 1 : 2) : spec.loop ? count : spec.once || count > 4 ? count - 1 : count;
  let turnNo = -1;
  return {
    step,
    paint,
    rest,
    size,
    quiet: () => calmNow() && !kit.at.down,
    waiting: () => (wait ? coming : null),
    move(at) {
      const [x, y] = world(at.px, at.py);
      const k = kit.view.k / kit.H;
      moved += Math.hypot(x - mx, y - my) * kit.H;
      if (planet() && !dir) {
        if (at.down) {
          spinV = clamp(at.vx * k * 5, -9, 9);
          lean = clamp(lean - (y - my) * 3, -1.1, 1.1);
        }
      } else if (at.seen) {
        [vx, vy] = [at.vx * k, -at.vy * k];
        hit = 1;
        if (!recall) stir = Math.max(stir, SNAP + (LOOSE - SNAP) * clamp(Math.hypot(vx, vy) / 0.3)); // 划得越快，飞得越久
      }
      [mx, my] = [x, y];
    },
    press(at) {
      poked = true;
      [mx, my] = world(at.px, at.py);
      moved = 0;
      recall = false;
    },
    release(at) {
      // 轻点，或按住聚了一群再松手：变。只是划了一下：不变
      if (moved > 24 * kit.dpr && hold < 0.35) return;
      kit.hint();
      launch(solo && T > 0 ? undefined : world(at.px, at.py));
    },
    shown: () => kit.pics[T >= 0.5 ? now.j : now.i],
    state: () => ({ T, dir, from: now.i, to: now.j, shards: now.n, blocks: now.A.blocks, stir, flight: flight() }),
    demo: {
      seconds: HEAD + legs * (seconds + GAP) - GAP + TAIL,
      look: Array.from({ length: legs }, (_, n) => HEAD + n * (seconds + GAP) + seconds * 0.88).slice(solo ? 1 : 0),
      // 先划几下，再一程一程地变；只放一遍的自己会走
      run(t, dt) {
        if (spec.once) return;
        const { w, h } = kit.pics[0];
        if (!spec.loop && t >= 0.9 && t < 2) {
          const u = (t - 0.9) / 1.1;
          kit.fake(w * (0.08 + 0.84 * u), h * (0.62 - 0.2 * Math.sin(u * Math.PI * 1.5)));
        }
        const n = Math.floor((t - HEAD) / (seconds + GAP));
        if (t < dt) turnNo = -1;
        if (n > turnNo && n < legs) {
          turnNo = n;
          launch();
        }
        kit.idle = 0;
      },
    },
  };
});
