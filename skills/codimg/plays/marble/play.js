/* 湿拓。每个动作（梳子走一趟、一滴颜料、针拉一小段）记成一个 op，幅度 0..1，0 就是没做过。
   屏幕上每个像素从最新的 op 往回追，追到它原来在画里的哪一点，再去那一点取色。画从来没有被改过，
   所以把幅度按倒序收回 0，就精确地回到原画。
   坐标：水面坐标 = 以画的中心为原点、画的长边为 1，y 向下 */
codimgStage(async (kit) => {
  const { gl, spec, clamp, ease, mix } = kit;
  const count = kit.pics.length;
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const bright = (pic) => (([r, g, b]) => r * 0.3 + g * 0.6 + b * 0.1 > 0.59)(rgb(pic.bg));
  const CAP = kit.low ? 480 : 1200; // op 最多这么多，再多就把最老的合成一张底图
  const FOLD = kit.low ? 160 : 400; // 每次合掉几个
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  const COMB = 1;
  const PEN = 2;
  const DROP = 3;
  const RING = 4;
  const TWIST = 5;

  /* ── 着色器 ── */
  // 映射贴图存的是「这一点的颜料原来在哪」。一个半精度数不够准，拆成粗、细两个存；取出来再合，所以只能逐格取、自己插值
  const MAPS = `
vec2 whole(sampler2D t,ivec2 i){vec4 c=texelFetch(t,clamp(i,ivec2(0),textureSize(t,0)-1),0);return c.xy+c.zw;}
vec4 halves(vec2 q){vec2 h=round(q*128.)/128.;return vec4(h,q-h);}
// 双三次（经过每个格点）：正好落在格子中心时，取出来一丝不差
vec2 cubic(sampler2D t,vec2 at){vec2 p=at-.5,b=floor(p),f=p-b;ivec2 i=ivec2(b);
 vec4 X=vec4(((-.5*f.x+1.)*f.x-.5)*f.x,(1.5*f.x-2.5)*f.x*f.x+1.,((-1.5*f.x+2.)*f.x+.5)*f.x,(.5*f.x-.5)*f.x*f.x);
 vec4 Y=vec4(((-.5*f.y+1.)*f.y-.5)*f.y,(1.5*f.y-2.5)*f.y*f.y+1.,((-1.5*f.y+2.)*f.y+.5)*f.y,(.5*f.y-.5)*f.y*f.y);
 vec2 s=vec2(0.);
 for(int y=0;y<4;y++){vec2 r=whole(t,i+ivec2(-1,y-1))*X.x+whole(t,i+ivec2(0,y-1))*X.y+whole(t,i+ivec2(1,y-1))*X.z+whole(t,i+ivec2(2,y-1))*X.w;s+=r*Y[y];}
 return s;}`;
  const TRACE = kit.prog(
    null,
    `layout(location=0) out vec4 oMap;layout(location=1) out vec4 oInk;
uniform sampler2D uOps,uBase,uBaseInk,uPast,uPastInk,uDeep,uDeepInk,uWave;
uniform vec4 uAt,uBaseAt,uPastAt,uDeepAt; // 画中心 xy、长边几个像素、一格几个画布像素
uniform vec2 uCanvas;uniform int uTop,uLow,uLast;uniform float uDeepOn,uBend,uFade;
${MAPS}
const float PI=3.14159265;
vec4 ink;float left; // 四种颜料各盖了多少，还剩多少没盖住
void undo(int i,inout vec2 q){
 vec4 A=texelFetch(uOps,ivec2(0,i),0);int kind=int(A.x);float a=A.y;if(a<=0.)return;
 vec4 B=texelFetch(uOps,ivec2(1,i),0),C=kind==${PEN}?vec4(0.):texelFetch(uOps,ivec2(2,i),0);vec2 c=A.zw;
 if(kind==${COMB}){
  vec4 D=texelFetch(uOps,ivec2(3,i),0);
  vec2 M=B.xy,N=vec2(-M.y,M.x);float u=dot(q,M),n=dot(q,N)-D.x*sin(D.y*u+D.z);
  float s=sin(PI*(n-C.y)/C.x),d=C.x/PI*sqrt(s*s+.0016);
  float e=clamp((C.z-u)/C.w+.4,0.,1.);e=e*e*(3.-2.*e);
  u-=B.z*a*e*B.w/(d+B.w);
  q=M*u+N*(n+D.x*sin(D.y*u+D.z));
 }else if(kind==${PEN}){
  float L=B.z*a,k=1./B.w;vec2 M=B.xy,N=vec2(-M.y,M.x);
  vec2 x=vec2(dot(q-c,M),dot(q-c,N))*k;float far=dot(x,x);if(far>64.)return; // 八个 λ 以外几乎不动：平滑地收到零，不用算
  float g=1./(1.+far);L*=1.-smoothstep(25.,64.,far);
  vec2 h=x-.5*L*k*g*g*vec2(1.+x.x*x.x-x.y*x.y,2.*x.x*x.y);g=1./(1.+dot(h,h));
  vec2 v=g*g*vec2(1.+h.x*h.x-h.y*h.y,2.*h.x*h.y);
  q-=L*(M*v.x+N*v.y);
 }else if(kind==${DROP}){
  vec2 r=q-c;float dd=max(dot(r,r),1e-12),R=B.z,k=R*R/dd,d=sqrt(dd),w=max(fwidth(d),1e-6); // 幅度已经乘进半径里了
  float f=left*clamp(.5-(d-R)/w,0.,1.)*min(1.,R/w);
  ink+=f*C;left-=f;
  q=c+r*sqrt(max(0.,1.-k));
 }else{
  vec2 r=q-c;float d=length(r),t;
  if(kind==${RING})t=B.z*a*B.w/(abs(d-C.x)+B.w)*d/(d*d+.0004);
  else t=B.z*a*exp(-d*d/(B.w*B.w));
  float s=sin(t),k=cos(t);q=c+vec2(k*r.x+s*r.y,k*r.y-s*r.x);
 }}
void sea(inout vec2 q){ // 最底下：忘掉了步骤的那一层
 if(uDeepOn<=0.)return;
 vec2 at=(q*uDeepAt.z+uDeepAt.xy)/uDeepAt.w,size=vec2(textureSize(uDeep,0)),in_=clamp(at,vec2(1.),size-1.);
 vec4 k=textureLod(uDeepInk,in_/size,0.)*uDeepOn;
 ink+=left*k;left*=1.-dot(k,vec4(1.));
 q=mix(q,cubic(uDeep,in_)+(at-in_)*uDeepAt.w/uDeepAt.z,uDeepOn);}
/** 从第 top 个追到第 low 个。针的动作管得不远，八个一组，离得远就整组跳过 */
void walk(int top,int low,inout vec2 q){
 int i=top-1;
 for(;i>=low&&(i&7)!=7;i--)undo(i,q);
 for(;i-7>=low;i-=8){
  vec4 G=texelFetch(uOps,ivec2(4,i>>3),0);vec2 d=q-G.xy;
  if(dot(d,d)<=G.z)for(int j=0;j<8;j++)undo(i-j,q);}
 for(;i>=low;i--)undo(i,q);}
/** 从第 top 个追到底：前 low 个有现成的底图，直接查 */
void down(int top,int low,sampler2D map,sampler2D inks,vec4 At,inout vec2 q){
 walk(top,low,q);
 if(low==0){sea(q);return;}
 vec2 at=(q*At.z+At.xy)/At.w,size=vec2(textureSize(map,0));
 vec2 gx=dFdx(at)/size,gy=dFdy(at)/size;
 if(all(greaterThan(at,vec2(2.)))&&all(lessThan(at,size-2.))){
  vec4 k=textureGrad(inks,at/size,gx,gy);
  ink+=left*k;left*=1.-min(1.,dot(k,vec4(1.)));q=cubic(map,at);
 }else{walk(low,0,q);sea(q);}} // 追到窗口外面去了：底图里没有，老老实实一步步追
void main(){
 vec2 px=gl_FragCoord.xy*uAt.w,q=(px-uAt.xy)/uAt.z;
 if(uBend>0.)q+=texture(uWave,px/uCanvas).xy*uBend;
 ink=vec4(0.);left=1.;
 if(uFade<=0.)down(uTop,uLow,uBase,uBaseInk,uBaseAt,q);
 else{ // 刚换了底图：新旧两条路差不到一个像素，混着走几帧，看不出换过
  int m=max(uLow,uLast);
  walk(uTop,m,q);
  vec2 q0=q;vec4 k0=ink;float l0=left;
  down(m,uLast,uPast,uPastInk,uPastAt,q);
  vec2 q1=q;vec4 k1=ink;q=q0;ink=k0;left=l0;
  down(m,uLow,uBase,uBaseInk,uBaseAt,q);
  q=mix(q,q1,uFade);ink=mix(ink,k1,uFade);}
 oMap=halves(q);oInk=ink;}`,
  );
  const PICK = aniso
    ? 'vec4 pick(sampler2D t,vec2 u,vec2 x,vec2 y){return textureGrad(t,u,x,y);}'
    : `vec4 pick(sampler2D t,vec2 u,vec2 x,vec2 y){ // 没有各向异性过滤：沿最长的方向自己取八次
 if(dot(x,x)<dot(y,y)){vec2 s=x;x=y;y=s;}
 vec2 m=x/8.;if(dot(m,m)<dot(y,y))m=x*min(1.,length(y)/max(length(x),1e-9));
 vec4 s=vec4(0.);for(int i=0;i<8;i++)s+=textureGrad(t,u+x*((float(i)+.5)/8.-.5),m,y);return s/8.;}`;
  const LOOK = kit.prog(
    null,
    `out vec4 o;
uniform sampler2D uMap,uInk,uFlatA,uRichA,uFlatB,uRichB;
uniform vec4 uAt,uBoxA,uBoxB;uniform vec2 uCanvas,uHeart;uniform vec3 uBgA,uBgB;uniform vec3 uInksA[4],uInksB[4];
uniform vec2 uRich;uniform float uFront,uFine,uNear;uniform int uWho,uExact;
${MAPS}
${PICK}
vec2 uSnap; // 一个像素里取几次时，静止的地方都取像素正中那一点
vec4 paint(sampler2D flat_,sampler2D rich,float has,vec4 box,vec2 at,vec2 gx,vec2 gy,float still){
 vec2 u=(at-box.xy)/box.zw,x=gx/box.zw,y=gy/box.zw;
 vec4 c=vec4(0.);
 if(has<1.)c=pick(flat_,u,x,y);
 if(has>0.)c=mix(c,pick(rich,u,x,y),has);
 if(still>0.)c=mix(c,textureLod(flat_,u+uSnap/box.zw,0.),still); // 几乎没动的地方用和静止时同一张贴图，起步那一下才接得上
 vec2 e=clamp(min(u,1.-u)/max(vec2(length(vec2(x.x,y.x)),length(vec2(x.y,y.y))),vec2(1e-7))+.5,0.,1.);
 return c*e.x*e.y;}
vec4 lay(vec4 c,vec3 inks[4],vec4 k,vec3 bg){
 float n=min(1.,dot(k,vec4(1.)));
 vec4 s=vec4(inks[0]*k.x+inks[1]*k.y+inks[2]*k.z+inks[3]*k.w,n)+c*(1.-n);
 return vec4(s.rgb+bg*(1.-s.a),s.a);}
vec4 four(sampler2D f,sampler2D r,float has,vec4 box,vec2 at,vec2 R,vec2 L,vec2 D,vec2 U,float still,float bent){
 if(bent<=0.)return paint(f,r,has,box,at,(R-L)*.5,(D-U)*.5,still);
 // 颜料在这一格里折了个弯：四个角各按自己那边的走向取，再平均。只取一次的话，折线上会出现一截一截的虚线
 vec4 s=vec4(0.);
 for(int i=0;i<4;i++){vec2 x=(i&1)==0?R:L,y=i<2?D:U;s+=paint(f,r,has,box,at+(x+y)*.25*bent,x*.5*bent,y*.5*bent,0.);}
 return s*.25;}
void main(){
 vec2 px=gl_FragCoord.xy/uFine;ivec2 i=ivec2(gl_FragCoord.xy);float z=1./uAt.w;vec2 m;vec4 k;uSnap=floor(px)+.5-px;
 if(uExact==1){m=whole(uMap,i);k=texelFetch(uInk,i,0);}
 else{m=cubic(uMap,px*z);k=texture(uInk,px/uCanvas);i=ivec2(px*z);}
 vec2 c=whole(uMap,i);float g=uExact==1?uAt.z:uAt.z*z/uFine;
 vec2 R=(whole(uMap,i+ivec2(1,0))-c)*g,L=(whole(uMap,i-ivec2(1,0))-c)*g,D=(whole(uMap,i+ivec2(0,1))-c)*g,U=(whole(uMap,i-ivec2(0,1))-c)*g;
 // 弯得越急，取的范围越宽：一格里挤着好几根丝的地方，该是一片匀净的细纹，不是一串点
 float curl=length(R+L)+length(D+U),bent=curl>.6?1.+smoothstep(4.,24.,curl):0.;
 vec2 at=m*uAt.z+uAt.xy;
 float still=uNear*(1.-smoothstep(0.,1.2,length(at-px)));
 // 换画：从焦点荡开。先后既看它在水面的哪里，也看这缕颜料本来在哪，所以是一丝一丝地换，不是一条整齐的边
 float t=0.;
 if(uWho==2){vec2 s=(px-uAt.xy)/uAt.z;float r=mix(length(s-uHeart),length(m-uHeart),.4)+.03*sin(m.x*41.)*sin(m.y*37.);t=smoothstep(0.,.16,uFront-r);}
 vec4 a=vec4(0.),b=vec4(0.);
 if(uWho==0||t<1.)a=lay(four(uFlatA,uRichA,uRich.x,uBoxA,at,R,L,D,U,still,bent),uInksA,k,uBgA);
 if(t>0.)b=lay(four(uFlatB,uRichB,uRich.y,uBoxB,at,R,L,D,U,still,bent),uInksB,k,uBgB);
 o=vec4(mix(a,b,t).rgb,smoothstep(5.,26.,curl));}`,
  );
  // 水面：一圈圈的波、缓缓的涌。存坡度和高度，四分之一大小就够
  const RINGS = 14;
  const WAVES = kit.prog(
    null,
    `in vec2 v;out vec4 o;uniform vec4 uAt,uRings[${RINGS}];uniform vec2 uCanvas;uniform float uTime,uWet;uniform vec4 uLane[2];uniform float uSpan[2];
void main(){vec2 p=(gl_FragCoord.xy*4.-uAt.xy)/uAt.z;vec2 g=vec2(0.);float h=0.;
 for(int i=0;i<${RINGS};i++){vec4 R=uRings[i];if(R.w<=0.)continue;
  vec2 d=p-R.xy;float r=length(d)+1e-4,x=r-R.z*.2,w=.028+R.z*.03,e=R.w*exp(-x*x/(w*w))*min(1.,R.z*8.)*exp(-R.z*1.5)/(1.+r*3.)*smoothstep(0.,.02,r),K=150./(1.+R.z*1.2);
  h+=e*cos(K*x);g-=e*(sin(K*x)+2.*x/(w*w*K)*cos(K*x))*d/r;}
 for(int i=0;i<2;i++){vec4 L=uLane[i];if(L.w<=0.)continue; // 梳子前后的一排细浪
  float x=dot(p,L.xy)-L.z,y=max(abs(dot(p,vec2(-L.y,L.x)))-uSpan[i],0.)*14.,e=L.w*exp(-abs(x)*22.-y*y);h+=e*.6*cos(x*170.);g-=e*.6*sin(x*170.)*L.xy;}
 for(int i=0;i<4;i++){float f=float(i),a=f*1.9+.6,K=5.+f*4.3;vec2 k=vec2(cos(a),sin(a));float t=dot(p,k)*K+uTime*(.55+f*.17)+f*2.+.9*sin(dot(p,k.yx)*3.1+uTime*.21);
  h+=uWet*.16*sin(t);g+=uWet*.2*cos(t)*k;}
 o=vec4(g,h,1.);}`,
  );
  const LAST = kit.prog(
    null,
    `out vec4 o;uniform sampler2D uPic,uWave;uniform vec2 uCanvas;uniform vec4 uAt,uPool;uniform float uWet,uPx,uDark;
uniform vec4 uBarA[2],uBarB[2],uBarC[2],uPin;
const float PI=3.14159265;
float lum(vec3 c){return dot(c,vec3(.3,.6,.1));}
float line(vec2 p,vec2 a,vec2 b,out float t){vec2 d=b-a;t=clamp(dot(p-a,d)/dot(d,d),0.,1.);return length(p-a-d*t);}
// 梳子：一根横梁加一排齿。x 是齿，y 是梁，z 是齿尖的水圈
vec3 bar(vec2 p,vec4 A,vec4 B,vec4 C,float soft,out float lit){
 vec2 M=A.xy;float u=dot(p,M)-A.z,n=dot(p,vec2(-M.y,M.x)),s=B.x,m=n-B.y-C.x;
 float near=abs(mod(m+s*.5,s)-s*.5),end=max(abs(n)-B.z,0.);
 float len=B.w,wide=max(min(s*.07,.0016),uPx*.62)*mix(.55,1.,clamp(u/len,0.,1.));
 float in_=step(end,s*.5);
 float tooth=(1.-smoothstep(wide-soft*.5,wide+soft,near))*smoothstep(-soft*.5,soft*.5,u)*smoothstep(soft*.5,-soft*.5,u-len)*in_;
 vec2 q=vec2(u-len-C.y,max(abs(n)-B.z-s*.5,0.));float d=length(vec2(max(abs(q.x)-C.y*.45,0.),q.y))-C.y*.55;
 float beam=1.-smoothstep(-soft*.5,soft*.8,d);
 float rr=length(vec2(u*.8,near)),w=min(s*.3,.012),tip=exp(-pow(abs((rr-w)/(w*.34+uPx)),2.))*in_;
 lit=clamp(.5-q.x/(C.y*2.),0.,1.);
 return vec3(tooth,beam,tip)*A.w;}
void main(){
 vec2 px=vec2(gl_FragCoord.x,uCanvas.y-gl_FragCoord.y);vec2 p=(px-uAt.xy)/uAt.z;
 vec2 at=px/uCanvas;
 vec4 s=texture(uPic,at);vec3 c=s.rgb;
 if(s.a>0.){vec2 e=1.1/uCanvas;vec3 b=vec3(0.); // 细得分不清一根根的地方：和旁边匀一匀，远看是一片细腻的灰，不是麻点
  for(int j=0;j<8;j++){float a=float(j)*PI/4.;b+=texture(uPic,at+vec2(cos(a),sin(a))*e).rgb;}
  c=mix(c,(c+b)/9.,s.a);}
 vec3 wv=texture(uWave,px/uCanvas).xyz;
 if(uWet>0.){
  // 颜料的厚薄：顺着光看过去，颜色一变就有一道极细的坎
  float k=uPx*uAt.z*.85;vec2 h=vec2(-.6,-.8)*k;
  float rise=lum(texture(uPic,(px+h)/uCanvas).rgb)-lum(texture(uPic,(px-h)/uCanvas).rgb);
  c*=1.+clamp(-rise*.55,-.1,.12)*uWet*(1.-s.a);
  // 天光：一道宽而柔的亮，被水波揉皱
  float sl=dot(wv.xy,vec2(-.55,-.83));
  // 浅底上不能压灰，只泛一点水色
  float dip=clamp(sl*.2,-.16,.2);c*=1.+mix(vec3(max(dip,0.))+min(dip,0.)*vec3(.5,.24,.1),vec3(dip)*.75,uDark);
  float band=dot((px-uPool.xy)/uPool.z,vec2(.5,.87))+.13+wv.x*.05+wv.z*.03,glow=exp(-band*band*30.)*.075+exp(-pow(abs(band-.33),2.)*160.)*.03;
  float spark=pow(clamp(sl*1.15,0.,1.),3.)*.4;
  c+=(vec3(1.)-c)*(glow*uWet+spark)*mix(1.,.72,uDark);
 }
 for(int j=0;j<2;j++){if(uBarA[j].w<=0.)continue;float l,z;
  vec3 sh=bar(p-vec2(.007,.013),uBarA[j],uBarB[j],uBarC[j],.006,z);
  c*=1.-.34*max(sh.x*.5,sh.y);
  vec3 b=bar(p,uBarA[j],uBarB[j],uBarC[j],uPx,l);
  c=mix(c,c*.7+.3*vec3(1.),b.z*.3*(1.-b.x));
  float u=dot(p,uBarA[j].xy)-uBarA[j].z;
  c=mix(c,mix(vec3(.36,.37,.4),vec3(.93,.94,.96),smoothstep(0.,uBarB[j].w,u)),b.x*.95);
  vec3 brass=mix(vec3(.30,.21,.11),vec3(.93,.80,.55),pow(1.-abs(l*2.-.75),2.));
  c=mix(c,brass,b.y);}
 if(uPin.w>0.){ // 针：尖在水里，身子朝右上方斜着
  float t,r;vec2 up=vec2(.105,-.17);
  float sd=line(p,uPin.xy,uPin.xy+vec2(.17,-.075),t);c*=1.-.3*uPin.w*(1.-smoothstep(.0006,.0025+.008*t,sd))*(1.-t*.7);
  float d=line(p,uPin.xy,uPin.xy+up,t),w=mix(max(.0009,uPx*.7),.0036,smoothstep(0.,.75,t));
  float side=dot(p-uPin.xy-up*t,normalize(vec2(-up.y,up.x)))/w;
  vec3 steel=mix(vec3(.3,.31,.34),vec3(.97,.98,1.),pow(clamp(1.-abs(side+.25),0.,1.),1.4));
  if(t>.66)steel=mix(vec3(.26,.17,.09),vec3(.9,.74,.48),pow(clamp(1.-abs(side+.25),0.,1.),1.4));
  r=length((p-uPin.xy)*vec2(1.,1.5));
  c=mix(c,c*.65+.35,uPin.w*.5*exp(-pow(abs((r-.0085-uPin.z)/.0016),2.)));
  c=mix(c,steel,uPin.w*(1.-smoothstep(w-uPx*.5,w+uPx*.5,d)));}
 o=vec4(c,1.);}`,
  );
  // 停着的时候：整张画原样放上去
  const STILL = kit.prog(
    null,
    `out vec4 o;uniform sampler2D uPic;uniform vec4 uBox;uniform vec2 uCanvas;uniform vec3 uBg;
void main(){vec2 p=vec2(gl_FragCoord.x,uCanvas.y-gl_FragCoord.y)-uBox.xy;
 if(any(lessThan(p,vec2(0.)))||any(greaterThan(p,uBox.zw))){o=vec4(uBg,1.);return;}
 vec4 c=textureLod(uPic,p/uBox.zw,0.);o=vec4(c.rgb+uBg*(1.-c.a),1.);}`,
  );
  const PREMUL = kit.prog(null, `out vec4 o;uniform sampler2D uPic;void main(){vec4 c=texelFetch(uPic,ivec2(gl_FragCoord.xy),0);o=vec4(c.rgb*c.a,c.a);}`);

  /* ── 画 ── */
  const keen = (T) => {
    if (aniso) {
      gl.bindTexture(gl.TEXTURE_2D, T.tex);
      gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    }
    return T;
  };
  /** 透明底的画先把颜色乘上透明度，不然缩小时边上会发黑 */
  const solid = (T, pic) => {
    if (!pic.open) return T;
    const P = kit.target(T.w, T.h, { filter: 'mip' }).bind();
    gl.disable(gl.BLEND);
    PREMUL.full({ uPic: T });
    P.t.mips();
    T.drop();
    return Object.assign(P.t, { w: T.w, h: T.h });
  };
  const loaded = new Map();
  /** 第 i 张画要两份：flat 正好是屏幕上的大小，静止时用；rich 两倍大，拉开的地方才清楚，备好之前先用 flat 顶着 */
  const load = (i) => {
    if (!loaded.has(i)) {
      const s = { i, pic: kit.pics[i], has: 0, rich: null, flat: null };
      s.lay = async () => {
        const k = kit.fit(s.pic).k;
        if (s.flat && Math.abs(k * s.pic.w - s.flat.w) < 1) return;
        const flat = keen(solid(await (i ? kit.sheet(i, k, { filter: 'mip' }) : kit.first({ filter: 'mip' })), s.pic));
        s.flat?.drop();
        s.flat = flat;
        s.has = 0;
        s.dress = (async () => {
          const big = 4 * flat.w * flat.h <= (kit.low ? 4e6 : 16e6) && 2 * Math.max(flat.w, flat.h) <= kit.maxTex;
          const rich = big ? keen(solid(await kit.sheet(i, k * 2, { filter: 'mip' }), s.pic)) : null;
          if (s.flat !== flat) return rich?.drop();
          s.rich?.drop();
          s.rich = rich;
          if (i) kit.shut(i);
        })();
        s.dress.catch(console.error);
      };
      s.ready = s.lay().then(() => s);
      loaded.set(i, s.ready);
    }
    return loaded.get(i);
  };
  let now = await load(0); // 眼前这张
  let next = null; // 下一张，备好了才有
  const first = now;
  const ahead = (i) => {
    next = null;
    const p = load(i).then((s) => ((next = s), s.dress));
    // 用过的扔掉，画多的时候不占显存
    if (count > 3)
      for (const [k, q] of loaded)
        if (k && k !== i && k !== now.i) {
          loaded.delete(k);
          q.then((s) => (s.flat?.drop(), s.rich?.drop(), (s.flat = s.rich = null)));
        }
    return p;
  };

  /* ── 映射贴图 ── */
  /** 一对贴图一起画：原来在哪 + 盖了哪种颜料 */
  const pair = (mip) => {
    const fb = gl.createFramebuffer();
    const P = { n: 0, at: [0, 0, 1, 1], map: null, ink: null };
    P.size = (w, h) => {
      if (P.map?.w === w && P.map.h === h) return;
      P.free();
      P.map = kit.tex(w, h, { format: 'rgba16f', filter: 'nearest' });
      P.ink = kit.tex(w, h, { filter: mip ? 'mip' : 'linear' });
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, P.map.tex, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, P.ink.tex, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    };
    P.free = () => {
      P.map?.drop();
      P.ink?.drop();
      P.map = P.ink = null;
    };
    P.bind = () => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.viewport(0, 0, P.map.w, P.map.h);
    };
    return P;
  };
  const live = pair(); // 这一帧的
  let base = pair(true); // 前 base.n 个 op 合成的：它们不动，就不用每帧从头追
  let spare = pair(true); // 正在后台算的下一张 base
  let fade = 0; // 刚换过底图：旧的那张（spare）还占几成
  let deep = null; // 忘掉了步骤的最老那一层
  let deepOn = 0;
  let job = null;
  const blank = kit.tex(1, 1, { format: 'rgba16f', filter: 'nearest' });
  const none = kit.tex(1, 1);
  const table = kit.tex(5, CAP + 400, { format: 'rgba32f', filter: 'nearest' });
  const rows = new Float32Array((CAP + 400) * 20);
  let scene = null;
  let wave = null;
  let fine = 1; // 画面按几倍大小算
  let scale = 1; // 映射贴图的一格是几分之一个画布像素

  let home = 0; // 水面坐标跟着哪张画：水面清空时才换，中途换画不会动
  const seat = () => {
    const f = kit.fit(kit.pics[home]);
    return [f.x + f.w / 2, f.y + f.h / 2, Math.max(f.w, f.h)];
  };
  /** 花纹居中、留在窗口里：画的四条边会被梳成什么样，按动作的算式直接推出来（和画的内容无关），
      镜头对准这块轮廓的重心，再退开到装得下它全程最远的尖角。动作收回零，轮廓就是画本身，镜头也正好回到原处 */
  const where = () => {
    const [x, y, u] = seat();
    const v = follow(x, y, u);
    return v ? [x - v[0] * u * v[2], y - v[1] * u * v[2], u * v[2]] : [x, y, u];
  };
  let cast = []; // 这一遍自动梳的全部动作；人手的不算，画跟着手走
  let parts = [0, 0]; // 梳的时候是哪张画，往回退时是哪张
  let seen = null; // 上次算的，动作没变就接着用
  let views = null; // 全程各时刻的轮廓
  /** 画的四条边，匀匀地取 n 个点 */
  const rim = (pic, u, n) => {
    const f = kit.fit(pic);
    const [w, h] = [f.w / u, f.h / u];
    return Float64Array.from({ length: n * 2 }, (_, k) => {
      const d = ((k >> 1) / n) * 2 * (w + h);
      const p = d < w ? [d, 0] : d < w + h ? [w, d - w] : d < 2 * w + h ? [2 * w + h - d, h] : [0, 2 * (w + h) - d];
      return p[k & 1] - (k & 1 ? h : w) / 2;
    });
  };
  /** 一个动作把这些点推到哪：着色器里 undo 的反方向 */
  const push = (P, p, a) => {
    if (a <= 0) return;
    const [M, N, L] = [p.mx, p.my, p.lam];
    const c = mix(p.c0, p.c1, a);
    const A = p.amt * (p.kind === COMB ? ease(a * 9) : a);
    const soft = (t) => ((t = clamp(t)), t * t * (3 - 2 * t));
    for (let i = 0; i < P.length; i += 2) {
      if (p.kind === COMB) {
        const u0 = P[i] * M + P[i + 1] * N;
        const n = P[i + 1] * M - P[i] * N - p.wa * Math.sin(p.wk * u0 + p.wp);
        const g = (A * L) / ((p.s / PI) * Math.hypot(Math.sin((PI * (n - p.b)) / p.s), 0.04) + L);
        let u = u0 + g;
        if ((c - u0) / p.wide + 0.4 <= 0) u = u0;
        else if ((c - u) / p.wide + 0.4 < 1) {
          let [lo, hi] = [u0, u];
          for (let k = 0; k < 16; k++) {
            u = (lo + hi) / 2;
            if (u - g * soft((c - u) / p.wide + 0.4) < u0) lo = u;
            else hi = u;
          }
        }
        const m = n + p.wa * Math.sin(p.wk * u + p.wp);
        P[i] = M * u - N * m;
        P[i + 1] = N * u + M * m;
        continue;
      }
      const [x, y] = [P[i] - p.x, P[i + 1] - p.y];
      const dd = x * x + y * y + 1e-12;
      if (p.kind === DROP) {
        const k = Math.sqrt(1 + (p.amt * p.amt * a) / dd);
        P[i] = p.x + x * k;
        P[i + 1] = p.y + y * k;
      } else if (p.kind === PEN) {
        if (dd > 64 * L * L) continue;
        const [e, f] = [(x * M + y * N) / L, (y * M - x * N) / L];
        const k = A / (1 + e * e + f * f) ** 2;
        const [du, dn] = [k * (1 + e * e - f * f), k * 2 * e * f];
        P[i] += M * du - N * dn;
        P[i + 1] += N * du + M * dn;
      } else {
        const d = Math.sqrt(dd);
        const t = p.kind === RING ? (((A * L) / (Math.abs(d - p.s) + L)) * d) / (dd + 0.0004) : A * Math.exp(-dd / (L * L));
        const [k, q] = [Math.cos(t), Math.sin(t)];
        P[i] = p.x + k * x - q * y;
        P[i + 1] = p.y + k * y + q * x;
      }
    }
  };
  /** 轮廓围住的那块面积的重心，和上下左右最远到哪 */
  const shape = (P) => {
    let [S, X, Y] = [0, 0, 0];
    const box = [9, 9, -9, -9];
    for (let i = 0, j = P.length - 2; i < P.length; j = i, i += 2) {
      const z = P[j] * P[i + 1] - P[i] * P[j + 1];
      S += z;
      X += (P[j] + P[i]) * z;
      Y += (P[j + 1] + P[i + 1]) * z;
      for (let k = 0; k < 2; k++) {
        box[k] = Math.min(box[k], P[i + k]);
        box[k + 2] = Math.max(box[k + 2], P[i + k]);
      }
    }
    return [X / S / 3, Y / S / 3, ...box];
  };
  const cut = (pic, u, n, on) => {
    const P = rim(pic, u, n);
    for (const p of cast) push(P, p, on(p));
    return shape(P);
  };
  /** 全程走一遍，记下每一刻的轮廓：镜头退多远按最远的那一刻定，中途不来回推拉 */
  const survey = (u) => {
    const key = [kit.W, kit.H, u, ...parts].join();
    if (views?.key === key && views.cast === cast) return views;
    const all = [];
    const add = (pic, amp) => {
      const s = cut(pic, u, 800, (p) => (p.kind === PEN ? 0 : amp(p)));
      all.push([amp(cast[0]), s[0] - s[2], s[1] - s[3], s[4] - s[0], s[5] - s[1]]);
    };
    const [end, back] = [Math.max(...cast.map((p) => p.at + p.dur)), arrange(cast)];
    const order = new Map(back.items.map((it) => [it.p, it]));
    // 每道梳子刚走完的时候伸得最远，再匀匀地添几刻
    const when = cast.filter((p) => p.kind === COMB).map((p) => p.at + p.dur);
    for (let i = 1; i <= 9; i++) when.push((end * i) / 9);
    for (const t of when) add(kit.pics[parts[0]], (p) => going(p, t));
    for (let i = 0; i < 12; i++) add(kit.pics[parts[1]], (p) => 1 - ease(((back.all * i) / 12 - order.get(p).from) / order.get(p).len));
    return (views = { key, cast, all });
  };
  const follow = (x, y, u) => {
    let key = `${swap} ${deepOn} ${now.i} ${kit.W} ${kit.H} `;
    let [sum, any] = [0, false];
    cast.forEach((p, i) => {
      if (p.a > 0 && (!p.sunk || deepOn > 0)) any = true;
      sum += p.a * (i + 1.37);
    });
    if (!any) return null;
    if (seen?.key === (key += sum)) return seen.v;
    const at = (on) => {
      const [A, B] = [now, swapping ? next : null].map((s) => s && cut(s.pic, u, 640, on));
      return [0, 1].map((k) => (B ? mix(A[k], B[k], ease(swap)) : A[k]));
    };
    let c = at((p) => (p.sunk ? 0 : p.a));
    // 太老的动作合成了一层：它是整层一起化开的，重心也跟着
    if (deepOn > 0 && cast.some((p) => p.sunk)) c = ((d) => c.map((q, k) => mix(q, d[k], deepOn)))(at((p) => p.a));
    const a = cast[0].sunk ? deepOn : cast[0].a;
    const room = [x, y, kit.W - x, kit.H - y].map((v) => v - 0.015 * Math.min(kit.W, kit.H));
    let z = 1;
    for (const [on, ...far] of survey(u).all) if (on > 0.6) for (let k = 0; k < 4; k++) z = Math.min(z, 1 - (1 - room[k] / (far[k] * 1.05 * u)) / on);
    seen = { key, v: [...c, mix(1, Math.max(0.4, z), a)] };
    return seen.v;
  };

  /** 波和天光用窗口自己的坐标：换画时它们不动 */
  const pool = () => [kit.W / 2, kit.H / 2, Math.min(Math.max(kit.W, kit.H), Math.min(kit.W, kit.H) * 1.3)];
  const toPool = (x, y) => {
    const [a, p] = [where(), pool()];
    return [(x * a[2] + a[0] - p[0]) / p[2], (y * a[2] + a[1] - p[1]) / p[2], a[2] / p[2]];
  };

  /* ── 动作 ── */
  let ops = [];
  /** kind 之外的参数按着色器里的四个 vec4 排 */
  const op = (kind, o) => ({ kind, a: 0, live: true, x: 0, y: 0, mx: 1, my: 0, amt: 0, lam: 0.01, s: 1, b: 0, c0: 0, c1: 0, wide: 0.1, wa: 0, wk: 0, wp: 0, w: 1, ...o });
  const front = (p) => mix(p.c0, p.c1, p.a);
  const write = () => {
    ops.forEach((p, i) => {
      const o = i * 20;
      const comb = p.kind === COMB;
      rows[o] = p.kind;
      rows[o + 1] = comb ? ease(p.a * 9) : p.a; // 梳子进水的头一小段，力道从零起
      rows[o + 2] = p.x;
      rows[o + 3] = p.y;
      rows[o + 4] = p.mx;
      rows[o + 5] = p.my;
      rows[o + 6] = p.amt;
      rows[o + 7] = p.lam;
      if (p.kind === DROP) {
        rows[o + 6] = p.amt * Math.sqrt(p.a);
        for (let k = 0; k < 4; k++) rows[o + 8 + k] = +(p.s === k); // 用哪种颜料
        return;
      }
      rows[o + 8] = p.s;
      rows[o + 9] = p.b;
      rows[o + 10] = comb ? front(p) : 0;
      rows[o + 11] = p.wide;
      rows[o + 12] = p.wa;
      rows[o + 13] = p.wk;
      rows[o + 14] = p.wp;
    });
    // 每八个一组的范围：全是针才算得出范围，别的动作管到天边
    for (let g = 0; g * 8 < ops.length; g++) {
      const set = ops.slice(g * 8, g * 8 + 8).filter((p) => p.a > 0);
      const o = g * 20 + 16;
      rows.fill(0, o, o + 4);
      if (!set.length) rows[o + 2] = -1;
      else if (set.some((p) => p.kind !== PEN)) rows[o + 2] = 1e9;
      else {
        const [x, y] = [0, 1].map((k) => set.reduce((t, p) => t + (k ? p.y : p.x), 0) / set.length);
        rows[o] = x;
        rows[o + 1] = y;
        rows[o + 2] = Math.max(...set.map((p) => Math.hypot(p.x - x, p.y - y) + p.lam * 11)) ** 2;
      }
    }
    if (ops.length) table.put(rows.subarray(0, ops.length * 20), 0, 0, 5, ops.length);
  };
  const trace = (into, top, low, bend, past = 0, at = where()) => {
    into.bind();
    gl.disable(gl.BLEND);
    TRACE.full({
      uOps: table,
      uBase: low ? base.map : blank,
      uBaseInk: low ? base.ink : none,
      uPast: past && spare.n ? spare.map : blank,
      uPastInk: past && spare.n ? spare.ink : none,
      uPastAt: spare.at,
      uLast: spare.n,
      uFade: past,
      uDeep: deep ? deep.map : blank,
      uDeepInk: deep ? deep.ink : none,
      uWave: wave,
      uAt: [...at, 1 / scale],
      uBaseAt: base.at,
      uDeepAt: deep ? deep.at : [0, 0, 1, 1],
      uCanvas: [kit.W, kit.H],
      uTop: top,
      uLow: low,
      uDeepOn: deep ? deepOn : 0,
      uBend: bend,
    });
    into.at = [...at, 1 / scale];
  };
  const cost = (a, b) => ops.slice(a, b).reduce((t, p) => t + (p.kind === PEN ? 0.12 : 1), 0);
  /** 往回退时，sec 秒以后最深退到第几个 op */
  const deepest = (sec) => {
    const P = plan || arrange();
    const z = curve(P, clamp((plan ? far : 0) + (sec * tempo()) / P.long));
    const k = P.items.findIndex((it) => it.from >= z);
    return Math.max(0, ops.length - (k < 0 ? P.items.length : k));
  };
  /** 后台算底图。每步只算几条，免得卡；算的是从头精确追一遍，不在旧底图上叠，所以越攒越糊的事不会有 */
  const bake = (back, dt) => {
    let still = ops.findIndex((p) => p.live);
    if (still < 0) still = ops.length;
    if (base.n > still) base.n = fade = 0; // 底图里的 op 动了（被人打断时才会）：先全部现算
    if (spare.n > still) fade = 0;
    if (fade) return void (fade = Math.max(0, fade - dt / 0.15));
    if (job && (job.n > still || job.w !== live.map.w || job.h !== live.map.h)) job = null;
    if (!job) {
      let n = 0;
      if (back) {
        // 正在往回退：提前把更浅的底图备好，退到那里时正好接上；剩得不多了就不要底图
        if (!base.n || deepest(0.45) >= base.n) return;
        n = Math.min(base.n - 1, deepest(1.1));
        if (n < 1 || cost(0, n) < 6) return change(null);
      } else if (cost(base.n, still) >= 8) n = still;
      if (n > 0) {
        spare.size(live.map.w, live.map.h);
        job = { n, y: 0, w: live.map.w, h: live.map.h, at: where() };
      }
    }
    if (!job) return;
    const lines = Math.max(16, Math.ceil((job.h * (kit.low ? 8 : 10)) / cost(0, job.n)));
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, job.y, job.w, lines);
    trace(spare, job.n, 0, 0, 0, job.at);
    gl.disable(gl.SCISSOR_TEST);
    job.y += lines;
    if (job.y < job.h) return;
    spare.ink.mips();
    change(job.n);
    job = null;
    if (ops.length > CAP && base.n >= FOLD) fold();
  };
  /** 换上刚算好的底图；null 是不要底图了 */
  const change = (n) => {
    [base, spare] = [spare, base];
    base.n = n || 0;
    fade = 1;
  };
  /** op 太多：最老的一批合成一张底图，从此只记得样子，不记得步骤 */
  const fold = () => {
    const d = pair();
    d.size(live.map.w, live.map.h);
    trace(d, FOLD, 0, 0);
    deep?.free();
    deep = d;
    deepOn = 1;
    for (const p of ops.splice(0, FOLD)) p.sunk = true;
    base.n -= FOLD;
    spare.n = fade = 0;
    write();
  };

  /* ── 编排一整套花纹 ── */
  const PI = Math.PI;
  const [HX, HY] = [0, 1].map((n) => (i) => ((p) => p[n ? 'h' : 'w'] / Math.max(p.w, p.h) / 2)(kit.pics[i]));
  const heart = (i) => [(spec.looks[i].focus[0] - 0.5) * 2 * HX(i), (spec.looks[i].focus[1] - 0.5) * 2 * HY(i)];
  let round = 0; // 第几遍：花纹轮着用
  const compose = () => {
    const r = kit.rng(spec.seed * 131 + round * 17 + now.i);
    const pattern = spec.patterns[round % spec.patterns.length];
    const [hx, hy] = [HX(now.i), HY(now.i)];
    const [fx, fy] = heart(now.i);
    const slim = (half) => Math.min(1, half / 0.375); // 哪个方向的边比长边的四分之三短，那个方向的幅度就照比例收
    const list = [];
    const put = (at, dur, o, by = 'soft') => list.push({ at, dur, o: Object.assign(o, { at, dur, by }), by });
    let reach = 0.05; // 颜料已经被拉到画外多远：梳子要走过了才算数
    const comb = (at, dur, ang, s, A, lam, more = {}) => {
      const [mx, my] = [Math.cos(ang), Math.sin(ang)];
      const body = Math.abs(mx) * hx + Math.abs(my) * hy;
      const half = body + reach;
      A *= slim(body);
      const wide = Math.max(0.09, A * 0.7);
      put(at, dur, op(COMB, { mx, my, amt: A, lam, s, b: (r() - 0.5) * s * 0.3, c0: -half - 0.02 - wide * 0.4, c1: half + wide + A, wide, w: 1.75, span: Math.abs(my) * hx + Math.abs(mx) * hy + 0.05, ...more }), 'comb');
      reach = Math.max(reach, A * 0.8);
    };
    const drop = (at, x, y, R, c, w = 0.16) => put(at, 0.55, op(DROP, { x, y, amt: R, s: c, w }), 'drop');
    // 整张画先绕着焦点慢慢拧一点。它是第一个动作，也就最后一个退回去：归位的那一下，全画绕着脸转正
    put(0, 2.6, op(TWIST, { x: fx, y: fy, amt: (r() < 0.5 ? -1 : 1) * 0.42 * slim(Math.min(hx, hy)), lam: 0.42, w: 1.1 }));
    // 撒几滴画里的颜色：梳开以后是一根根利落的彩线，纯底的画也有东西可梳
    const plain = spec.looks[now.i].plain;
    const n = Math.round(mix(20, 34, clamp((plain - 0.3) / 0.3)));
    const spots = [];
    for (let tries = 0; spots.length < n && tries < 900; tries++) {
      const p = [(r() * 2 - 1) * hx * 0.94, (r() * 2 - 1) * hy * 0.94];
      if (spots.every((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.62 * Math.sqrt((4 * hx * hy) / n))) spots.push(p);
    }
    spots.sort((a, b) => Math.hypot(b[0] - fx, b[1] - fy) - Math.hypot(a[0] - fx, a[1] - fy));
    spots.forEach((p, i) => {
      const [at, R, c] = [0.35 + (1.4 * i) / n + r() * 0.05, mix(0.011, 0.04, r() ** 1.7) * slim(Math.min(hx, hy)), (i + Math.floor(r() * 2)) % 4];
      drop(at, p[0], p[1], R, c, 0.03);
      if (R > 0.026) drop(at + 0.16, p[0] + (r() - 0.5) * R * 0.3, p[1] + (r() - 0.5) * R * 0.3, R * 0.62, (c + 1 + Math.floor(r() * 2)) % 4, 0.03); // 大的那几滴心里再落一滴
    });
    let t = 1.75;
    const D = PI / 2; // 往下
    comb(t, 1.25, D, 0.1, 0.17, 0.02);
    comb((t += 0.95), 1.25, -D, 0.1, 0.17, 0.02, { b: list.at(-1).o.b + 0.05 });
    t += 1;
    if (pattern === 'swirl') {
      comb(t, 1.35, 0, 0.034, 0.07, 0.006);
      t += 1.1;
      const spin = [];
      for (let tries = 0; spin.length < 9 && tries < 400; tries++) {
        const p = [(r() * 2 - 1) * hx * 0.86, (r() * 2 - 1) * hy * 0.86];
        if (spin.every((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.24)) spin.push(p);
      }
      spin.forEach((p, i) => put(t + i * 0.2, 1.1, op(RING, { x: p[0], y: p[1], s: mix(0.035, 0.06, r()), amt: (i % 2 ? -1 : 1) * mix(0.16, 0.24, r()), lam: 0.022, w: 0.5 })));
      t += spin.length * 0.2 + 0.7;
    } else {
      comb(t, 1.45, 0, 0.024, 0.075, 0.0042);
      t += 1.2;
      if (pattern === 'peacock') {
        comb(t, 1.6, -D, 0.088, 0.105, 0.011, { wa: 0.022, wk: (2 * PI) / 0.17, wp: r() * 6 });
        t += 1.35;
      } else if (pattern === 'bouquet') {
        comb(t, 1.3, -D, 0.15, 0.13, 0.014, { wa: 0.037, wk: (2 * PI) / 0.2 });
        comb((t += 0.95), 1.3, D, 0.15, 0.13, 0.014, { wa: -0.037, wk: (2 * PI) / 0.2, b: list.at(-1).o.b + 0.075 });
        t += 1.05;
      }
    }
    // 焦点上开一朵花：一圈圈的靶子，再从外往里拉几针
    const rings = 5;
    const R = Math.min(0.105, 0.4 * Math.min(hx, hy));
    for (let i = 0; i < rings; i++) drop(t + i * 0.17, fx, fy, (R / Math.sqrt(rings)) * (i ? 1 : 1.15), i % 4, 0.14);
    t += rings * 0.17 + 0.3;
    const petals = 5 + Math.floor(r() * 3);
    const lean = r() * PI;
    const pen = (at, dur, x0, y0, x1, y1, lam) => {
      const far = Math.hypot(x1 - x0, y1 - y0);
      const m = Math.ceil(far / (lam * 0.42));
      for (let i = 0; i < m; i++)
        put(at + (dur * i) / m, (dur / m) * 1.6, op(PEN, { x: mix(x0, x1, (i + 0.5) / m), y: mix(y0, y1, (i + 0.5) / m), mx: (x1 - x0) / far, my: (y1 - y0) / far, amt: far / m, lam, w: 0.014, pin: true }), 'pen');
    };
    for (let i = 0; i < petals; i++) {
      const a = lean + (((i * (petals === 6 ? 5 : 2)) % petals) / petals) * 2 * PI;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      pen(t + i * 0.2, 0.19, fx + c * R * 1.25, fy + s * R * 1.25, fx + c * R * 0.12, fy + s * R * 0.12, 0.017);
    }
    t += petals * 0.2 + 0.05;
    list.sort((a, b) => a.at - b.at);
    return { list, long: t + 0.25 };
  };

  /* ── 状态 ── */
  let mode = 'rest'; // rest 停着；comb 正在梳；hold 梳好了；free 人在玩；back 往回退
  let score = null; // 正在照着走的那套花纹
  let clock = 0;
  let nth = 0;
  let plan = null; // 往回退的次序
  let far = 0; // 退了几成
  let way = 1; // 1 往回退，-1 再梳回去，0 滚轮拨着
  let wait = 0;
  let swap = 0; // 换画：0 没开始，1 换完
  let swapping = false;
  let want = false; // 等下一张备好
  let wet = 0; // 水面活不活：0 时和静止的画一模一样
  let stirred = 0; // 还要活几秒
  let rings = [];
  let pin = { x: 0, y: 0, on: 0, seen: false };
  let hand = null; // 按着的那一下
  let poked = false;
  let told = false;
  let shows = 0; // 演示、只放一遍时换过几张
  const last = Math.max(1, count - 1); // 只放一遍：换过这么多就到头了
  let rush = 0; // 颜料此刻流得多快：声音跟着它
  const [FORTH, HOLD, BACK] = [8.9, 1.2, 5.2]; // 一遍里梳、停、退各几秒，按 seconds 一起伸缩
  const tempo = () => (FORTH + HOLD + BACK) / spec.seconds;
  const { sound } = kit;
  const dice = sound.dice;

  const splash = (x, y, amp) => {
    if (kit.calm) return;
    const [px, py] = toPool(x, y);
    rings.push({ x: px, y: py, t: 0, amp });
    if (rings.length > RINGS) rings.shift();
    stirred = Math.max(stirred, 2);
  };
  const pan = (x) => clamp(x * 1.6, -0.8, 0.8);
  const drip = (x, back) => sound.play(back ? 'pird' : 'drip', { f: 420 * 2 ** ([0, 2, 4, 7, 9, 12][Math.floor(dice() * 6)] / 12), gain: 0.1 + 0.07 * dice(), pan: pan(x) });
  const label = () => {
    if (mode === 'rest') kit.main(kit.t('comb'), start);
    else if (mode === 'back' && way > 0) kit.main(kit.t('redo'), () => ((way = -1), label()));
    else kit.main(kit.t('smooth'), smooth);
  };
  const enter = (m) => {
    mode = m;
    label();
  };
  function start() {
    if (mode !== 'rest') return;
    score = compose();
    cast = score.list.map((e) => e.o);
    parts = [now.i, count > 1 && (!spec.once || shows < count - 1) ? (now.i + 1) % count : now.i];
    clock = 0;
    nth = 0;
    kit.hint();
    enter('comb');
    const [x, y] = heart(now.i);
    splash(x, y, 1);
    sound.play('drip', { f: 300, gain: 0.14 });
  }
  /** 还没落笔的不落了，落到一半的就停在一半 */
  const settle = () => {
    score = null;
    ops = ops.filter((p) => p.a > 0);
    for (const p of ops) p.live = false;
    if (base.n > ops.length) base.n = 0;
    if (spare.n > ops.length) fade = 0;
    write();
  };
  function smooth() {
    if (mode === 'back') {
      way = 1;
      return label();
    }
    settle();
    if (!ops.length && !deep) return enter('rest');
    plan = arrange();
    far = 0;
    way = 1;
    enter('back');
  }
  /** 往回退的次序：倒着排，后做的先退，前后几个交叠着退 */
  function arrange(ops_ = ops) {
    let z = 0;
    const items = [];
    for (let i = ops_.length - 1; i >= 0; i--) {
      const p = ops_[i];
      const len = p.kind === PEN ? p.w * 7 : p.kind === DROP ? Math.max(0.42, p.w * 3) : p.w * 1.3;
      items.push({ p, from: z, len, a: p.a, gone: false });
      z += p.w * (p.kind === COMB ? 0.78 : 1);
    }
    if (deep && ops_ === ops) items.push({ deep: true, from: z, len: 1.2, a: 1 });
    const all = Math.max(...items.map((i) => i.from + i.len));
    return { items, all, long: clamp(1.4 + all * 0.62, 1.5, ops.length > 350 ? BACK * 1.4 : BACK) };
  }
  /** 慢起、快走、慢收：收尾留得长 */
  const curve = (P, t) => P.all * (1 - (1 - mix(t, t * t * (3 - 2 * t), 0.75)) ** 1.15);
  const done = () => {
    ops = [];
    cast = [];
    deep?.free();
    deep = null;
    deepOn = 0;
    base.n = spare.n = fade = 0;
    job = null;
    plan = null;
    home = now.i;
    kit.look(now.i);
    kit.idle = 0;
    wait = 0;
    round++;
    stirred = 0.5;
    if (!kit.calm) sound.play('home', { f: 880, gain: 0.07 });
    sound.whole(now.i);
    enter('rest');
    if (count > 1) ahead((now.i + 1) % count).catch(console.error);
  };
  /** 换成下一张 */
  const turn = () => {
    if (!next || next.i === now.i) return void (want = true);
    want = false;
    swapping = true;
    swap = 0;
    const [x, y] = heart(now.i);
    splash(x, y, 1.5);
    sound.play('sweep', { gain: 0.2 });
  };

  const lam = kit.touch ? 0.036 : 0.031;
  /** 针走到 (x, y)：路上按 λ/3 一段段记下来。甩得太快就段长、针粗，不会一下子冒出几十段 */
  const pull = (x, y) => {
    const d = Math.hypot(x - hand.x, y - hand.y);
    if (d < 1e-5) return;
    const m = Math.min(8, Math.ceil(d / (lam * 0.32)));
    const L = d / m;
    for (let i = 0; i < m; i++) {
      const last = ops.at(-1);
      const [x0, y0] = [mix(hand.x, x, i / m), mix(hand.y, y, i / m)];
      const [x1, y1] = [mix(hand.x, x, (i + 1) / m), mix(hand.y, y, (i + 1) / m)];
      // 上一段还短，方向也差不多：接着拉长它
      if (hand.op && hand.op === last) {
        const [ax, ay] = [x1 - hand.op.x0, y1 - hand.op.y0];
        const l = Math.hypot(ax, ay);
        if (l < lam * 0.33 && l > 1e-6) {
          Object.assign(last, { mx: ax / l, my: ay / l, amt: l, x: hand.op.x0 + ax / 2, y: hand.op.y0 + ay / 2 });
          continue;
        }
        last.live = false;
      }
      hand.op = op(PEN, { x0, y0, x: (x0 + x1) / 2, y: (y0 + y1) / 2, mx: (x1 - x0) / L, my: (y1 - y0) / L, amt: L, lam: Math.max(lam, L * 3), a: 1, w: 0.014, pin: true });
      ops.push(hand.op);
    }
    hand.x = x;
    hand.y = y;
    rush = Math.max(rush, Math.min(1, d * 30));
  };
  const water = (at) => {
    const [cx, cy, u] = where();
    return [(at.px - cx) / u, (at.py - cy) / u];
  };

  const size = async (settled) => {
    const room = Math.sqrt((kit.low ? 1.6e6 : 6e6) / (kit.W * kit.H)) * kit.q;
    fine = room >= 2 ? 2 : 1; // 一倍屏、小窗口有富余：每个像素算四次
    scale = room >= 0.97 ? fine : room;
    const [w, h] = [Math.max(8, Math.round(kit.W * scale)), Math.max(8, Math.round(kit.H * scale))];
    live.size(w, h);
    base.n = spare.n = fade = 0;
    job = null;
    if (base.map && (base.map.w !== w || base.map.h !== h)) {
      base.free();
      spare.free();
    }
    scene = scene ? scene.size(kit.W * fine, kit.H * fine) : kit.target(kit.W * fine, kit.H * fine);
    wave = wave ? wave.size(kit.W / 4, kit.H / 4) : kit.target(kit.W / 4, kit.H / 4, { format: 'rgba16f' });
    if (settled) await Promise.all([...loaded.values()].map(async (p) => (await p).lay()));
  };
  await size();

  const step = (dt) => {
    let flow = 0;
    const v = dt * tempo();
    if (mode === 'comb') {
      clock += (v * score.long) / FORTH; // 哪种花纹都用一样长的时间梳完
      while (nth < score.list.length && score.list[nth].at <= clock) {
        const e = score.list[nth++];
        ops.push(e.o);
        if (e.by === 'drop') {
          splash(e.o.x, e.o.y, e.o.w > 0.1 ? 0.9 : 0.42);
          drip(e.o.x);
        }
      }
      for (let i = 0; i < nth; i++) {
        const { at, dur, o, by } = score.list[i];
        if (!o.live) continue;
        const t = clamp((clock - at) / dur);
        o.a = going(o, clock);
        if (by === 'comb') flow = Math.max(flow, Math.sin(PI * t));
        if (by === 'pen' && t < 1) {
          Object.assign(pin, { x: o.x + o.mx * o.amt * (t - 0.5), y: o.y + o.my * o.amt * (t - 0.5), seen: true });
          flow = Math.max(flow, 0.5);
        }
        if (t >= 1) o.live = false;
      }
      if (clock >= score.long && nth === score.list.length) {
        settle();
        wait = HOLD;
        enter('hold');
        if (count > 1 && (!spec.once || shows < count - 1)) turn();
      }
    } else if (mode === 'hold') {
      if (want) turn();
      if (!swapping && !want) wait -= v;
      if (wait <= 0) smooth();
    } else if (mode === 'back') {
      if (wait > 0 && !way) {
        wait -= dt;
        if (wait <= 0) way = 1;
      }
      const was = far;
      far = clamp(far + (way * v) / plan.long);
      // 底图里的还不能动：等更浅的那张备好，一般提前备着，等不到
      const lock = Math.max(base.n, fade ? spare.n : 0);
      if (lock && curve(plan, far) > plan.items[ops.length - lock].from) far = Math.min(far, was);
      const z = curve(plan, far);
      let top = 0;
      for (const it of plan.items) {
        const t = clamp((z - it.from) / it.len);
        const a = it.a * (1 - ease(t));
        if (it.deep) {
          deepOn = a;
          continue;
        }
        it.p.live = t > 0 || (way < 0 && it.p.a !== a);
        if (it.p.a !== a) {
          const p = it.p;
          if (p.kind === COMB) flow = Math.max(flow, Math.sin(PI * (a / it.a)));
          if (p.pin && t < 0.6 && t > 0) Object.assign(pin, { x: p.x, y: p.y, seen: true });
          if (p.kind === DROP && t > 0.55 !== it.gone) {
            it.gone = t > 0.55;
            splash(p.x, p.y, 0.4);
            if (dice() < (p.w > 0.1 ? 1 : 0.6)) drip(p.x, true);
          }
          top = Math.max(top, 1);
        }
        it.p.a = a;
      }
      rush = Math.max(rush, top * 0.55 * Math.sin(PI * clamp(far * 1.05)));
      if (far >= 1 && way > 0) done();
      else if (far <= 0 && way < 0) {
        for (const p of ops) p.live = false;
        plan = null;
        wait = HOLD * 1.5;
        enter('hold');
      }
    } else if (mode === 'free' && !hand && spec.auto && !kit.calm && kit.idle > spec.auto * 1.2) smooth();
    else if (mode === 'rest' && !(spec.once && shows >= last) && kit.due(spec.auto * (poked ? 1.5 : kit.acted ? 1 : 0.5), shows ? 1.4 : 1)) {
      poked = false;
      if (count < 2) shows++;
      start();
    }
    if (swapping) {
      swap += v / 1.25;
      if (swap >= 1) {
        swapping = false;
        swap = 0;
        now = next;
        next = null;
        shows++;
        kit.tone(bright(now.pic));
      }
    }
    // 手
    if (hand) {
      const [x, y] = water(kit.at);
      if (!hand.drag && Math.hypot(x - hand.x, y - hand.y) > 0.012) hand.drag = true;
      if (hand.drag) {
        const f = 1 - Math.exp(-dt * 26); // 针稍稍拖在手后面，线条才顺
        pull(mix(hand.x, x, f), mix(hand.y, y, f));
        Object.assign(pin, { x: hand.x, y: hand.y, seen: true });
        if ((hand.gone = (hand.gone || 0) + dt) > 0.16 && rush > 0.1) {
          hand.gone = 0;
          splash(hand.x, hand.y, 0.22 + rush * 0.3);
        }
      } else if (kit.at.held > 0.2 && (hand.next -= dt) <= 0) dab();
      for (const p of ops) if (p.drip && p.live) grow(p, dt);
    } else for (const p of ops) if (p.drip && p.live) grow(p, dt);
    // 水面
    rings = rings.filter((q) => (q.t += dt) < 3);
    stirred = Math.max(0, stirred - dt);
    const busy = !kit.calm && (mode !== 'rest' || stirred > 0);
    wet = clamp(wet + (busy ? dt / 0.9 : -dt / 1.1));
    if (!busy && wet < 0.004) {
      wet = 0;
      rings = [];
    }
    pin.on = clamp(pin.on + (pin.seen ? dt / 0.12 : -dt / 0.25));
    pin.seen = false;
    for (const s of [now, next]) if (s?.rich) s.has = Math.min(1, s.has + dt / 0.4);
    rush *= Math.exp(-dt * 7);
    sound.scene(1 - wet * 0.6, (swap > 0.5 ? next : now).i);
    sound.bed('water', wet * 0.05 + Math.max(flow * 0.16, rush * 0.2));
    sound.bed('teeth', flow * 0.1 + rush * 0.05);
    write();
    if (ops.length) bake(mode === 'back' || (mode === 'hold' && !swapping && wait < 0.6 * tempo()), dt);
    if (spec.once && shows >= last && mode === 'rest' && !wet) kit.tell('done');
  };
  /** 编排里的动作到第 t 秒走了几成：梳子起步轻、收得慢；滴下来的一滴先快后慢地摊开 */
  const going = ({ at, dur, by }, clock) => ((t) => (by === 'drop' ? spread(t) : by === 'pen' ? t : by === 'comb' ? mix(t, t * t * (3 - 2 * t), 0.8) : ease(t)))(clamp((clock - at) / dur));
  /** 一滴摊开：半径先快后慢（幅度管的是面积） */
  const spread = (t) => (1 - (1 - t) ** 3) ** 2;
  const grow = (p, dt) => {
    p.t += dt / 0.5;
    p.a = spread(Math.min(1, p.t));
    if (p.t >= 1) p.live = false;
  };
  /** 手底下落一滴 */
  const dab = () => {
    const n = hand.n++;
    ops.push(op(DROP, { x: hand.x, y: hand.y, amt: n ? 0.034 : 0.026, s: (hand.ink + n) % 4, drip: true, t: 0, w: 0.16 }));
    hand.next = 0.34 + Math.min(0.5, n * 0.02);
    splash(hand.x, hand.y, 0.8);
    drip(hand.x);
  };

  const calmNow = () => mode === 'rest' && !wet && !ops.length && !rings.length && !hand;
  const paint = () => {
    const at = where();
    const [A, B] = [now, swapping ? next : now];
    const bg = rgb(A.pic.bg);
    gl.disable(gl.BLEND);
    if (calmNow()) {
      const f = kit.fit(now.pic);
      kit.screen();
      STILL.full({ uPic: now.flat, uBox: [f.x, f.y, f.w, f.h], uCanvas: [kit.W, kit.H], uBg: bg });
      return;
    }
    const strip = new Float32Array(RINGS * 4);
    rings.forEach((q, i) => strip.set([q.x, q.y, q.t, q.amp], i * 4));
    const bars = ops.filter((p) => p.kind === COMB && p.live && p.a > 0 && p.a < 1).slice(-2);
    while (bars.length < 2) bars.push(null);
    const lift = (p) => clamp(Math.min(p.a, 1 - p.a) * 14);
    wave.bind();
    WAVES.full({
      uAt: [...pool(), 1],
      uRings: strip,
      uCanvas: [kit.W, kit.H],
      uTime: kit.time,
      uWet: wet,
      uLane: bars.flatMap((p) => {
        if (!p) return [0, 0, 0, 0];
        const [x, y] = toPool(p.mx * front(p), p.my * front(p));
        return [p.mx, p.my, x * p.mx + y * p.my, lift(p) * 0.6];
      }),
      uSpan: new Float32Array(bars.map((p) => (p ? (p.span * at[2]) / pool()[2] : 0))),
    });
    let top = ops.length;
    while (top > base.n && ops[top - 1].a <= 0) top--;
    trace(live, Math.max(top, fade ? spare.n : 0), base.n, (0.0016 * pool()[2]) / at[2], fade);
    scene.bind();
    const [X, Y, full] = seat();
    const near = at[2] / full; // 镜头退开了多少
    const box = (s) => ((f) => [at[0] + (f.x - X) * near, at[1] + (f.y - Y) * near, f.w * near, f.h * near])(kit.fit(s.pic));
    const [hx, hy] = heart(home);
    const reach = 0.2 + Math.hypot(kit.W / at[2] / 2 + Math.abs(hx), kit.H / at[2] / 2 + Math.abs(hy)) * 0.8;
    LOOK.full({
      uMap: live.map,
      uInk: live.ink,
      uFlatA: A.flat,
      uRichA: A.rich || A.flat,
      uFlatB: B.flat,
      uRichB: B.rich || B.flat,
      uRich: [A.rich ? A.has : 0, B.rich ? B.has : 0],
      uAt: [...at, 1 / scale],
      uBoxA: box(A),
      uBoxB: box(B),
      uCanvas: [kit.W, kit.H],
      uHeart: heart(home),
      uBgA: bg,
      uBgB: rgb(B.pic.bg),
      uInksA: spec.looks[A.i].inks,
      uInksB: spec.looks[B.i].inks,
      uFront: swap * swap * (3 - 2 * swap) * reach,
      uWho: swapping ? 2 : 0,
      uFine: fine,
      uExact: scale === fine,
      uNear: 1 - ease(((full * (1 - near)) / 2 + Math.hypot(at[0] - X, at[1] - Y)) / 1.2), // 镜头动了以后，没动的地方也得按缩小的来取
    });
    const lum = bg[0] * 0.3 + bg[1] * 0.6 + bg[2] * 0.1;
    kit.screen();
    LAST.full({
      uPic: scene,
      uWave: wave,
      uCanvas: [kit.W, kit.H],
      uAt: [...at, 1],
      uPool: [...pool(), 1],
      uWet: wet,
      uPx: kit.dpr / at[2],
      uDark: lum < 0.4 ? 1 : 0,
      uBarA: bars.flatMap((p) => (p ? [p.mx, p.my, front(p), lift(p)] : [0, 0, 0, 0])),
      uBarB: bars.flatMap((p) => (p ? [p.s, p.b, p.span, 0.034] : [1, 0, 0, 0])),
      uBarC: bars.flatMap((p) => (p ? [p.wa * Math.sin(p.wk * front(p) + p.wp), 0.0055, 0, 0] : [0, 0, 0, 0])),
      uPin: [pin.x, pin.y, 0.002 * Math.sin(kit.time * 9), pin.on],
    });
  };

  const rest = () => {
    mode = 'rest';
    score = plan = null;
    ops = [];
    cast = [];
    deep?.free();
    deep = null;
    deepOn = 0;
    base.n = spare.n = fade = 0;
    job = null;
    swapping = want = false;
    swap = 0;
    wet = stirred = rush = 0;
    rings = [];
    pin = { x: 0, y: 0, on: 0, seen: false };
    hand = null;
    shows = round = 0;
    wait = 0;
    now = first;
    home = 0;
    kit.look(0);
    kit.tone(bright(now.pic));
    if (count > 1 && next?.i !== 1) ahead(1).catch(console.error);
    label();
  };

  /* ── 声音 ── */
  Object.assign(sound.voices, {
    /** 一滴水 */
    drip(c, out, t, { f = 500, gain = 0.1, pan: p = 0 }) {
      sound.tone(c, out, t, { f, to: f * 2.5, dur: 0.13, gain, pan: p, bend: 0.07, attack: 0.003 });
      sound.tone(c, out, t + 0.045, { f: f * 1.5, to: f * 3.1, dur: 0.09, gain: gain * 0.4, pan: p, bend: 0.05 });
    },
    /** 倒着放的一滴：由弱到强，忽地收住 */
    pird(c, out, t, { f = 500, gain = 0.1, pan: p = 0 }) {
      sound.tone(c, out, t, { f: f * 2.5, to: f, dur: 0.03, gain: gain * 0.8, pan: p, attack: 0.2, bend: 0.22 });
    },
    /** 颜色荡开 */
    sweep(c, out, t, { gain = 0.2 }) {
      sound.hiss(c, out, t, { from: 380, to: 1900, dur: 1.1, gain, q: 0.7, attack: 0.5 });
      [1, 1.5, 2].forEach((m, i) => sound.tone(c, out, t + 0.1 * i, { f: 330 * m, dur: 1.2, gain: gain * 0.16, attack: 0.3 }));
    },
    /** 归位：很轻的一声铃 */
    home(c, out, t, { f = 880, gain = 0.07 }) {
      sound.voices.bell(c, out, t, { f, gain, dur: 2.6 });
      sound.voices.bell(c, out, t + 0.09, { f: f * 1.5, gain: gain * 0.5, dur: 2.2 });
    },
  });
  const brook = (freq, q, rate, deepness) => (c, out) => {
    const s = c.createBufferSource();
    s.buffer = sound.noise(c);
    s.loop = true;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q;
    for (const m of [1, 2.7]) {
      const o = c.createOscillator();
      const by = c.createGain();
      o.frequency.value = rate * m;
      by.gain.value = deepness / m;
      o.connect(by).connect(f.frequency);
      o.start();
    }
    s.connect(f).connect(out);
    s.start();
  };
  Object.assign(sound.beds, { water: brook(720, 0.9, 0.7, 330), teeth: brook(3300, 1.6, 7.3, 900) });
  sound.room(0.35);

  if (count > 1) await ahead(1);
  if (kit.ui) kit.hint(kit.t('hint'), 9);

  // 演示：静一秒，梳一遍，停一停，退回去。几张画就一张张换过去，换到最后一张为止
  const legs = Math.max(1, count - 1);
  const HEAD = 1;
  const pass = () => spec.seconds + (count > 1 ? 1.25 / tempo() : 0);
  const forth = FORTH / tempo();
  const GAP = 1.4;
  let leg = -1;
  return {
    step,
    paint,
    rest,
    size,
    quiet: calmNow,
    waiting: () => {
      if (want) return loaded.get((now.i + 1) % count);
      const s = [now, next].find((x) => x && !x.rich && x.dress);
      return s?.dress;
    },
    move(at) {
      const [x, y] = water(at);
      const d = Math.hypot(at.vx, at.vy) / Math.max(kit.pics[0].w, kit.pics[0].h);
      if (!hand && !kit.calm && at.seen && (!pin.hx || Math.hypot(x - pin.hx, y - pin.hy) > 0.035)) {
        [pin.hx, pin.hy] = [x, y];
        splash(x, y, clamp(d * 0.3, 0.1, 0.42));
      }
    },
    press(at) {
      poked = true;
      if (mode === 'comb' || mode === 'back' || mode === 'hold') {
        settle();
        plan = null;
      }
      const [x, y] = water(at);
      hand = { x, y, n: 0, next: 0, ink: Math.floor(dice() * 4), op: null, drag: false };
      enter('free');
      splash(x, y, 0.6);
    },
    release() {
      if (!hand) return;
      if (!hand.drag && !hand.n) dab(); // 轻点一下：一滴
      if (hand.op) hand.op.live = false;
      hand = null;
      wait = 0;
      if (kit.ui && !told) {
        told = true;
        kit.hint(kit.t('back'), 6);
      }
    },
    /** 滚轮拨时间：往下退，往上再梳回去 */
    wheel(d) {
      if (hand || (mode === 'rest' && !ops.length)) return;
      if (mode !== 'back') smooth();
      if (mode !== 'back') return;
      way = 0;
      wait = 1.2;
      far = clamp(far + clamp(d * 0.0006, -0.03, 0.03), 0, 0.995);
      label();
    },
    shown: () => (swap > 0.5 ? next : now).pic,
    state: () => ({ mode, ops: ops.length, base: base.n, deep: !!deep, pic: now.i, wet, far }),
    demo: {
      seconds: HEAD + legs * (pass() + GAP) - GAP + 2,
      look: Array.from({ length: legs }, (_, n) => HEAD + n * (pass() + GAP)).flatMap((t) => [t + forth + 0.35, t + pass() - (BACK * 0.31) / tempo()]),
      run(t, dt) {
        kit.idle = 0;
        if (spec.once) return;
        if (t < dt) leg = -1;
        const n = Math.floor((t - HEAD) / (pass() + GAP));
        if (n > leg && n < legs && mode === 'rest') {
          leg = n;
          start();
        }
      },
    },
  };
});
