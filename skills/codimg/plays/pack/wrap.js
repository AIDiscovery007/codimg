/* 锡纸包：一叠卡被一张金属膜紧紧裹住。膜是一个筒，上下两头压死；正面绷在卡叠上是平的，四条边顶出棱，两侧是侧壁，上下从棱上斜着收到封口。
   世界单位和镜头同 foil.js。分三层画，卡片夹在中间：back() 背面那张（撕开以后还看得见它的里子和漏出来的光）→ 卡片 → front() 正面 → strip() 撕下来的那一条。
   尺寸都按短边的一半（下面叫 u）折算，宽的窄的画才是同一种包。没有深度缓冲：包是凸的，背对着人的面不画，上下两头先画离得远的 */
const WRAP_GL = `${PACK_GL}
uniform float uSeed;
float n1(float x,float k){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(hash(vec2(i,k)),hash(vec2(i+1.,k)),f);}
// 撕出来的边：大起伏、小起伏、毛刺。前后两张、撕下来的那条都用它，断口才对得上
float jag(float x){return .034*(n1(x*3.3,uSeed)-.5)+.02*(n1(x*13.,uSeed+3.)-.5)+.011*(n1(x*61.,uSeed+7.)-.5);}
float aa(float f){return clamp(.5+f/max(length(vec2(dFdx(f),dFdy(f))),1e-7),0.,1.);}
float pane(vec2 p,vec2 c,vec2 s,float a,float f){p-=c;p=vec2(p.x*cos(a)+p.y*sin(a),p.y*cos(a)-p.x*sin(a));vec2 d=abs(p)-s;return (1.-smoothstep(-f,f,d.x))*(1.-smoothstep(-f,f,d.y));}
// 摄影棚：一排斜着的柔光板，中间留着暗。膜像不像金属，全看照见了什么。p 是反射方向离镜头转了多少弧度：平的正面只照见正中很小的一块，
// 所以板子都比包宽、边是利的，包转一点整条倒影就滑过去；侧壁和棱照见的在外圈。每块板：离正中多远、半宽、多亮、顺着长边偏多少。w：这一个像素里法线转了多少，转得多就照得糊
const vec4 SOFTBOX[8]=vec4[8](vec4(.23,.15,.55,-.15),vec4(-.115,.012,1.1,.2),vec4(-.42,.13,.28,.45),vec4(-.74,.03,.8,-.3),vec4(.62,.06,.7,.45),vec4(.95,.2,.32,-.35),vec4(-1.15,.18,.4,0.),vec4(1.33,.02,.9,0.));
float studio(vec3 r,float w){vec2 p=normalize(r.xy+1e-6)*acos(clamp(r.z,-1.,1.)),t=vec2(dot(p,vec2(.825,.565)),dot(p,vec2(-.565,.825)));float f=.004+w,e=.07+.06*smoothstep(-2.,2.,p.y);
 for(int i=0;i<8;i++){vec4 b=SOFTBOX[i];e+=b.z*(1.-smoothstep(-f,f,abs(t.y-b.x)-b.y))*(1.-smoothstep(-.06,.06,abs(t.x-b.w)-1.25));}
 return e+.9*pane(p,vec2(.8,-.05),vec2(.04,.9),-.1,f)+.9*pane(p,vec2(-2.05,.1),vec2(.16,1.3),.03,f+.03)+.7*pane(p,vec2(2.3,-.1),vec2(.12,1.2),-.02,f+.03);}
const vec3 LAMP=vec3(-.424,.707,.566);
vec3 bump3(vec3 x,vec3 y){vec3 z=1.-x*x;return clamp(z-y,0.,1.);}
vec3 spectral(float x){const vec3 c1=vec3(3.54585104,2.93225262,2.41593945),x1=vec3(.69549072,.49228336,.27699880),y1=vec3(.02312639,.15225084,.52607955),c2=vec3(3.90307140,3.21182957,3.96587128),x2=vec3(.11748627,.86755042,.66077860),y2=vec3(.84897130,.88445281,.73949448);
 return bump3(c1*(x-x1),y1)+bump3(c2*(x-x2),y2);}
// 光栅：偏开多少，第几级衍射，就是什么颜色
vec3 grating(float u){u=abs(u)*8.;float m=u<1.75?1.:u<3.5?2.:u<5.25?3.:4.,x=(u/m-1.)/.75,from=m<3.?0.:m<4.?.222:.417;return spectral(clamp(x,0.,1.))*step(0.,x)*step(x,1.)*smoothstep(from,from+.12,x)*(1.18-.18*m);}`;
/** 摄影棚画成的贴图：正中是正对镜头，边上是背后。要照得糊就取小一级的，不用另算 */
const SKY_GL = `uniform sampler2D uSky;
float sky(vec3 r,float w){vec2 p=r.xy/(length(r.xy)+1e-6)*acos(clamp(r.z,-1.,1.));float e=textureLod(uSky,p/TAU+.5,log2(max(w,.003)*330.)).r;return e*e*2.6;}`;

