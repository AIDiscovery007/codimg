/* 贴纸的样子：窗边的光、印着画的面、几种膜、背胶、底纸、桌面。只管画成什么样，不管怎么动。
   坐标：世界单位是画布像素，桌面是 z = 0，朝上为正；眼睛在画面正上方 uE 高的地方。贴纸自己的坐标以外形中心为原点，单位是原图像素。
   颜色在着色器里按线性光算，出来时乘好透明度 */
const stickerFilm = (kit) => {
  const { gl } = kit;
  /* ── 公用的一段：随机、起伏、光从哪来、窗户映成什么样 ── */
  const LIGHT = `
uniform vec2 uMid;uniform float uS,uE;uniform vec4 uWin;
const float PI=3.14159265;
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec2 hash2(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}
vec3 hash3(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yxz+33.33);return fract((q.xxy+q.yzz)*q.zyx);}
vec3 wave(vec2 p){vec2 i=floor(p),f=p-i,u=f*f*f*(f*(f*6.-15.)+10.),d=30.*f*f*(f*(f-2.)+1.);
 float a=hash(i),b=hash(i+vec2(1,0)),c=hash(i+vec2(0,1)),e=hash(i+1.);
 return vec3(a+(b-a)*u.x+(c-a)*u.y+(a-b-c+e)*u.x*u.y,d*vec2(b-a+(a-b-c+e)*u.y,c-a+(a-b-c+e)*u.x));} // 起伏：高低、两个方向的坡
vec3 lin(vec3 c){return mix(c/12.92,pow(max(c+.055,vec3(0.))/1.055,vec3(2.4)),step(vec3(.04045),c));}
vec3 srgb(vec3 c){c=max(c,vec3(0.));return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(vec3(.0031308),c));}
float lum(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
const vec3 KEY=vec3(-.42,-.56,.714);
float slab(vec2 q,vec2 b,float r){q=abs(q)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
/* 窗：左上方两扇长窗，一宽一窄，上头是天，往下慢慢暗掉。soft 是映得多糊 */
float pane(vec2 q,float soft){q-=uWin.xy;q=mat2(uWin.z,-uWin.w,uWin.w,uWin.z)*q;
 float d=min(slab(q-vec2(-.036,0.),vec2(.072,.33),.012),slab(q-vec2(.083,0.),vec2(.024,.33),.012)),w=smoothstep(soft,-soft,d);
 return w*mix(1.,.16+1.05*smoothstep(.33,-.24,q.y),smoothstep(.5,.1,soft));}
/* 从 P 顺着反射看出去看见多亮：窗、对面墙上一片漫光、屋里四周。窗离得远，每张贴纸上都映得见，只差一点点位置 */
vec3 room(vec3 P,vec3 V,vec3 N,float soft){vec3 R=reflect(-V,N);float up=max(R.z,.04);vec2 q=R.xy/up*(1.7-P.z/uS)-(P.xy-uMid)/uS*.42;
 float w=pane(q,soft)*smoothstep(.02,.3,R.z);
 float glow=smoothstep(1.1,.0,length(q-uWin.xy)),wall=smoothstep(1.5,.2,length((q-vec2(1.35,1.2))*vec2(.8,1.)));
 return vec3(1.,.985,.955)*(w*8.5+glow*glow*.55)+vec3(.93,.965,1.)*wall*.7+vec3(.95,.97,1.)*mix(.10,.34,smoothstep(-.3,.9,R.z));}
float fresnel(float nv){float m=1.-clamp(nv,0.,1.);return .04+.96*m*m*m*m*m;}
/* 窗光落在桌上：一大块柔和的亮斑，往右下慢慢暗下去。1 是平常 */
float day(vec2 p){vec2 q=(p-uMid)/uS;float a=dot(q,normalize(vec2(.6,.8)));return 1.06-.17*smoothstep(-1.,1.15,a)-.05*dot(q,q);}
`;
  /* ── 印好的那一层：从画里抄颜色，软边上抄最近的实心处 ── */
  const ink = kit.prog(
    null,
    `in vec2 v;out vec4 o;uniform sampler2D uArt,uMask,uIn;uniform vec4 uCut;uniform vec2 uPx; // uCut：蒙版在这一块里的位置（uv 的偏移和放大）
void main(){vec2 u=vec2(v.x,1.-v.y),m=(u-uCut.xy)*uCut.zw;
 if(m.x<0.||m.y<0.||m.x>1.||m.y>1.){o=vec4(0.);return;}
 float a=textureLod(uMask,m,0.).r;vec2 d=(textureLod(uIn,m,0.).rg*255.-128.)*step(.004,a);
 vec4 near=texture(uArt,u),deep=texture(uArt,u+d*uPx);
 o=vec4(mix(deep.rgb,near.rgb,smoothstep(.86,.99,a)),smoothstep(.10,.90,a)*near.a);}`,
  );
  /* ── 顶点：贴纸是一排排直尺（母线）。弯只弯在一个方向上，纸才不会像橡皮一样被拉长 ── */
  const VS = `#version 300 es
layout(location=0) in vec4 aRow; // 纸上第几像素、弯过去以后在哪、多高、朝向
uniform vec2 uN,uT,uRes,uMid;uniform mat3 uM;uniform vec3 uAt;uniform float uE,uK;uniform vec3 uFall;
out vec2 vL;out vec3 vP;out float vTh;
void main(){float t=(gl_VertexID&1)==0?uT.x:uT.y;vec2 tau=vec2(-uN.y,uN.x);
 vL=uN*aRow.x+tau*t;vTh=aRow.w;
 vec3 q=uM*(vec3(uN*aRow.y+tau*t,aRow.z)*uK)+uAt;
 if(uFall.z>0.){q.xy+=uFall.xy*max(q.z,0.);vP=q;q.z=0.;}else vP=q;
 float w=uE-q.z;vec2 p=(uMid*w+(q.xy-uMid)*uE)/uRes*2.-w;gl_Position=vec4(p.x,-p.y,0.,w);}`;
  /* 离边多远。格子粗，用三次样条取，放大了边也是顺的 */
  const FIELD = `
uniform sampler2D uField;uniform vec4 uFieldAt;uniform float uEdge;
vec4 field(vec2 l){vec2 z=vec2(textureSize(uField,0)),u=(l*uFieldAt.zw+uFieldAt.xy)*z-.5,i=floor(u),f=u-i,f2=f*f,f3=f2*f;
 vec2 w0=(1.-f)*(1.-f)*(1.-f)/6.,w1=(4.-6.*f2+3.*f3)/6.,w3=f3/6.,w2=1.-w0-w1-w3,a=w0+w1,b=w2+w3,p=(i-.5+w1/a)/z,q=(i+1.5+w3/b)/z;
 return a.y*(a.x*textureLod(uField,vec2(p.x,p.y),0.)+b.x*textureLod(uField,vec2(q.x,p.y),0.))+b.y*(a.x*textureLod(uField,vec2(p.x,q.y),0.)+b.x*textureLod(uField,vec2(q.x,q.y),0.));}
float edge(vec2 l){vec4 f=field(l);return mix(f.y,f.x,uEdge);}
uniform highp sampler2D uSwell;
/* 鼓得多高、往两边各有多斜。单精度的不能平滑取样，十六格自己加：半精度的一放大，倒影里就是一圈圈的纹 */
vec3 dome(vec2 l){vec2 z=vec2(textureSize(uSwell,0)),u=(l*uFieldAt.zw+uFieldAt.xy)*z-.5,i=floor(u),f=u-i,f2=f*f,f3=f2*f,g=1.-f;
 mat4x2 w,d;w[0]=g*g*g/6.;w[1]=(4.-6.*f2+3.*f3)/6.;w[3]=f3/6.;w[2]=1.-w[0]-w[1]-w[3];d[0]=-g*g*.5;d[1]=1.5*f2-2.*f;d[3]=f2*.5;d[2]=-d[0]-d[1]-d[3];
 vec3 o=vec3(0.);for(int y=0;y<4;y++)for(int x=0;x<4;x++){float v=texelFetch(uSwell,clamp(ivec2(i)+ivec2(x-1,y-1),ivec2(0),ivec2(z)-1),0).r;o+=v*vec3(w[x].x*w[y].y,d[x].x*w[y].y,w[x].x*d[y].y);}
 return vec3(o.x,o.yz*z*uFieldAt.zw);}
`;
  /* ── 贴纸本身 ── */
  const face = kit.progSoon(
    VS,
    `precision highp float;precision highp int;
in vec2 vL;in vec3 vP;in float vTh;out vec4 o;
uniform sampler2D uInk;uniform vec4 uInkAt;uniform vec2 uN;uniform mat3 uM;uniform float uK,uBend,uGo,uSeed;uniform vec4 uWipe;uniform int uFilm,uNext;uniform float uFlake,uDome,uFade,uRidge;uniform sampler2D uBump;
${LIGHT}${FIELD}
/* 光栅：一道光程差 u（纳米）看上去是什么颜色。几级衍射叠在一起，才有真镭射膜那种粉、青、金，不是一圈均匀的彩虹 */
vec3 bump(vec3 x,vec3 y){return clamp(1.-x*x-y,0.,1.);}
vec3 spectrum(float w){float x=(w-400.)/300.;if(x<0.||x>1.)return vec3(0.);
 return bump(vec3(3.54585104,2.93225262,2.41593945)*(x-vec3(.69549072,.49228336,.27699880)),vec3(.02312639,.15225084,.52607955))+bump(vec3(3.90307140,3.21182957,3.96587128)*(x-vec3(.11748627,.86755042,.66077860)),vec3(.84897130,.88445281,.73949448));}
vec3 grating(float u){u=abs(u);vec3 c=vec3(0.);for(int m=1;m<=5;m++)c+=spectrum(u/float(m))*(m==1?1.:.8);return c;}
vec3 lookDir(vec3 P){return normalize(vec3(uMid+uWin.xy*2.6*uS,uS*1.7)-P);}
vec3 tint(float t){return .62+.38*cos(6.2832*(t+vec3(0.,.33,.67)));}
/* 一地碎片：px 落在哪一片上，那片朝哪、什么颜色。返回 朝向 xy、随机数、离片边多远 */
vec4 flake(vec2 p){vec2 i=floor(p),f=p-i;float m=9.,m2=9.;vec2 at=vec2(0.);
 for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(x,y),r=g+.15+.7*hash2(i+g)-f;float d=dot(r,r);if(d<m){m2=m;m=d;at=i+g;}else m2=min(m2,d);}
 vec3 h=hash3(at*1.37+4.1);return vec4(h.xy*2.-1.,h.z,sqrt(m2)-sqrt(m));}
vec3 cover(int id,vec2 l,vec3 paper,vec4 ink,vec3 f,vec3 P,vec3 V,vec3 nl){
 vec2 px=l*uK,sag=l/(uDome*10.);nl.xy+=sag*.045; // 纸不会死平，中间微微鼓着
 vec3 N0=normalize(uM*nl),base=mix(paper,pow(lin(ink.rgb),vec3(1.06)),ink.a);
 float dif=clamp(dot(N0,KEY)/KEY.z,0.,1.3),sun=mix(1.,(.36+.64*dif)*day(P.xy),uGo);
 vec3 w1=wave(px*.0065+uSeed),w2=wave(px*.045+uSeed*3.);vec2 dn=w1.yz*.006+w2.yz*.0011; // 贴得再平也有一点橘皮，映出来的窗边才会抖
 vec3 N=normalize(uM*(nl+vec3(dn+sag*.075,0.)));float fr=fresnel(dot(N,V));
 if(id==1){ // 哑面：颜色收一点，只剩一片软软的光
  vec3 b=mix(base,vec3(lum(base)),.10)*.95+.012;vec2 g=hash2(floor(px/1.1))-.5;
  vec3 r=room(P,V,normalize(uM*(nl+vec3(g*.09,0.))),.75);return b*sun+r*(.020+.5*(fr-.04))*uGo;}
 if(id==2){ // 镭射：底是银的，墨是透的。两组刻线，一粗一细
  vec3 T=normalize(uM*vec3(.82*cos(atan(uN.y,uN.x)*0.),.57,0.)),T2=normalize(uM*vec3(-.42,.91,0.)),L=lookDir(P);
  float bend=dot(nl.xy,vec2(.82,.57));
  float grain=wave(vec2(dot(px,vec2(.57,-.82))*.55,dot(px,vec2(.82,.57))*.012)).x-.5;
  float h=dot(L+V,T),k=dot(L+V,T2);
  vec3 c=grating(1750.+h*1900.+w1.x*420.+grain*90.)*.62+grating(1500.+k*1300.-w1.x*300.)*.42;
  vec3 r=room(P,V,N,.22);
  c=mix(c,vec3(lum(c)),.38*ink.a);
  vec3 foil=vec3(.33,.34,.365)+c*.56;
  vec3 tr=mix(vec3(1.),base/.86,ink.a);
  return foil*tr*sun*1.05+c*ink.a*.045+r*(.052*mix(vec3(1.),tr,.6)+fr-.04);}
 if(id==3){ // 闪粉：膜里埋着一层细粉，再撒几把大片的。一片朝一个方向，谁正好把窗子映进眼里谁就亮
  float cell=max(uFlake*uK,1.6);vec4 a=flake(px/cell);
  vec3 ra=room(P,V,normalize(uM*(nl+vec3(a.xy*.16,0.))),.10);
  vec3 col=base*sun*(.90+.16*a.z)+ra*mix(vec3(1.),tint(a.z*7.),.30)*smoothstep(.0,.3,a.w)*.032;
  vec3 R=reflect(-V,normalize(uM*nl));vec2 to=uWin.xy-R.xy/max(R.z,.2)*1.7;float big=uDome*20.;
  for(int k=0;k<2;k++){float g=big/(k==0?17.:31.);vec2 q=l/g+float(k)*17.3+uSeed,i=floor(q);
   for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 c=i+vec2(x,y);vec3 h=hash3(c+3.7),j=hash3(c+91.3);
    vec2 r=(q-c-.5-(h.xy-.5)*.9)*g*uK;float a1=j.x*6.283,R0=max(g*uK*(.05+.075*j.y*j.y),.8);r=mat2(cos(a1),-sin(a1),sin(a1),cos(a1))*r;
    vec2 w=abs(r);float hex=max(w.x*.866+w.y*.5,w.y)-R0,in_=clamp(.5-hex,0.,1.);
    vec2 miss=(vec2(h.z,j.z)-.5)*1.25-to;float lit=exp(-dot(miss,miss)*34.);vec3 t=tint(j.y*5.+h.x);
    col=mix(col,col*mix(vec3(1.),t,.5)+t*.05,in_*.55);
    float d=length(r)/R0;col+=mix(vec3(1.),t,.35)*lit*(in_*1.5+.34*exp(-d*d*.16)+.22*exp(-min(w.x,w.y)*1.5/R0*.9-max(w.x,w.y)*.16/R0*.9)*step(.55,j.x));}}
  return col+room(P,V,N,.03)*fr*.6;}
 if(id==4){ // 滴胶：表面张力鼓起来的一层透明胶。底下的画被它放大，光在对面的边上聚起来
  vec3 up=dome(l);float h=up.x*uDome*uK;vec2 sl=-up.yz*uDome;
  vec3 Nd=normalize(uM*(nl+vec3(sl,0.)));vec2 l2=l-sl*h*.34/uK;
  vec4 i2=texture(uInk,l2*uInkAt.zw+uInkAt.xy);vec3 b2=mix(paper,lin(i2.rgb),i2.a);
  float to=dot(normalize(KEY.xy),(uM*vec3(sl,0.)).xy);
  float in_=f.x*uK,rim=h/max(uDome*uK,1.); // 离边多远、这里多厚
  vec3 col=b2*sun*(1.-.62*to/(1.+abs(to)*.7))*mix(.80,1.,smoothstep(.1,.85,rim));
  col*=1.-.30*exp(-in_*in_/(uDome*uDome*uK*uK*.05)); // 最外一圈光从侧面漏掉了，暗一线
  float nd=dot(Nd,V);vec3 r=room(P+vec3(0.,0.,h),V,normalize(Nd+vec3(sag*.05,0.)),.010);
  return col+r*fresnel(nd)*1.5+vec3(1.,.98,.94)*pow(max(dot(reflect(-V,Nd),normalize(vec3(.62,.70,.42))),0.),40.)*.35;}
 return base*sun+room(P,V,normalize(N+uM*vec3(sag*.05,0.)),.020)*fr*.8*uGo;}
void main(){
 vec2 l=vL;vec4 fd=field(l);float d=mix(fd.y,fd.x,uEdge);float px=max(length(vec2(dFdx(d),dFdy(d))),1e-4),a=clamp(d/px+.5,0.,1.);
 if(a<=0.)discard;
 vec3 nl=vec3(uN*sin(vTh),cos(vTh));
 if(uRidge>0.){vec2 q=l*uFieldAt.zw+uFieldAt.xy,e=1./vec2(textureSize(uBump,0));vec2 g=vec2(texture(uBump,q+vec2(e.x,0.)).r-texture(uBump,q-vec2(e.x,0.)).r,texture(uBump,q+vec2(0.,e.y)).r-texture(uBump,q-vec2(0.,e.y)).r);nl=normalize(vec3(nl.xy-g*3.4*uRidge,nl.z));}
 vec3 V=normalize(vec3(uMid,uE)-vP),N0=normalize(uM*nl);float side=dot(N0,V);
 if(uBend>0.)a*=clamp(uBend*side*side*.5+.35,0.,1.); // 卷过去的那道棱没有别的边可以抗锯齿：离棱几个像素是算得出来的
 int id=dot(l,uWipe.xy)<uWipe.z?uNext:uFilm;
 vec4 ink=texture(uInk,l*uInkAt.zw+uInkAt.xy);vec3 paper=vec3(.86,.862,.855),col;
 if(side<0.){ // 背面：半亮的胶，透出一点正面的影子；弯的地方明暗要拉开，不然和底纸分不出来
  vec3 N=-N0;float dif=clamp(dot(N,KEY)/KEY.z,0.,1.4);vec3 b=vec3(.80,.795,.785);b*=mix(vec3(1.),.72+.28*lin(ink.rgb),ink.a*.85);
  vec3 w1=wave(l*uK*.011+7.),w2=wave(l*uK*.05+3.);N=normalize(N+vec3(w1.yz*.02+w2.yz*.004,0.));
  float up=N.z;col=b*(.27+.58*pow(dif,1.35)+.05*up)*day(vP.xy)+room(vP,V,N,.12)*fresnel(dot(N,V))*.75;
 }else col=cover(id,l,paper,ink,fd.xyz,vP,V,nl);
 // 裁出来的断口：朝光的一边亮一线，背光的一边暗一线
 vec2 g=vec2(dFdx(d),-dFdy(d))/px;float rim=smoothstep(2.2,.4,d/px)*uGo,to=dot(g,normalize(KEY.xy));
 col=mix(col,col*(1.+.5*to),rim*.55)+max(-to,0.)*rim*.10;
 float ln=dot(l,uWipe.xy)-uWipe.z;col+=uWipe.w*exp(-ln*ln*uK*uK*.004)*vec3(1.,.98,.95)*.8;
  a*=uFade;o=vec4(srgb(col)*a,a);
}`,
  );
  /* ── 影子：同一条纸带压扁到桌上，离桌越高越糊 ── */
  const cast = kit.progSoon(
    VS,
    `precision highp float;
in vec2 vL;in vec3 vP;in float vTh;out vec4 o;uniform float uK,uS;${FIELD}
void main(){float d=edge(vL)*uK,h=max(vP.z,0.),b=1.2+h*.42;o=vec4(smoothstep(-b,b,d)*mix(.62,.30,smoothstep(0.,uS*.5,h)));}`,
  );
  /* ── 贴着面的影子：窄窄一道压在边下，外面淡淡一圈 ── */
  const hug = kit.prog(
    `#version 300 es
uniform vec4 uFieldAt;uniform vec2 uRes;uniform mat3 uM;uniform vec3 uAt;uniform float uK;out vec2 vLo;
void main(){vec2 u=vec2(gl_VertexID&1,gl_VertexID>>1);vec2 l=(u-uFieldAt.xy)/uFieldAt.zw;vLo=l;vec2 p=(uM*vec3(l*uK,0.)).xy+uAt.xy;p=p/uRes*2.-1.;gl_Position=vec4(p.x,-p.y,0.,1.);}`,
    `precision highp float;in vec2 vLo;out vec4 o;uniform mat3 uM;uniform float uK,uGo,uFront,uTall;uniform vec2 uN;${FIELD}
float at(vec2 off){return edge(vLo-(transpose(uM)*vec3(off,0.)).xy/uK)*uK;}
void main(){float u=max(1.,uK*.9)*uTall,a=.50*smoothstep(-2.6*u,1.2*u,at(vec2(1.,1.4)*u)),b=.20*smoothstep(-13.*u,9.*u,at(vec2(3.,5.)*u));
 o=vec4(0.,0.,0.,(1.-(1.-a)*(1.-b))*uGo*smoothstep(-6.*u,2.*u,(dot(vLo,uN)-uFront)*uK));}`,
  );
  /* ── 桌面，和那张画压在桌上的影子 ── */
  const PAPER = `
uniform vec4 uSheet;uniform vec2 uSize;uniform float uKs,uPad;
float leaf(vec2 p,out vec2 l){vec2 q=p-uSheet.xy;l=vec2(dot(q,uSheet.zw),dot(q,vec2(-uSheet.w,uSheet.z)))/uKs;return -slab(l,uSize*.5+uPad,uPad*.55)*uKs;} // 离纸边多远（像素），里面为正
`;
  const desk = kit.prog(
    null,
    `in vec2 v;out vec4 o;uniform vec2 uRes;uniform vec3 uDesk,uBg;uniform float uOn,uShow;
${LIGHT}${PAPER}
void main(){vec2 p=v*uRes;float g=hash(floor(p)+.5)-.5,n=wave(p*.35).x-.5;
 vec3 c=uDesk*day(p)*(1.+.035*g+.03*n),P=vec3(p,0.),V=normalize(vec3(uMid,uE)-P),N=normalize(vec3((hash2(floor(p*.8))-.5)*.10,1.));
 c+=room(P,V,N,.55)*fresnel(dot(N,V))*.32;
 vec3 s=srgb(c)+g/255.;vec2 l;float u=uS*.0016;
 float sh=max(.42*smoothstep(-5.*u,2.*u,leaf(p-vec2(1.5,2.)*u,l)),.26*smoothstep(-26.*u,10.*u,leaf(p-vec2(6.,10.)*u,l)))*uShow;
 s=mix(s,vec3(.02,.02,.035),sh);
 o=vec4(mix(uBg,s,uOn),1.);}`,
  );
  /* ── 画变成一张贴纸纸：四周一圈白，纸面是半亚光的，亮的只有贴纸 ── */
  const sheet = kit.prog(
    `#version 300 es
uniform vec4 uSheet;uniform vec2 uSize,uRes;uniform float uKs,uPad;out vec2 vLo;out vec2 vPx;
void main(){vec2 u=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;vec2 l=u*(uSize*.5+uPad+2./uKs);vLo=l;l*=uKs;vec2 p=uSheet.xy+vec2(l.x*uSheet.z-l.y*uSheet.w,l.x*uSheet.w+l.y*uSheet.z);vPx=p;p=p/uRes*2.-1.;gl_Position=vec4(p.x,-p.y,0.,1.);}`,
    `precision highp float;in vec2 vLo;in vec2 vPx;out vec4 o;uniform sampler2D uArt;uniform float uGo;
${LIGHT}${PAPER}
void main(){vec2 l;float d=leaf(vPx,l);if(d<=-.5)discard;float a=clamp(d+.5,0.,1.);
 vec2 e=(uSize*.5-abs(l))*uKs;float in_=clamp(min(e.x,e.y)+.5,0.,1.);
 vec4 t=texture(uArt,l/uSize+.5);vec3 raw=t.rgb;
 vec3 b=mix(vec3(.86,.862,.855),lin(t.rgb),in_*t.a),P=vec3(vPx,0.),V=normalize(vec3(uMid,uE)-P);
 vec3 w1=wave(l*uKs*.005+11.),w2=wave(l*uKs*.04+5.);vec3 N=normalize(vec3(w1.yz*.012+w2.yz*.003+l/length(uSize)*.17,1.));
 vec3 c=b*day(vPx)+room(P,V,N,.42)*fresnel(dot(N,V))*.2;
 float rim=smoothstep(2.,.3,d)*.12;c*=1.-rim;
 o=vec4(mix(raw,srgb(c),max(uGo,1.-in_))*a,a);}`,
  );
  /* ── 揭走以后露出来的底纸：发亮的离型纸，边上有一道纸厚的影子 ── */
  const hole = kit.prog(
    `#version 300 es
uniform vec4 uFieldAt;uniform vec2 uRes;uniform mat3 uM;uniform vec3 uAt;uniform float uK;out vec2 vLo;out vec2 vPx;
void main(){vec2 u=vec2(gl_VertexID&1,gl_VertexID>>1);vec2 l=(u-uFieldAt.xy)/uFieldAt.zw;vLo=l;vec2 p=(uM*vec3(l*uK,0.)).xy+uAt.xy;vPx=p;p=p/uRes*2.-1.;gl_Position=vec4(p.x,-p.y,0.,1.);}`,
    `precision highp float;in vec2 vLo;in vec2 vPx;out vec4 o;uniform mat3 uM;uniform float uK,uGo;${LIGHT}${FIELD}
float at(vec2 off){return edge(vLo-(transpose(uM)*vec3(off,0.)).xy/uK)*uK;}
void main(){float d=edge(vLo)*uK,a=clamp(d+.5,0.,1.);if(a<=0.)discard;float u=max(1.,uK*.9);
 vec2 q=vLo*uK/uS;float m=abs(fract(dot(q,vec2(.7071))*16.)-.5);
 vec3 b=vec3(.70,.665,.58)*(1.-.035*smoothstep(.26,.24,m)),P=vec3(vPx,0.),V=normalize(vec3(uMid,uE)-P);
 vec3 w1=wave(vLo*uK*.006+21.);vec3 N=normalize(vec3(w1.yz*.02,1.));
 vec3 c=b*day(vPx)+room(P,V,N,.16)*fresnel(dot(N,V))*.7;
 float s=1.-smoothstep(-1.*u,5.*u,at(vec2(2.2,3.)*u));c*=1.-.42*s;c*=1.-.35*smoothstep(1.8,.2,d);
 o=vec4(srgb(c)*a,a);}`,
  );
  /* ── 裁的时候那点光：沿着外形跑一圈，身后拖一道细线 ── */
  const glint = kit.prog(
    `#version 300 es
layout(location=0) in vec4 aAt;layout(location=1) in float aLong;uniform vec2 uRes;uniform mat3 uM;uniform vec3 uAt;uniform float uK,uWide;out vec2 vG;
void main(){vec2 p=(uM*vec3(aAt.xy*uK,0.)).xy+uAt.xy;float e=(gl_VertexID&1)==0?1.:-1.;p+=(uM*vec3(aAt.zw,0.)).xy*uWide*e;vG=vec2(aLong,e);p=p/uRes*2.-1.;gl_Position=vec4(p.x,-p.y,0.,1.);}`,
    `precision highp float;in vec2 vG;out vec4 o;uniform float uRun,uWide;
void main(){float r=abs(vG.y)*uWide,b=uRun-vG.x;if(b<0.)discard;float out_=1.-smoothstep(.86,1.,uRun);
 float tail=exp(-b*9.),line=smoothstep(1.6,.4,r)*.55*out_,core=exp(-r*r*.12)*tail,halo=exp(-r*r/(uWide*uWide*.10))*exp(-b*46.);
 vec3 c=vec3(1.,.985,.94)*(core*1.1+halo*.9)+vec3(1.)*line*.7;float a=clamp(max(c.r,line*.7),0.,1.);
 o=vec4(min(c,vec3(1.)),a*.6);}`,
  );
  /* ── 把影子盖上去 ── */
  const shade = kit.prog(null, `in vec2 v;out vec4 o;uniform sampler2D uShade;uniform float uGo;void main(){float s=texture(uShade,vec2(v.x,1.-v.y)).r*uGo;o=vec4(vec3(.02,.02,.035)*s,s);}`);
  /* ── 原画，一个像素都不动 ── */
  const plain = kit.prog(null, `out vec4 o;uniform sampler2D uSrc;uniform vec4 uBox;uniform vec3 uBg;void main(){vec2 u=(gl_FragCoord.xy-uBox.xy)/uBox.zw;u.y=1.-u.y;if(u.x<0.||u.y<0.||u.x>1.||u.y>1.)discard;vec4 c=texture(uSrc,u);o=vec4(mix(uBg,c.rgb,c.a),1.);}`);
  /* ── 膜底下垫着别的贴纸：那张的边在膜上顶出一道棱 ── */
  const ridge = kit.prog(
    null,
    `in vec2 v;out vec4 o;uniform vec4 uMine,uTurn;uniform vec2 uOff;uniform float uPx;${FIELD}
void main(){vec2 u=vec2(v.x,1.-v.y),l=(u-uMine.xy)/uMine.zw;l=vec2(dot(l,uTurn.xy),dot(l,uTurn.zw))+uOff;float d=edge(l)*uPx;o=vec4(smoothstep(-2.6,.8,d)*.2);}`,
  );
  const none = kit.tex(1, 1, { format: 'r8', data: new Uint8Array(1) });
  const copy = kit.prog(null, `out vec4 o;uniform sampler2D uSrc;void main(){o=texelFetch(uSrc,ivec2(gl_FragCoord.xy),0);}`);
  /** 垫在 st 底下的几张 → 它的高低图。S：一个单位多少像素 */
  const emboss = (old, st, kinds, under, S) => {
    if (!under.length) return void old?.drop();
    const K = kinds[st.kind];
    const [w, h] = [K.field.w, K.field.h].map((v) => Math.round((v * 288) / Math.max(K.field.w, K.field.h)));
    const T = old || kit.target(w, h, { format: 'r8' });
    T.drop ||= () => T.t.drop();
    T.bind();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (const o of under) {
      const a = st.rot - o.rot;
      const q = st.k / o.k;
      const [c, s] = [Math.cos(-o.rot), Math.sin(-o.rot)];
      const [dx, dy] = [(st.at[0] - o.at[0]) / o.k, (st.at[1] - o.at[1]) / o.k];
      ridge.full({ ...kinds[o.kind].set, uEdge: 1, uMine: K.set.uFieldAt, uTurn: [Math.cos(a) * q, -Math.sin(a) * q, Math.sin(a) * q, Math.cos(a) * q], uOff: [dx * c - dy * s, dx * s + dy * c], uPx: (o.k * S) / kit.dpr });
    }
    gl.disable(gl.BLEND);
    return T;
  };
  /** 一样东西 → 贴纸的印面、离边多远、外形。S：将来最大显示成多少像素 */
  const print = async (cut, mask, inn, F, S) => {
    const [x, y, w, h] = cut.at;
    const { box } = F;
    const raw = kit.tex(F.w, F.h, { format: 'rgba32f', filter: 'nearest', data: F.all });
    const field = kit.target(F.w, F.h, { format: 'rgba16f' }); // 半精度的才到处都能平滑取样
    gl.disable(gl.BLEND);
    field.bind();
    copy.full({ uSrc: raw });
    raw.drop();
    const swell = kit.tex(F.w, F.h, { format: 'r32f', filter: 'nearest', data: F.all.filter((_, i) => i % 4 === 2) });
    const m = 6; // 主体四周留一点
    const area = [x - m, y - m, w + 2 * m, h + 2 * m];
    const k = Math.min(3, (0.95 * S) / Math.min(w, h), 2048 / Math.max(area[2], area[3]), Math.sqrt((kit.low ? 2e6 : 4e6) / (area[2] * area[3])));
    const [iw, ih] = [Math.round(area[2] * k), Math.round(area[3] * k)];
    const art = kit.tex(iw, ih);
    await (await kit.open(0)).raster((iw / area[2]) * kit.spec.k, (-area[0] * iw) / area[2], (-area[1] * ih) / area[3], iw, ih, (im, at) => art.put(im, 0, at));
    const soft = kit.tex(w, h, { format: 'r8', data: mask });
    const pair = new Uint8Array(w * h * 2);
    for (let i = 0; i < w * h; i++) (pair[i * 2] = inn[i]), (pair[i * 2 + 1] = inn[w * h + i]);
    const deep = kit.tex(w, h, { format: 'rg8', filter: 'nearest', data: pair });
    const T = kit.target(iw, ih, { filter: 'mip' });
    gl.disable(gl.BLEND);
    T.bind();
    ink.full({ uArt: art, uMask: soft, uIn: deep, uCut: [(x - area[0]) / area[2], (y - area[1]) / area[3], area[2] / w, area[3] / h], uPx: [1 / area[2], 1 / area[3]] });
    T.t.mips();
    for (const t of [art, soft, deep]) t.drop();
    const c = [box[0] + box[2] / 2, box[1] + box[3] / 2];
    const line = [];
    for (let i = 0; i < cut.line.length; i += 2) line.push([cut.line[i] - c[0], cut.line[i + 1] - c[1]]);
    const wide = [0, 1].map((a) => 2 * Math.max(...line.map((p) => Math.abs(p[a])))); // 外形的宽、高
    const big = Math.sqrt(wide[0] * wide[1]);
    return {
      c,
      line,
      wide,
      big,
      field,
      bubbles: stickerBubbles(F, c, line),
      ring: stickerRing(kit, line),
      set: {
        uInk: T,
        uField: field,
        uSwell: swell,
        uInkAt: [(c[0] - area[0]) / area[2], (c[1] - area[1]) / area[3], 1 / area[2], 1 / area[3]],
        uFieldAt: [(c[0] - box[0]) / box[2], (c[1] - box[1]) / box[3], 1 / box[2], 1 / box[3]],
        uFlake: big / 190,
        uDome: big * 0.05, // 滴胶多厚；乘二十就是这张多大
      },
    };
  };
  return { face, cast, hug, desk, sheet, hole, glint, shade, plain, none, emboss, print };
};