const packWrap = (kit, { D, seed = 1 }) => {
  const { gl } = kit;
  // 网格顺着形体排：平的地方稀，棱的圆角上密。横着一半分三段（平面、圆角、侧壁），竖着一半分四段（包身、圆角、斜面、封口）
  const MESH = { near: [[8, 5, 2], [9, 4, 3, 2]], far: [[4, 3, 1], [4, 2, 2, 1]] }; // prettier-ignore
  const NS = 96; // 撕下来的那条顺着切成几段
  const sky = kit.target(1024, 1024, { format: 'r8', filter: 'mip' });
  sky.bind();
  gl.disable(gl.BLEND);
  kit.prog(null, `${WRAP_GL}
in vec2 v;out vec4 o;void main(){vec2 p=(vec2(v.x,1.-v.y)-.5)*TAU;float a=length(p);o=vec4(sqrt(studio(vec3(p/max(a,1e-6)*sin(min(a,PI)),cos(min(a,PI))),0.)/2.6)+(hash(gl_FragCoord.xy)-.5)/255.);}`).full({ uSeed: 0 }); // prettier-ignore
  sky.t.mips();
  kit.screen();
  const sm = (a, b, x) => ((x = kit.clamp((x - a) / (b - a))), x * x * (3 - 2 * x));
  const mix = (a, b, t) => a + (b - a) * t;

  /** 褶子：p 以包身的中心为原点，y 向上，单位是 u。两样：裹紧时两头和四角的硬折痕；空了以后揉皱的碎折。正面中间不放东西。
      先把高低算成一张图，再从图上量坡度：褶子有上百道，这样每个像素只用算一遍 */
  const RELIEF = kit.prog(
    null,
    `${WRAP_GL}
out vec4 o;uniform vec2 uSize,uB;uniform int uPart;uniform sampler2D uH;
float crest(float g){g*=g>0.?1.5:.75;return pow(max(1.-abs(g),0.),1.25);} // 折痕：两个平面顶出一道硬棱，一边陡一边缓
float taper(float t){return pow(max(1.-t*t,0.),1.5);} // 一道折痕顺着走，两头收尖
// 从一条边往里散开的一排褶子：d 离边多远，a 沿着边在哪，各有各的斜度、宽窄、长短
float fan(float d,float a,float len,float n,float reach,float wide,float lean,float key){float h=0.;
 for(float i=0.;i<n;i++){float r=hash(vec2(i*3.1+7.,key)),r2=hash(vec2(i*5.7+1.,key+2.)),r3=hash(vec2(i*2.3+4.,key+5.));
  float x0=((i+.5+(r-.5)*.9)/n*2.-1.)*len,L=reach*(.3+1.1*r3*r3),g=(a-x0-((r2-.5)*lean-x0/len*.22)*d)/(wide*(.5+r)*(1.+1.6*d/L));
  h+=(r2>.3?1.:-.7)*(.4+.6*r)*crest(r3>.5?g:-g)*smoothstep(0.,.05,d)*pow(max(1.-d/L,0.),1.5);}
 return h;}
vec2 heights(vec2 p){vec2 B=uB,c=.885*B;float side=B.x-abs(p.x),end=B.y-abs(p.y),sx=sign(p.x),sy=sign(p.y);
 // 封口往里：几道粗的，一排细的，都短，停在斜面上和包身的两头
 float h=.0055*fan(end,p.x,B.x,floor(6.*B.x+.5),.32,.032,.9,uSeed+sy*11.)+.0035*fan(end,p.x,B.x,floor(17.*B.x+.5),.2,.018,.7,uSeed+sy*17.+40.);
 // 卡叠的四个角：几道直而硬的拉紧的折痕，射向封口和包的角
 vec2 e=abs(p)-c-vec2(.3*(B.x-c.x),0.);float key=uSeed+sx*31.+sy*57.;
 for(float i=0.;i<5.;i++){float r=hash(vec2(i*3.7,key)),r2=hash(vec2(i*5.1+2.,key)),an=mix(.2,2.1,(i+r)/5.),len=mix(.14,.42,r2);vec2 k=vec2(cos(an),sin(an));float al=dot(e,k);
  h+=.006*(.5+r)*(r2>.4?1.:-.8)*crest(dot(e,vec2(-k.y,k.x))/(.014+.02*r)*(r>.5?1.:-1.))*smoothstep(0.,.03,al)*pow(max(1.-al/len,0.),1.3);}
 h*=smoothstep(0.,.02,end)*smoothstep(0.,.02,side);
 // 揉皱：一道道直的细折，朝哪边的都有。折得窄，两边的面才不会各照各的、碎成一片
 float s=.007*fan(end,p.x,B.x,floor(11.*B.x+.5),.8,.022,1.1,uSeed+sy*5.+120.)+.006*fan(side,p.y,B.y,floor(12.*B.y+.5),.5,.02,1.3,uSeed+sx*7.+160.);
 for(float i=0.;i<44.;i++){float r=hash(vec2(i*7.3,uSeed+33.)),t=hash(vec2(i*1.7,uSeed+39.))*PI;vec2 m=(vec2(hash(vec2(i*4.1,uSeed+35.)),hash(vec2(i*9.2,uSeed+36.)))*2.-1.)*B,d=p-m,k=vec2(cos(t),sin(t));
  s+=(i<12.?.014*(r-.5)*crest(dot(d,vec2(-k.y,k.x))/(.1+.12*r))*taper(dot(d,k)/(.4+.5*r)):.014*(r-.42)*crest(dot(d,vec2(-k.y,k.x))/(.012+.03*r))*taper(dot(d,k)/(.14+.34*r)));} // 前十几道是宽的缓面，后面是细的折线
 return vec2(h,s*smoothstep(0.,.2,side)*smoothstep(0.,.12,end));}
void main(){vec2 u=gl_FragCoord.xy/uSize,p=(vec2(u.x,1.-u.y)*2.-1.)*uB;float e=uB.y*2./uSize.y;
 if(uPart==0){o=vec4(heights(p),0.,1.);return;}
 ivec2 i=ivec2(gl_FragCoord.xy),m=ivec2(uSize)-1;
 o=vec4(texelFetch(uH,min(i+ivec2(1,0),m),0).xy-texelFetch(uH,max(i-ivec2(1,0),ivec2(0)),0).xy,texelFetch(uH,max(i-ivec2(0,1),ivec2(0)),0).xy-texelFetch(uH,min(i+ivec2(0,1),m),0).xy).xzyw/(2.*e);}`,
  );

  /* 形体。uGeo：现在的封口高、撕口在哪（y）、u、一个像素多大；uBody：半厚（u）、棱多硬、正面中间那一点气、整片的软波纹各多少；
     uAmp：膜显出几成、装满时的半厚、硬折痕、碎皱；uTear：前沿在哪（x）、方向、撕了几成、封口压出来几成；uOpen：口子张多大、往下带动多远、正面的口沿往下让多少；
     uLap：前后两张在侧壁正中接上，各多画出去一点压住对方，接缝才不漏底 */
  const SHAPE = `uniform vec2 uHalf,uView;uniform vec3 uOpen,uC;uniform vec4 uGeo,uAmp,uTear,uBody;uniform mat3 uR;uniform float uD,uFlip,uFin,uLap;
struct Bend{float r,th,a,b,k;};
// 膜从卡叠的棱上落下 h：先平着走 a，拐一个半径 r 的弯转过 th，再直着走 b 到底。膜不够长就抻开 k 倍
Bend bend(float L,float h,float th){float r=.44*h,b=max(h-r*(1.-cos(th)),0.)/max(sin(th),1e-4),a=L-r*th-b;return Bend(r,th,max(a,0.),b,a<0.?(r*th+b)/L:1.);}
Bend bendY(float L,float h){return bend(L,h,asin(min(h/(.9*L),.95)));} // 上下：从棱上一路斜到封口
Bend bendX(float L,float h){return bend(L,h,mix(asin(min(h/(.9*L),.95)),1.43,uBody.y));} // 两侧：裹得紧就是一面墙，松就是一圈缓坡
// 沿着膜走了 s：往外走了多少、落下多少
vec2 fold(float s,Bend e){s*=e.k;float t=s-e.a;if(t<=0.)return vec2(s,0.);if(t<e.r*e.th){t/=e.r;return vec2(e.a+e.r*sin(t),e.r*(1.-cos(t)));}
 t-=e.r*e.th;return vec2(e.a+e.r*sin(e.th)+t*cos(e.th),e.r*(1.-cos(e.th))+t*sin(e.th));}
float waves(vec2 P){float s=uSeed*1.7;return .5*sin(dot(P,vec2(.9,2.3))+s+1.1*sin(P.x*1.3+s))+.3*sin(dot(P,vec2(-2.1,1.4))+2.1*s+1.3*sin(P.y*1.1+s))+.2*sin(dot(P,vec2(3.4,.6))+.7*s);}
// 封口那一片不是死平的：往前往后稍微翘一点，从侧面看才有一条边
float flare(vec2 P,float fin){return uFin*fin*fin*sin(P.x*1.9+uSeed);}
// 整片起伏了多少。起伏很缓，在顶点上量好高低和坡度传过去就够，不用每个像素算
float drift(vec2 p){float u=uGeo.z;vec2 P=p/u*vec2(uFlip,1.);return (uBody.w*waves(P)+flare(P,max(abs(p.y)-uHalf.y,0.)/(uGeo.x+1e-6*u)))*u;}
// 平着的膜上的一点 p（就是画里的位置）裹好以后在哪，起伏另算。side：1 正面，-1 背面
vec3 shape(vec2 p,float side){float u=uGeo.z;vec2 B=uHalf/u,q=abs(p)/u,c=.885*B,L=B-c;
 float sy=q.y-c.y,h=uBody.x,Y=q.y;
 if(sy>0.){vec2 f=fold(min(sy,L.y),bendY(L.y,h));Y=c.y+f.x+max(sy-L.y,0.);h-=f.y;}
 float sx=q.x-c.x,X=q.x,z=h;
 if(sx>0.){vec2 f=fold(sx,bendX(L.x,h));X=c.x+f.x;z-=f.y;}
 vec2 t=min(q/c,1.);t=1.-t*t;z+=uBody.z*t.x*t.x*t.y*t.y;
 return vec3(sign(p.x)*X,sign(p.y)*Y,side*z)*u;}
// 撕开以后口子被捏开：正面的上沿让下去、鼓出来，背面往后退，两头还捏在一起
vec3 place(vec2 p,float side){vec3 a=shape(p,side);float u=uGeo.z,s=uTear.y*(uTear.x-p.x)+.5*u*smoothstep(.9,1.,uTear.z),ax=p.x/uHalf.x,arch=max(1.-ax*ax,0.);
 float k=uOpen.x*smoothstep(0.,.5*u,s)*step(1e-5,uTear.z)*(1.-smoothstep(0.,uOpen.y,uGeo.y-p.y));
 if(side>0.)a.y-=uOpen.z*k*arch*arch;a.z+=(side>0.?.2:-.07)*u*k*arch;return a;}
`;
  const VS = `uniform float uSeed;${SHAPE}uniform float uNx[3],uNy[4],uRows,uSide;out vec2 vQ;out vec3 vP,vD; // vD：起伏的坡度和高低
float seg(float i,vec4 n,vec4 x){return i<n.x?x.x*i/n.x:i<n.x+n.y?mix(x.x,x.y,(i-n.x)/n.y):i<n.x+n.y+n.z?mix(x.y,x.z,(i-n.x-n.y)/n.z):mix(x.z,x.w,(i-n.x-n.y-n.z)/max(n.w,1.));}
void main(){float u=uGeo.z;int k=gl_VertexID%6;ivec2 d=ivec2(k==1||k==2||k==4?1:0,k==2||k==4||k==5?1:0);vec2 p=(vec2(d)*2.-1.)*uHalf;vec3 w=uC+uR*vec3(p,0.);vD=vec3(0.);
 if(uAmp.x>0.){int nx=int(uNx[0]+uNx[1]+uNx[2]),ny=int(uNy[0]+uNy[1]+uNy[2]+uNy[3]),c=gl_VertexID/6;vec2 g=vec2(ivec2(c%(2*nx),c/(2*nx))+d-ivec2(nx,ny));
  vec2 B=uHalf/u,cd=.885*B,L=B-cd;float h=uBody.x,m=uGeo.w/u;Bend e=bendY(L.y,h);
  float y=seg(abs(g.y),vec4(uNy[0],uNy[1],uNy[2],uNy[3]),vec4(cd.y-.03,min(cd.y+(e.a+e.r*e.th)/e.k+.004,B.y),B.y,B.y+uGeo.x/u+2.*m)),sy=y-cd.y;
  if(sy>0.)h-=fold(min(sy,L.y),e).y;
  e=bendX(L.x,h);float x=seg(abs(g.x),vec4(uNx[0],uNx[1],uNx[2],0.),vec4(min(cd.x+e.a/e.k-.004,B.x),min(cd.x+(e.a+e.r*e.th)/e.k+.004,B.x),B.x+1.5*m,0.));
  p=vec2(sign(g.x)*x,sign(g.y)*y*uRows)*u;float s=.01*u,z=drift(p);vD=vec3((drift(p+vec2(s,0.))-drift(p-vec2(s,0.)))/(2.*s),(drift(p+vec2(0.,s))-drift(p-vec2(0.,s)))/(2.*s),z);w=uC+uR*(place(p,uSide)+vec3(0.,0.,z));}
 vQ=p;vP=w;gl_Position=vec4(w.xy*uView,0.,1.-w.z/uD);}`;
  /* 印着东西的那一面。K 是封面的料子（cover.js 的 PACK_COVER），不给就是把画直接印在金属膜上。uMode：0 正面；1、2 是撕下来的那条，先画朝着人的是印面的，再画朝着人的是里子的（卷过来的那截离人近）；3 背面。
     法线逐个像素从形体上现量，棱再小也是准的；uMark：压痕和记号显出几成、前沿把膜扯皱几成；uSeal：封面从正中往外盖上了几成，没盖到的地方还是印着的画 */
  const FOIL = (strip, K) => `${WRAP_GL}
${SHAPE}in vec2 vQ;in vec3 vP;in vec3 ${strip ? 'vN,vT,vU' : 'vD'};out vec4 o;
${SKY_GL}
uniform sampler2D uArt,uRel,uInk,uTag;uniform vec4 uGlow,uCrop,uTagAt,uBar;uniform vec2 uMark;uniform float uTeeth,uAlpha,uDim,uSide,uCards,uCode;uniform int uMode;
${K ? `uniform sampler2D uForm,uRule,uRelief;uniform vec3 uPlate;uniform vec3 uTone[5];uniform float uSeal,uTime;
// 坡度那张图不大，照三次曲线取才没有折痕
vec4 silk(sampler2D t,vec2 v){vec2 n=vec2(textureSize(t,0)),p=v*n-.5,i=floor(p),f=p-i,a=(1.-f)*(1.-f)*(1.-f)/6.,d=f*f*f/6.,b=2./3.-f*f*(1.-.5*f),c=1.-a-b-d,s=a+b,g=c+d;
 vec2 l=(i-.5+b/s)/n,h=(i+1.5+d/g)/n;return s.y*(s.x*textureLod(t,l,0.)+g.x*textureLod(t,vec2(h.x,l.y),0.))+g.y*(s.x*textureLod(t,vec2(l.x,h.y),0.)+g.x*textureLod(t,h,0.));}
${PACK_COVER_GL}\n${K.decl || ''}` : ''}
float bar(float i){return i<3.||i>91.?1.-mod(i,2.):i>44.&&i<50.?mod(i,2.):step(.5,hash(vec2(i,uCode)));}
void main(){
 float u=uGeo.z,yt=uGeo.y,c=uGeo.x;vec2 q=vQ,uv=vec2(q.x/uHalf.x,-q.y/uHalf.y)*.5+.5,at=vec2(uv.x,uv.y<0.?-uv.y:uv.y>1.?2.-uv.y:uv.y);
 ${K ? 'bool shown=uSeal<1.;' : 'const bool shown=true;'} // 印着的画还露不露得出来：封面盖严了就不用管它
 vec3 art=shown?texture(uArt,uCrop.xy+at*uCrop.zw).rgb:vec3(uMode==3?.014:.5),ink=art,V=normalize(vec3(0.,0.,uD)-vP);
 if(uAmp.x<=0.){o=vec4(art,1.);return;}
 ${
   strip
     ? 'vec3 N=normalize(vN),T=normalize(vT),U=normalize(vU),nl=vec3(0.,0.,1.),a=vec3(0.);bool inside=dot(N,V)<0.;if(uMode==1&&inside||uMode==2&&!inside)discard;'
     : 'float e=.002*u;vec3 a=place(q,uSide),ex=place(q+vec2(e,0.),uSide)-a,ey=place(q+vec2(0.,e),uSide)-a;ex.z+=e*vD.x;ey.z+=e*vD.y;a.z+=vD.z;vec3 nl=normalize(cross(ex,ey))*uSide,N=uR*nl,T=uR*normalize(ex),U=uR*normalize(ey);bool inside=false;'
 }
 float end=uHalf.y-abs(q.y),inb=aa(end),k=-end/max(c,1e-6),lum=dot(art,vec3(.3,.6,.1));
 vec2 ru=uSide>0.?uv:1.-uv;vec4 rl=texture(uRel,vec2(uFlip>0.?ru.x:1.-ru.x,ru.y));vec2 sl=(rl.xy*uAmp.z+rl.zw*uAmp.w)*vec2(uFlip,1.)*uSide*inb;
 // 封口：压出来的细竖纹。小到看不清一根根时就不画，免得起摩尔纹
 float ph=q.x*36./u,press=(1.-inb)*uTear.w*smoothstep(.03,.14,k);sl.x+=.18*cos(TAU*ph)*(1.-smoothstep(.25,.5,fwidth(ph)))*press;sl.y-=.1*sign(q.y)*press;
 float g=(q.y-yt)/max(uGeo.w*1.1,.005*u);sl.y+=uMark.x*.7*g*exp(-g*g)*inb; // 撕口上的压痕
 if(uMark.y>0.){vec2 er=(q-vec2(uTear.x,yt))/u*vec2(uTear.y,1.);float el=length(er)+1e-4,ea=atan(er.y,er.x); // 前沿把四周的膜扯出几道放射的皱（接缝落在已经撕开的那一侧）
  sl+=vec2(-er.y*uTear.y,er.x)/el*(n1(ea*2.6,uSeed+4.)+.5*n1(ea*6.3,uSeed+8.)-.75)*uMark.y*.3*smoothstep(0.,.1,el)*exp(-el/.18);}
 // 侧壁：膜贴着卡边，一张卡一道细横棱
 float lay=uCards*(a.z/(2.*uBody.x*u+1e-6)+.5);sl.x+=.2*sin(TAU*lay)*smoothstep(.6,.92,abs(nl.x))*step(abs(q.y),.885*uHalf.y)*(1.-smoothstep(.3,.6,fwidth(lay)));
 if(uAmp.w>0.){vec2 B=uHalf/u,cc=.885*B;Bend was=bendX(B.x-cc.x,uAmp.y);vec2 dq=abs(q)/u-cc-vec2(was.a/was.k,0.); // 瘪下去以后，原来的棱还留着一道折过的印子
  float gm=max(dq.x,dq.y)/max(.014,1.5*uGeo.w/u);sl+=(dq.x>dq.y?vec2(sign(q.x),0.):vec2(0.,sign(q.y)))*.6*min(uAmp.w,1.)*gm*exp(-gm*gm);}
 if(uMode==3){ // 背面：底是画自己放大、柔化、压暗；正中一道竖的封边；印着字和条形码
  if(shown){vec2 z=uCrop.xy+(.5+(vec2(1.-at.x,at.y)-.5)*.6)*uCrop.zw,ts=vec2(textureSize(uArt,0))*uCrop.zw,d=uCrop.zw*.04;float lod=log2(max(ts.x,ts.y)*.6/24.);
   vec3 b=(textureLod(uArt,z+d,lod)+textureLod(uArt,z-d,lod)+textureLod(uArt,z+vec2(d.x,-d.y),lod)+textureLod(uArt,z+vec2(-d.x,d.y),lod)).rgb*.25;ink=mix(vec3(dot(b,vec3(.3,.6,.1))),b,1.15)*.26+.014;}
  vec4 pr=texture(uInk,vec2(1.-uv.x,uv.y))*inb;ink=ink*(1.-pr.a)+pr.rgb;
  if(uBar.z>0.){vec2 bq=(vec2(-q.x,q.y)/u-uBar.xy)/uBar.zw;float m=bq.x*95.,mw=fwidth(m),on=mix(mix(bar(floor(m)),bar(floor(m)+1.),smoothstep(1.-mw,1.,fract(m))),.5,smoothstep(.6,1.4,mw));
   ink=mix(ink,vec3(.07),on*aa(min(min(bq.x,1.-bq.x)*uBar.z,min(bq.y,1.-bq.y)*uBar.w)*u));}
  float fd=.055*u-abs(q.x),fin=aa(fd),fg=fd/(.008*u),rib=q.y*34./u;
  sl.x-=sign(q.x)*.55*exp(-fg*fg);sl.y+=.13*cos(TAU*rib)*fin*(1.-smoothstep(.25,.5,fwidth(rib)));
  ink=mix(ink,ink*1.35+.025,.7*fin)*(1.-.4*step(0.,-q.x*uFlip)*(1.-fin)*exp(fd/(.022*u)));
 }else if(uMode==0&&shown){
  // 封口线旁边印的几个小三角：从这里撕
  float m=uTear.y*q.x+uHalf.x,sz=.012*u,a1=m-.10*u;a1-=clamp(floor(a1/(sz*3.2)+.5),0.,2.)*sz*3.2;
  ink=mix(ink,lum>.55?vec3(.10):vec3(.97),.8*uMark.x*aa(min(sz*(.5-.5*a1/sz)-abs(q.y-yt-.026*u),a1+sz)));
  // 底下一行小字：里面几张。深浅看那一带的画是亮是暗
  vec2 tq=(q-uTagAt.xy)/max(uTagAt.zw,1e-6);float tl=dot(textureLod(uArt,uCrop.xy+vec2(.5,.5-.5*uTagAt.y/uHalf.y)*uCrop.zw,5.).rgb,vec3(.3,.6,.1));
  ink=mix(ink,tl>.5?vec3(.08):vec3(.96),.85*uMark.x*texture(uTag,tq*vec2(.5,-.5)+.5).a*step(max(abs(tq.x),abs(tq.y)),1.));
 }
 ink=mix(ink,mix(ink,vec3(lum)*.5+.42,.5),1.-inb);
 ${
   K
     ? `// 盖着封面的，照着印版来
 float sealed=inside?0.:uSeal>=1.?1.:clamp((uSeal*(length(uHalf)/u+.4)-length(q)/u)/.4,0.,1.),back=uMode==3?1.:0.;vec4 fm=vec4(0.),rl2=vec4(.5,1.,.5+.5*cos(TAU*q.x/u*min(uPlate.z,43.)),.5),sw=vec4(0.);
 if(sealed>0.&&back<1.){vec2 pu=vec2(q.x,-q.y)/(u*uPlate.xy)*.5+.5;fm=texture(uForm,pu);rl2=texture(uRule,pu);sw=silk(uRelief,pu);}
 if(back>0.){vec2 at2=vec2(1.-uv.x,uv.y),w=.018*u/uHalf;float l=log2(float(textureSize(uInk,0).y)*w.y),near=0.; // 有字的地方刻线让开，字才看得清
  for(int i=0;i<4;i++)near+=textureLod(uInk,at2+w*vec2(i&1,i>>1)-w*.5,l).a;rl2.z=mix(rl2.z,${K.still || '.5'},min(near*4.,1.));}
 vec2 em=${K.bump || 'vec2(0.)'}*sealed;`
     : 'const float sealed=0.;const vec2 em=vec2(0.);'
 }
 vec3 n=normalize(N-T*(sl.x+em.x)-U*(sl.y+em.y));if(inside)n=-n;
 float wide=(length(fwidth(n))*.8+mix(.2,.03,sealed)*press+.1*min(length(em),1.))*mix(.55,1.,sealed),env=sky(reflect(-V,n),wide),dif=.5+.5*dot(n,LAMP),fr=pow(1.-max(dot(n,V),0.),4.);
 vec3 col=inside?vec3(.82,.84,.88)*(.16+.6*dif*dif+.5*env):ink*(.34+.42*dif)+mix(ink,vec3(1.),.08)*env*.9+vec3(1.,.99,.97)*env*(.16+.4*fr);
 ${
   K
     ? `if(sealed>0.){
  float bare=1.-inb,flat_=1.-smoothstep(-.012,.004,abs(q.y)/u-.885*uHalf.y/u); // 斜面和封口上没有刻线：那里是绷皱了的光膜
  vec2 d2=rl2.xy*2.-1.,g=normalize(d2+1e-5);vec3 gT=normalize(T*g.x+U*g.y),gB=normalize(cross(n,gT)),tint=mix(mix(uTone[0],uTone[1],smoothstep(.05,1.25,length(q/u))),uTone[2],smoothstep(1.1,2.4,length(q/u))),c2;
  float coh=min(length(d2),1.)*inb*flat_,res=1.-smoothstep(.16,.42,length(fwidth(q/u))*uPlate.z),ln=(rl2.z*2.-1.)*res*inb;
  ${K.skin}
  if(back>0.){vec4 pr=texture(uInk,vec2(1.-uv.x,uv.y))*inb;c2=mix(c2,ink*(.5+.5*dif)+env*.1,pr.a);}
  col=mix(col,c2,sealed);
 }`
     : ''
 }
 float edge=min(length(fwidth(nl))*2.5,1.);col=col*(1.-.35*edge*(1.-dif))+vec3(1.,.98,.95)*(ink*.6+.4)*edge*dif*dif*dif*.45; // 棱：膜在这里折过，朝着灯的一侧有一线高光，背着的一侧压暗
 // 轮廓：两头剪成锯齿，两侧在撕口的高度各有一个小缺口
 float tooth=uHalf.x*2./uTeeth,zig=abs(fract((q.x+uHalf.x)/tooth)-.5)*.84*tooth*uTear.w;
 float al=aa(uHalf.y+c-abs(q.y)-zig)*aa(uHalf.x+uLap-abs(q.x)-.035*u*uMark.x*max(0.,1.-abs(q.y-yt)/(.02*u)));
 ${strip ? '' : 'float ndv=dot(N,V);al*=clamp(ndv/max(fwidth(ndv),1e-6),0.,1.); // 转过去看不见的那道边，也收得不带锯齿'}
 // 撕：前沿后面，口子以上归那一条，以下留在包上；断口被扯白了一道
 if(uTear.z>1e-5){float s=uTear.y*(uTear.x-q.x),d=yt+u*(uMode==3?jag(q.x/u+7.)*.6+.012:jag(q.x/u))-q.y,torn=step(0.,s);
  al*=uMode==0||uMode==3?mix(1.,aa(d),torn):aa(-d);
  col=mix(col,vec3(.95,.96,.97)*(.55+.45*dif),.92*torn*smoothstep(0.,.1*u,s)*(1.-smoothstep(.3,1.,abs(d)/(u*.009*(.35+n1(q.x/u*37.,uSeed+1.))))));
  if(uMode==0)col+=uGlow.rgb*uGlow.a*.8*torn*exp(-max(d,0.)/(.035*u));} // 里面的光照在口沿上
 col=mix(art,col+(hash(gl_FragCoord.xy)-.5)/255.,uAmp.x); // 暗处的渐变很缓，抖一下才不出色带
 float hi=max(col.r,max(col.g,col.b));if(hi>.8)col*=mix(1.,(.8+(1.-exp(-(hi-.8)*1.6))*.17)/hi,uAmp.x);
 o=vec4(col*uDim*al,al)*uAlpha;}`;
  /** 着色器用到才编，K 是封面的料子（几包的料子可以不一样）。撕开以后才露面的那几个，ready() 趁早在后台编好 */
  const recipes = { sheet: (K) => [VS, FOIL(false, K)] };
  const made = {};
  const shader = (name, kind = '') => (made[name + kind] ||= kit.prog(...recipes[name](PACK_COVER[kind])));
  recipes.strip = (K) => [
    `uniform float uSeed;${SHAPE}uniform sampler2D uFr;uniform vec2 uRows;out vec2 vQ;out vec3 vP,vN,vT,vU;
const int NX=${NS},NY=6;
void main(){int c=gl_VertexID/6,k=gl_VertexID%6;ivec2 g=ivec2(c%NX,c/NX)+ivec2(k==1||k==2||k==4?1:0,k==2||k==4||k==5?1:0);
 vec4 C=texelFetch(uFr,ivec2(g.x,0),0);vec3 T=texelFetch(uFr,ivec2(g.x,1),0).xyz,U=texelFetch(uFr,ivec2(g.x,2),0).xyz,N=texelFetch(uFr,ivec2(g.x,3),0).xyz;
 vec2 p=vec2(uTear.x-uTear.y*C.w,mix(uRows.x,uRows.y,float(g.y)/float(NY)));
 vec3 w=C.xyz+U*(p.y-uHalf.y)+N*flare(p/uGeo.z*vec2(uFlip,1.),max(p.y-uHalf.y,0.)/(uGeo.x+1e-6))*uGeo.z;
 vQ=p;vP=w;vN=N;vT=-uTear.y*T;vU=U;gl_Position=vec4(w.xy*uView,0.,1.-w.z/uD);}`,
    FOIL(true, K),
  ];
  /* 背面那张的里子：撕开以后从口子里看得见。银色哑光，越往里越暗；里面有光时从深处亮上来 */
  recipes.inner = () => [
    VS,
    `${WRAP_GL}
${SKY_GL}
${SHAPE}in vec2 vQ;in vec3 vP,vD;out vec4 o;uniform sampler2D uRel;uniform vec4 uGlow;uniform vec2 uMark;uniform float uDim;
void main(){float u=uGeo.z,yt=uGeo.y,deep=(yt-vQ.y)/u,e=.002*u;vec4 rl=texture(uRel,vec2(-vQ.x/uHalf.x,vQ.y/uHalf.y)*.5+.5);
 vec3 a=place(vQ,-1.),ex=place(vQ+vec2(e,0.),-1.)-a+vec3(0.,0.,e*vD.x),ey=place(vQ+vec2(0.,e),-1.)-a+vec3(0.,0.,e*vD.y),V=normalize(vec3(0.,0.,uD)-vP);
 vec2 sl=rl.xy*.5+rl.zw*(.3+uAmp.w);vec3 n=normalize(uR*(normalize(cross(ex,ey))+normalize(ex)*sl.x+normalize(ey)*sl.y));
 float dif=.5+.5*dot(n,LAMP),env=sky(reflect(-V,n),.1),s=uTear.y*(uTear.x-vQ.x),torn=step(0.,s)*step(1e-5,uTear.z);
 vec3 c=vec3(.78,.80,.84)*((.16+.62*dif*dif+.14*env)*exp(-max(deep,0.)*3.)+.03)+uGlow.rgb*uGlow.a*(.12+.55*smoothstep(-.1,.6,deep))*(.7+.3*dif);
 float d=yt+u*(jag(vQ.x/u+7.)*.6+.012)-vQ.y,al=aa(uHalf.x+uLap-abs(vQ.x)-.035*u*uMark.x*max(0.,1.-abs(vQ.y-yt)/(.02*u)))*mix(aa(uHalf.y-vQ.y),aa(d),torn);
 c=mix(c,vec3(.93,.94,.96)*(.5+.5*dif)+uGlow.rgb*uGlow.a*.5,.8*torn*(1.-smoothstep(.3,1.,abs(d)/(u*.007))));
 c+=(hash(gl_FragCoord.xy)-.5)/255.;o=vec4(c*uDim*al,al);}`,
  ];
  /* 口子里漏出来的光：一道往上散开的柔光，只加亮 */
  recipes.glow = () => [
    `uniform vec2 uView;uniform mat3 uR;uniform vec3 uC;uniform vec4 uBox;uniform float uD;out vec2 vQ;
void main(){vec2 g=vec2(gl_VertexID&1,gl_VertexID>>1),p=mix(uBox.xy,uBox.zw,g);vec3 w=uC+uR*vec3(p,0.);vQ=p;gl_Position=vec4(w.xy*uView,0.,1.-w.z/uD);}`,
    `${WRAP_GL}
in vec2 vQ;out vec4 o;uniform vec4 uGlow,uMouth; // uMouth：口子正中、半宽、撕口的高度、u
void main(){vec2 e=(vQ-uMouth.xz)/uMouth.w;float up=max(e.y,0.),half_=uMouth.y/uMouth.w,wide=half_*(.7+.22*up)+.08*up+.02,x=e.x/wide;
 float ray=.8+.4*n1(atan(e.x,e.y+1.2*half_+.3)*9.,uSeed),b=exp(-x*x*1.5)*(exp(-up/.45)*.42+exp(-up/.1)*.22)*smoothstep(-.32,.02,e.y)*ray;
 vec3 c=uGlow.rgb*uGlow.a*b;c+=(hash(gl_FragCoord.xy)-.5)/255.*step(1e-4,b);o=vec4(max(c,0.),0.);}`,
  ];
  const high = kit.target(4, 4, { format: 'rgba16f', filter: 'nearest' });
  const kept = []; // 褶子的图，一种宽高比加一个 seed 一张，留最近用过的三张：桌上几包来回换着画，不用重算
  const blank = kit.tex(1, 1);
  const frames = kit.tex(NS + 1, 4, { format: 'rgba32f', filter: 'nearest' });
  const cells = new Float32Array((NS + 1) * 16);
  let P = null;
  let G = null;
  const world = ([x, y, z], R = P.R) => [R[0] * x + R[3] * y + R[6] * z, R[1] * x + R[4] * y + R[7] * z, R[2] * x + R[5] * y + R[8] * z];
  const spin = (v, k, a) => {
    const [c, s, d] = [Math.cos(a), Math.sin(a), (k[0] * v[0] + k[1] * v[1] + k[2] * v[2]) * (1 - Math.cos(a))];
    return [v[0] * c + (k[1] * v[2] - k[2] * v[1]) * s + k[0] * d, v[1] * c + (k[2] * v[0] - k[0] * v[2]) * s + k[1] * d, v[2] * c + (k[0] * v[1] - k[1] * v[0]) * s + k[2] * d];
  };
  /** 包的正中竖着切一刀：膜上高 y 的一点（世界单位，y ≥ 0）裹好以后在多高、离中间那层多远。和着色器里的 shape() 是同一套算法 */
  const rise = (y) => {
    const { u, h0: h } = G;
    const [cy, L] = [(0.885 * G.hh) / u, (0.115 * G.hh) / u];
    const s = Math.min(y / u - cy, L);
    if (s <= 0) return [y, h * u];
    const th = Math.asin(Math.min(h / (0.9 * L), 0.95));
    const [r, sn, cs] = [0.44 * h, Math.max(Math.sin(th), 1e-4), Math.cos(th)];
    const b = Math.max(h - r * (1 - cs), 0) / sn;
    const a = Math.max(L - r * th - b, 0);
    const t = s * Math.max((r * th + b) / L, 1) - a;
    const f = t <= 0 ? [t + a, 0] : t < r * th ? [a + r * Math.sin(t / r), r * (1 - Math.cos(t / r))] : [a + r * sn + (t - r * th) * cs, r * (1 - cs) + (t - r * th) * sn];
    return [(cy + f[0]) * u + Math.max(y - G.hh, 0), (h - f[1]) * u];
  };
  /** 撕下来的那条是一根带子：从前沿往后一段段接过去，每段在面内抬一点、朝人卷一点、拧一点。
      算好每段的位置和三根轴（顺着、横着、印面朝外），顶点照着摆 */
  const ribbon = () => {
    const { u } = G;
    const L = P.tear * (P.w + 4 * G.m);
    const pad = 2 * G.px;
    const [lift, nip] = [sm(0, 0.7 * u, L), sm(0, 0.25 * u, L)]; // 撕出来的长了才提得起来；刚撕开一点，角上先翘
    const free = sm(0, 0.3, P.gone); // 松开以后自己再卷紧一点
    const bend = lift * mix(-0.42, 0.5, P.pull);
    const [base, tip, twist] = [mix(0.95, 0.8, P.pull) + 0.5 * free, nip * mix(3.0, 6.5, P.pull) * (1 + 0.4 * free), mix(0.55, -0.35, P.pull)];
    let [T, U, N, C] = [[-P.dir, 0, 0], [0, 1, 0], [0, 0, 1], [G.front, rise(G.hh)[0], 0]]; // prettier-ignore
    const turn = (a, b, t) => [a.map((v, i) => v * Math.cos(t) + b[i] * Math.sin(t)), b.map((v, i) => v * Math.cos(t) - a[i] * Math.sin(t))];
    const put = (i, s, c) => {
      cells.set([...c, s], i * 4);
      [T, U, N].forEach((v, k) => cells.set([...v, 0], ((k + 1) * (NS + 1) + i) * 4));
    };
    put(0, -pad, C.map((v, i) => v - T[i] * pad)); // prettier-ignore
    const ds = L / (NS - 2) / 2;
    for (let i = 1; i < NS; i++) {
      put(i, (i - 1) * ds * 2, C);
      for (let k = 0; k < 2 && i < NS - 1; k++) {
        const s = (i - 1) * ds * 2 + (k + 0.5) * ds;
        const ease = sm(0, 0.35 * u, s);
        [T, U] = turn(T, U, s < 0.7 * u ? bend * (Math.PI / (1.4 * u)) * Math.sin((Math.PI * s) / (0.7 * u)) * ds : 0);
        [T, N] = turn(T, N, ((ease * (base + tip * Math.exp(-(L - s) / (0.32 * u)) + 0.5 * Math.sin((s / u) * 4.3 + G.seed))) / u) * ds);
        [U, N] = turn(U, N, ((twist * ease) / u) * Math.exp(-s / (1.5 * u)) * ds);
        C = C.map((v, j) => v + T[j] * ds);
      }
    }
    put(NS, L + pad, C.map((v, i) => v + T[i] * pad)); // prettier-ignore
    // 摆到世界里。飞走：绕着自己的长轴翻、在面内转，被带出去再往下掉
    const g = P.gone;
    const mid = (NS >> 1) * 4;
    const [axis, heart] = [world(cells.slice((NS + 1) * 4 + mid, (NS + 1) * 4 + mid + 3)), world(cells.slice(mid, mid + 3))];
    const fly = [P.dir * (0.1 * g + 0.5 * g * g) * (0.5 + u), (0.5 * g - 1.9 * g * g) * (0.4 + u), 0.35 * g * u];
    for (let i = 0; i <= NS; i++)
      for (let k = 0; k < 4; k++) {
        const at = (k * (NS + 1) + i) * 4;
        let v = world(cells.subarray(at, at + 3));
        if (!k) v = v.map((x, j) => x - heart[j]);
        if (g > 0) v = spin(spin(v, axis, P.dir * 6.5 * g * (2 - g)), [0.3, 0.2, 0.93], -P.dir * 2.6 * g);
        if (!k) v = [P.x + heart[0] + v[0] + fly[0], P.y + heart[1] + v[1] + fly[1], P.z + heart[2] + v[2] + fly[2]];
        cells.set(v, at);
      }
    frames.put(cells);
  };
  /** 褶子的图：没有就现算一张，画到自己的离屏图上，画完把帧缓冲、视口、混合原样还回去 */
  const relief = (B, seed) => {
    const key = `${(B[0] / B[1]).toFixed(3)} ${seed}`;
    let at = kept.findIndex((k) => k.key === key);
    if (at < 0) {
      const k = (kit.low ? 900 : 1300) / Math.max(...B);
      const size = [Math.round(B[0] * k), Math.round(B[1] * k)];
      const [fb, box, mixing] = [gl.getParameter(gl.FRAMEBUFFER_BINDING), gl.getParameter(gl.VIEWPORT), gl.isEnabled(gl.BLEND)]; // 建离屏图也会动帧缓冲，所以先记
      const to = kept.length < 3 ? kit.target(4, 4, { format: 'rgba16f' }) : kept.pop().to;
      at = kept.push({ key, to }) - 1;
      gl.disable(gl.BLEND);
      high.size(...size).bind();
      RELIEF.full({ uSize: size, uB: B, uSeed: seed, uPart: 0, uH: to }); // 这一遍用不上 uH，也得给它别的图：它要是还挂着正在画的 high，浏览器就整遍不画，褶子全没了
      to.size(...size).bind();
      RELIEF.full({ uSize: size, uB: B, uSeed: seed, uPart: 1, uH: high });
      high.size(4, 4);
      if (mixing) gl.enable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.viewport(...box);
    }
    kept.unshift(...kept.splice(at, 1));
    return kept[0].to;
  };
  const FONT = 'system-ui,-apple-system,"PingFang SC","Hiragino Sans GB","Noto Sans CJK SC","Microsoft YaHei",sans-serif';
  /** 用画布写字，当贴图用。颜色先乘上透明度：字缩小了边上不发黑 */
  const paper = (w, h, draw) => {
    const cv = Object.assign(document.createElement('canvas'), { width: Math.ceil(w), height: Math.ceil(h) });
    draw(cv.getContext('2d'));
    const T = kit.tex(cv.width, cv.height, { filter: 'mip' });
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    T.put(cv).mips();
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    return T;
  };
  /** 一行白字，字高 px */
  const words = (line, px) => {
    const font = `600 ${px}px ${FONT}`;
    const wide = Object.assign(document.createElement('canvas').getContext('2d'), { font }).measureText(line).width + px;
    return paper(wide, px * 1.5, (c) => (Object.assign(c, { font, textAlign: 'center', textBaseline: 'middle', fillStyle: '#fff' }), c.fillText(line, c.canvas.width / 2, c.canvas.height / 2)));
  };
  const common = () => ({
    uHalf: [G.hw, G.hh], uView: [(2 * kit.H) / kit.W, 2], uD: D, uR: P.R, uC: [P.x, P.y, P.z], uSeed: G.seed, uFlip: P.flip ? -1 : 1, uRel: G.rel || blank, uArt: P.art || blank,
    uGeo: [G.c * G.crimp, G.yt, G.u, G.px], uAmp: [G.foil, G.h1, G.crease, G.crumple], uBody: [G.h0, G.hard, G.air, G.wave], uFin: G.fin, uLap: G.lap, uCards: P.cards,
    uTear: [G.front, P.dir, P.tear, G.crimp], uOpen: [P.open, 1.5 * G.u, G.dip], uGlow: [...P.glow, P.light], uMark: [G.mark, G.pluck], uTeeth: G.teeth, uCrop: P.crop,
    uInk: blank, uTag: blank, uTagAt: [0, 0, 0, 0], uBar: [0, 0, 0, 0], uCode: 0, uAlpha: 1, uDim: P.dim, uSky: sky,
    ...(P.cover && { uSeal: P.seal, uTime: P.time + P.cover.turn, uForm: P.cover.form, uRule: P.cover.rule, uRelief: P.cover.relief, uPlate: [...P.cover.E, P.cover.lines], uTone: P.cover.tones }),
  }); // prettier-ignore
  const blend = () => (gl.enable(gl.BLEND), gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA), gl.bindVertexArray(null));
  /** 画一张膜。side：1 正面那张，-1 背面那张；inner 看的是它的里子；top 只画上半截。背对着人的三角形不画，上下两头先画离得远的 */
  const sheet = (prog, side, values, { inner = false, top = false } = {}) => {
    blend();
    if (!(P.wrap > 0)) return prog.set({ ...common(), ...values, uSide: side }), gl.drawArrays(gl.TRIANGLES, 0, 6); // 平着的时候只用一块：四个角都落在整像素上，才和原画一个像素不差
    const [nx, ny] = MESH[P.far ? 'far' : 'near'];
    const [cols, rows] = [2 * nx.reduce((a, b) => a + b), 2 * ny.reduce((a, b) => a + b)];
    const up = P.R[5] < 0 ? -1 : 1;
    gl.enable(gl.CULL_FACE);
    gl.frontFace(side * up > 0 !== inner ? gl.CCW : gl.CW);
    prog.set({ ...common(), ...values, uSide: side, uRows: up, uNx: nx, uNy: ny });
    gl.drawArrays(gl.TRIANGLES, top && up > 0 ? (rows / 2) * cols * 6 : 0, (top ? rows / 2 : rows) * cols * 6);
    gl.disable(gl.CULL_FACE);
    gl.frontFace(gl.CCW);
  };
  /** 里面 n 张时整包有多厚，单位是包身短边的一半 */
  const thick = (n) => 0.012 + 0.0155 * n;
  return {
    thick,
    sky, // 照在包上的那间摄影棚，红包也用它
    /** 印在包上的字：正面底下一行小字，背面的稀有度表。name 包名，没有就印 mark（一个 logo，cover.js 里那种），count 几张，rows 从低到高的 [码, 名字, 工艺]，foot 最底下一行，label 印在拆包台上的那行字，pen 背面的字什么颜色（[r, g, b]，0..1；包是浅的就用深的），
        plain 只印 logo 和张数（红包背面）。返回的东西 set 时用 ink 传进来，用完 drop() */
    ink({ name, mark, count, rows, foot, label, pen = [0.957, 0.945, 0.918], plain = false }) {
      const line = `${count} 张 · ${count} CARD${count > 1 ? 'S' : ''}`;
      const rgb = (c, a = 1) => `rgba(${c.map((v) => Math.round(255 * v))},${a})`;
      const [INK, DIM, dark] = [rgb(pen), rgb(pen, 0.72), pen[1] < 0.5];
      const backs = {}; // 背面照包的宽高比排版，一种比例一张
      let [tag, sign] = [null, null];
      let code = 0;
      for (const ch of name + count) code = (code * 31 + ch.codePointAt(0)) % 9973;
      return {
        code,
        tag: () => (tag ||= words(line, kit.low ? 24 : 36)),
        /** 印在拆包台上的那行字，正好 px 高 */
        sign(px) {
          if (sign?.px !== px) sign?.drop(), (sign = Object.assign(words(label, px), { px }));
          return sign;
        },
        /** B：包身的半宽、半高（单位 u）。左边一栏是名字、张数、条形码和小字，右边一栏是稀有度表，中间让开那道封边。坐标是从背后看过去的，y 向上，写字的 y 是基线 */
        back(B) {
          const key = (B[0] / B[1]).toFixed(3);
          if (backs[key]) return backs[key];
          const S = (kit.low ? 768 : 1536) / (2 * Math.max(...B));
          const [cx, cy] = [0.885 * B[0], 0.885 * B[1]];
          const [wide, left, right, top, bottom] = [Math.min(cx - 0.23, 0.86), 0.1 - cx, 0.13, cy - 0.12, 0.12 - cy];
          const bar = [left + 0.03, 0, Math.min(wide, 0.5) - 0.06, 0.11];
          const tex = paper(2 * B[0] * S, 2 * B[1] * S, (c) => {
            if (plain) {
              // 红包背面：偏下一个小 logo，底下一行小字
              const w = Math.min(0.3, (0.3 * mark.w) / mark.h);
              const y = B[1] * 1.42 * S;
              mark.fill(c, (B[0] - w / 2) * S, y, w * S, INK);
              c.font = `500 ${0.052 * S}px ${FONT}`;
              c.textAlign = 'center';
              c.fillStyle = INK;
              c.fillText(name || line, B[0] * S, y + ((w * mark.h) / mark.w + 0.13) * S);
              return;
            }
            const type = (size, bold) => (c.font = `${bold ? 700 : 500} ${size * S}px ${FONT}`);
            const say = (s, x, y, color) => ((c.fillStyle = color), c.fillText(s, (x + B[0]) * S, (B[1] - y) * S));
            const box = (x, y, w, h, color) => ((c.fillStyle = color), c.fillRect((x + B[0]) * S, (B[1] - y - h) * S, w * S, h * S));
            /** 一段话折成几行：中文逐字折，英文按词，标点不放行首 */
            const lines = (s, max) => {
              const out = [''];
              for (const word of String(s).match(/[\u2e80-\uffff]|[^\s\u2e80-\uffff]+|\s+/g) || []) {
                if (c.measureText(out[out.length - 1] + word).width > max * S && out[out.length - 1].trim() && !/^[，。、；：！？）》」·.,;:!?)]/.test(word)) out.push('');
                if (out[out.length - 1] || word.trim()) out[out.length - 1] += word;
              }
              return out;
            };
            // 左上：包名，放不下就缩小、折行；一道短线；张数
            let y = top;
            if (name) {
              let [size, title] = [0.125, []];
              do title = (type((size *= 0.92), true), lines(name, wide));
              while (title.length > 2 && size > 0.075);
              y -= size * 0.8;
              for (const s of title.slice(0, 3)) say(s, left, y, INK), (y -= size * 1.2);
              y += size * 1.2 - 0.07;
            } else {
              const w = Math.min(wide, 0.5, (0.24 * mark.w) / mark.h);
              mark.fill(c, (left + B[0]) * S, (B[1] - top) * S, w * S, INK);
              y -= (w * mark.h) / mark.w + 0.07;
            }
            box(left, y, 0.15, 0.008, INK);
            type(0.05), say(line, left, y - 0.09, DIM);
            // 左下：最底下的小字，上面是条形码的白底和数字（码条在着色器里画，放多大都是利的）
            type(0.033);
            const small = lines(foot || '', wide).slice(0, 4);
            small.forEach((s, i) => say(s, left, bottom + (small.length - 1 - i) * 0.044, DIM));
            bar[1] = bottom + small.length * 0.044 + 0.1;
            box(bar[0] - 0.03, bar[1] - 0.06, bar[2] + 0.06, bar[3] + 0.085, '#f1efe9');
            c.textAlign = 'center';
            say(String(code * 7919 + 4006381333931).slice(0, 13).split('').join(' '), bar[0] + bar[2] / 2, bar[1] - 0.04, '#15151a');
            c.textAlign = 'left';
            // 右边：稀有度表，一级一行：码用那一级的光的颜色，名字，下面一行小字是工艺
            const step = Math.min(0.21, (top - bottom) / Math.max(rows.length, 1));
            type(0.062, true);
            const tab = Math.max(0, ...rows.map((r) => c.measureText(r[0]).width / S)) + 0.045;
            rows.forEach(([mark, title, craft], i) => {
              const y = top - 0.055 - i * step;
              const tier = PACK_TIER[mark] || { hue: [1, 1, 1] };
              let color = dark && Math.min(...tier.hue) > 0.8 ? INK : rgb(tier.hue.map((v) => (dark ? v * 0.6 : v * 0.92 + 0.08)));
              if (tier.holo) {
                color = c.createLinearGradient((right + B[0]) * S, 0, (right + tab + B[0]) * S, 0);
                (dark ? ['#c2305a', '#b06a00', '#0f8a52', '#1668c4', '#7a3fd0'] : ['#ff7a9c', '#ffd36a', '#7df0b0', '#6cc4ff', '#c79bff']).forEach((v, k) => color.addColorStop(k / 4, v));
              }
              type(0.062, true), say(mark, right, y, color);
              type(0.05), say(title, right + tab, y, INK);
              type(0.034), lines(craft, wide - tab).slice(0, 2).forEach((s, k) => say(s, right + tab, y - 0.052 - k * 0.044, DIM));
              if (i) box(right, y + 0.082, wide, 0.0035, rgb(pen, 0.16));
            });
          });
          return (backs[key] = { tex, bar });
        },
        drop() {
          tag?.drop(), sign?.drop();
          for (const k in backs) backs[k].tex.drop();
        },
      };
    },
    /** 这一帧的样子。art：印在包上的画（贴图）；crop 印画的哪一块（[左, 上, 宽, 高]，画里的比例）；x y z R 摆在哪、怎么转；w h 包身的宽高（世界单位）；
        cards 里面几张，决定多厚；full 0..1 那叠卡还在里面几成，空了就瘪下去；flip 褶子左右反过来，同一个模子的两包看着不一样；ink 印的字；far 在桌上缩小了看，网格可以少一些；
        seed 换一套褶子（不写就用建的时候给的）；wrap 0 就是平平一张画，1 是裹好的包；tear 0..1 撕到哪了；dir 1 从左往右撕，-1 反过来；
        pull 0..1 撕开的那一段被手提起来多少，松手就耷拉下去；gone 0..1 撕下来的那条飞走了几成；open 0..1 口子张多大；light 0..1 口子里漏出多少光，glow 它的颜色；dim 整个亮几成 */
    set(p) {
      P = { x: 0, y: 0, z: 0, crop: [0, 0, 1, 1], cards: 5, full: 1, flip: false, ink: null, far: false, seed, wrap: 1, tear: 0, dir: 1, pull: 0, gone: 0, open: 0, light: 0, glow: [1, 0.95, 0.85], dim: 1, cover: null, seal: 1, time: 0, ...p };
      const short = Math.min(P.w, P.h);
      const [u, t, m, T, n] = [short / 2, P.wrap, P.wrap > 0 ? 2 / kit.H : 0, thick(P.cards), Math.max(1, Math.round(P.cards))];
      const yt = P.h / 2 - 0.045 * u;
      const hard = sm(0.025, 0.085, T); // 一两张撑不住膜：棱是缓的，膜是松的
      const g = sm(0.3, 0.92, t) * n;
      const grow = mix(g / n, (Math.floor(g) + sm(0, 0.6, g % 1)) / n, 0.6); // 卡叠是一张一张顶出来的
      // 先变成一张绷紧的膜、封口压出来，再从里面顶出卡叠的棱和侧壁，折痕最后收紧
      G = {
        u, px: 1 / kit.H, m, hw: P.w / 2, hh: P.h / 2, seed: P.seed, c: 0.07 * short, yt, teeth: Math.round((17 * P.w) / short), front: P.dir * (P.tear - 0.5) * (P.w + 4 * m), // 两头各多出两个像素：撕完了边上不留一丝
        foil: sm(0, 0.24, t), crimp: sm(0.02, 0.42, t), h0: (T / 2) * grow * P.full, h1: T / 2, hard, lap: sm(0, 0.004, (T / 2) * grow * P.full) / kit.H, air: 0.012 * sm(0.5, 1, t) * P.full,
        wave: mix(0.0022, 0.015, 1 - hard) * sm(0.15, 0.6, t) + 0.028 * (1 - P.full) * sm(0.3, 1, t), fin: 0.03 * sm(0.3, 0.8, t),
        crease: sm(0.5, 1, t) * mix(0.45, 1, hard) * mix(0.6, 1, P.full), crumple: (1 - P.full) * sm(0.3, 0.8, t),
        mark: sm(0.6, 0.92, t), pluck: sm(0, 0.05, P.tear) * (1 - sm(0.92, 1, P.tear)), dip: yt - 0.885 * (P.h / 2) + 0.07 * u,
      }; // prettier-ignore
      G.rel = P.wrap > 0 ? relief([P.w / short, P.h / short], P.seed) : null;
    },
    /** 封口线上的一点（世界坐标）：t 从左 0 到右 1。外面拿它把手指对到撕到哪了 */
    seam(t) {
      const [y, z] = rise(G.yt);
      const v = world([(t - 0.5) * P.w, y, z]);
      return [P.x + v[0], P.y + v[1], P.z + v[2]];
    },
    /** seen：背面朝不朝着人。不朝着就只露两条侧壁，不用备印的字 */
    back(seen = true) {
      if (!(P.wrap > 0)) return;
      const print = seen && P.ink?.back([G.hw / G.u, G.hh / G.u]);
      if (P.tear > 0) sheet(shader('inner'), -1, {}, { inner: true, top: true });
      sheet(shader('sheet', P.cover?.kind), -1, { uMode: 3, ...(print && { uInk: print.tex, uBar: print.bar, uCode: P.ink.code }) });
      const lit = P.light * sm(0, 0.25, P.tear);
      if (!(lit > 0)) return;
      const [a, b] = [-P.dir * G.hw, G.front];
      shader('glow').set({ uView: [(2 * kit.H) / kit.W, 2], uD: D, uR: P.R, uC: [P.x, P.y, P.z], uSeed: G.seed, uGlow: [...P.glow, lit], uMouth: [(a + b) / 2, Math.abs(b - a) / 2, G.yt, G.u], uBox: [-G.hw - 2.5 * G.u, G.yt - 0.35 * G.u, G.hw + 2.5 * G.u, G.yt + 3.2 * G.u] });
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    front() {
      const tag = !P.cover && !P.far && P.ink?.tag();
      const tall = 0.024 * G.u;
      sheet(shader('sheet', P.cover?.kind), 1, { uMode: 0, ...(tag && { uTag: tag, uTagAt: [0, 0.075 * G.u - 0.885 * G.hh, (tall * tag.w) / tag.h, tall] }) });
    },
    /** 没撕的整包，从哪边看都对：正面、侧面、背面。先画背对着人的那张（它只露出侧壁和斜面的一条边） */
    whole() {
      const out = world([0, 0, 1]);
      if (out[2] * (D - P.z) > out[0] * P.x + out[1] * P.y) this.back(false), this.front();
      else this.front(), this.back();
    },
    /** 趁早备好转过去、撕开以后才露面的几样（背面的字、撕下来的条、里子、漏出来的光）：后台编好，再在一张看不见的小图上画一遍，真撕的那一下才不顿。look 同 set() */
    async ready(look) {
      const kind = look.cover?.kind || '';
      const need = [['sheet', kind], ['strip', kind], ['inner', ''], ['glow', '']]; // prettier-ignore
      await Promise.all(need.map(async ([name, k]) => made[name + k] || (made[name + k] = await kit.progSoon(...recipes[name](PACK_COVER[k])))));
      const [was, fb, box] = [[P, G], gl.getParameter(gl.FRAMEBUFFER_BINDING), gl.getParameter(gl.VIEWPORT)];
      const T = kit.target(16, 16, { depth: true }).bind(); // 带着深度，和正式的那张一样，见 foil.js 的 rehearse
      this.set({ ...look, wrap: 1, tear: 0.5, pull: 0.5, open: 0.5, light: 0.5 });
      this.back(), this.front(), this.strip();
      T.t.drop();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.viewport(...box);
      [P, G] = was;
    },
    strip() {
      if (!(P.tear > 0) || P.gone >= 1) return;
      ribbon();
      blend();
      const strip = shader('strip', P.cover?.kind);
      strip.set({ ...common(), uFr: frames, uRows: [G.yt - 0.05 * G.u - G.m, G.hh + G.c + G.m], uAlpha: 1 - sm(0.72, 1, P.gone), uSide: 1 });
      for (const uMode of [1, 2]) strip.set({ uMode }), gl.drawArrays(gl.TRIANGLES, 0, NS * 6 * 6);
    },
  };
};
