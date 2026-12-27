/* 尘埃。几十万粒的位置和快慢都记在显卡里，每一帧往前推一点：一股一股的气流、大小涡流、重力、纸面真的在推着它们走，
   只有最后一小段才各回各位。一粒从哪个字的哪一点来、落在画的哪一格，出发前排好（assign），路上不再变。
   坐标和纸面一样：原点在画脚下，x 向右，y 顺着纸往上，z 离开纸面，单位是画布像素 */
const codimgDust = async (kit, { CAM }) => {
  const { gl, spec } = kit;
  const { MOST } = codimgDust;
  const IDLE = 900; // 这么多粒不进画，在旁边飘

  /* ── 噪声：可平铺，四个通道是四份不同的 ── */
  const noise = (() => {
    const N = 256;
    const r = kit.rng(spec.seed + 90);
    const L = Float32Array.from({ length: 4096 }, () => r() * 6.2832);
    const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
    const perlin = (o, n, x, y) => {
      const [i, j] = [Math.floor(x), Math.floor(y)];
      const [u, v] = [x - i, y - j];
      const g = (a, b) => ((w) => Math.cos(w) * (x - a) + Math.sin(w) * (y - b))(L[(((a % n) * 73 + (b % n) * 179) * 7 + o * 977) & 4095]);
      const [p, q] = [fade(u), fade(v)];
      return (g(i, j) * (1 - p) + g(i + 1, j) * p) * (1 - q) + (g(i, j + 1) * (1 - p) + g(i + 1, j + 1) * p) * q;
    };
    const d = new Uint8Array(N * N * 4);
    for (let c = 0; c < 4; c++)
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          const f = perlin(c * 5, 6, (x / N) * 6, (y / N) * 6) + 0.42 * perlin(c * 5 + 1, 13, (x / N) * 13, (y / N) * 13);
          d[(y * N + x) * 4 + c] = kit.clamp(0.5 + f * 0.62) * 255;
        }
    const T = kit.tex(N, N, { repeat: true, data: d });
    /** 同一张噪声，在主线程里看一眼：u v 是第几块，c 是哪个通道 */
    T.look = (u, v, c = 0) => {
      const [x, y] = [(u - Math.floor(u)) * N, (v - Math.floor(v)) * N];
      const [i, j] = [Math.floor(x), Math.floor(y)];
      const [p, q] = [x - i, y - j];
      const at = (a, b) => d[(((b + j) & 255) * N + ((a + i) & 255)) * 4 + c] / 255;
      return (at(0, 0) * (1 - p) + at(1, 0) * p) * (1 - q) + (at(0, 1) * (1 - p) + at(1, 1) * p) * q;
    };
    return T;
  })();

  const DUST = codimgDust.TIMES;
  const GALE = `
const mat3 TURN=mat3(.36,.48,-.8,-.8,.6,0.,.48,.64,.6);
// 风里的涡：三个方向各看另外两个坐标，所以不会凭空多出或少掉风
vec3 gale(vec3 p,float t){vec3 v=vec3(0.);float a=1.;
 for(int i=0;i<4;i++){vec2 d=vec2(.021,-.034)*t*(1.+float(i)*.7);
  v+=a*(vec3(wob(p.yz+d).r,wob(p.zx-d.yx).g,wob(p.xy+d.yx).b)-.5);p=TURN*p*2.13+.37;a*=.7;}
 return v;}`;
  const DICE = `
uniform int uSeed;
uvec3 pcg(uvec3 v){v=v*1664525u+1013904223u;v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;v^=v>>16u;v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;return v;}
vec3 dice(int i,uint k){return vec3(pcg(uvec3(uint(i),k,uint(uSeed))))/4294967295.;}
vec3 bell(vec3 r,vec3 s){return sqrt(-2.*log(max(r,1e-5)))*cos(6.2832*s);}`;

  /* 排队：aFix = 家在纸上哪里、第几份、什么时候落定；aDest = 落在画的哪一点、粗细、哪一股 */
  const ASSIGN = kit.progSoon(
    `${DUST}${DICE}uniform ivec2 uGrid;uniform int uHomes,uHop;uniform highp sampler2D uHome;uniform sampler2D uArt;uniform float uOpen;
out vec4 oFix,oDest;
void main(){int i=gl_VertexID;vec3 r=dice(i,1u),s=dice(i,2u);
 int c=int(uint(i)*uint(uHop)%uint(uGrid.x*uGrid.y));
 vec2 u=(vec2(c%uGrid.x,c/uGrid.x)+.5+(r.xy-.5)*.96)/vec2(uGrid.xy);
 if(uOpen>0.)for(uint n=0u;n<12u&&textureLod(uArt,u,uOpen-1.).a<.5;n++)u=dice(i,20u+n).xy; // 透明底的画：空的地方不去
 // 归哪一股：离哪一股的去处近就归哪一股，边界揉乱
 vec2 q=u*vec2(1.,uTall),w=q+(vec2(wob(q*.33+.5).r,wob(q*.33+.13).g)-.5)*.5+(s.xy-.5)*.13;
 int k=0;float near=1e9;for(int j=0;j<uK;j++){float d=length(w-uPuff[j].xy*vec2(1.,uTall));if(d<near){near=d;k=j;}}
 float rank=(float(k)+min(r.z,.9999))/float(uK);
 int h=int(rank*float(uHomes));
 vec2 home=texelFetch(uHome,ivec2(h%1024,h/1024),0).xy+(dice(i,3u).xy-.5)*.7;
 oFix=vec4(home,rank,max(landAt(u)+.38*s.z*s.z,outAt(rank)+1.45+.5*s.z));
 oDest=vec4(u,s.x,float(k)+min(s.y,.999));
 gl_Position=vec4(0.);}`,
    null,
    ['oFix', 'oDest'],
  );

  const STEP = kit.progSoon(
    `layout(location=0) in vec4 aPos;layout(location=1) in vec4 aVel;layout(location=2) in vec4 aFix;layout(location=3) in vec4 aDest;
${DUST}${DICE}${GALE}uniform vec4 uBend[${MOST}];uniform float uDt,uTime,uWhole;uniform int uIdle;uniform int uGo;out vec4 oPos,oVel;
void main(){
 int i=gl_VertexID;vec3 x=aPos.xyz,v=aVel.xyz,x0=x;float st=aPos.w,k=aVel.w,t=uT,dt=uDt;
 vec3 r=dice(i,5u),g=bell(dice(i,6u),dice(i,7u));
 vec2 u=aDest.xy;float coarse=aDest.z,W=uPic.z,H=uPic.w,S=.5*(W+H);int pack=int(aDest.w);
 vec3 home=vec3(aFix.xy,0.),X=body(u);
 if(uGo==1){
  float born=outAt(aFix.z),land=aFix.w;
  if(i<uIdle&&t>=min(land,4.2)&&st>.5&&st<1.5){ // 没进画的那些，在旁边慢慢飘；有一缕从词的空位一直升到画脚下
   vec3 to;float p=fract(r.y+uTime*.05*(.6+r.x));
   if(i%3==0)to=mix(home,vec3(X.x*.55,0.,0.)+OUT*W*.01,p*p*(3.-2.*p))+vec3(sin(p*9.+r.z*6.)*.012,.0,sin(p*3.1416)*.07+.01*g.x)*W;
   else{vec2 e=u-.5;e/=max(max(abs(e.x),abs(e.y)),.05)*2.;to=body(.5+e*vec2(1.+.16*r.x*r.x,1.+.12*r.x*r.x))+OUT*W*.16*(r.z-.25)+gale(X/S*.8+r,uTime*.35)*W*.16;to.z=max(to.z,uEm*.2);}
   if(i%3==0&&(p<.02||p>.98)&&length(to-x)>W*.1)x=to;
   x+=(to-x)*(1.-exp(-dt*1.4));v=(x-x0)/max(dt,1e-4);
  }else if(st>.5&&st<1.5||st>2.5||st<.5&&t>=born){
   if(st<.5){st=1.;x=x0=home;}
   if(t>=land&&i>=uIdle){x=X;st=2.;v=vec3(0.);k=1.;}
   else{
    st=1.;
    vec3 D=body(uPuff[pack].xy),B=uBend[pack].xyz,Q[2];
    float lag=.34*r.x*r.x,p=mix(1.7,3.6,r.y),wide=r.z<.09?2.6:1.;
    for(int j=0;j<2;j++){ // 这一股现在到哪儿、下一刻到哪儿
     float s=clamp((t+dt*float(j)-born)/(land-born),0.,1.);s=clamp((s-lag*(1.-s))/(1.-lag*(1.-s)),0.,1.);
     float e=1.-pow(1.-s,p);
     float fan=e*e*(3.-2.*e),rise=mix(e,fan,.4),in_=mix(1.,1.-smoothstep(0.,.5,e),uWhole);
     vec4 sway=wob(vec2(e*.3-t*.13+float(pack)*.37,float(pack)*.21+t*.03))-.5; // 柱子自己也在扭
     Q[j]=vec3(mix(home.x*in_,D.x,fan),mix(home.yz*vec2(in_,1.),D.yz,rise))+B*sin(3.1416*pow(e,.85))
      +vec3(sway.r*1.1,abs(sway.b)*.5,sway.g*.8)*W*e*(1.-e)*2.6
      +(X-D)*smoothstep(.2,1.,e)+(g.x*vec3(1.,0.,0.)+g.y*UP+g.z*OUT)*W*wide*(.016+.1*e)*pow(1.-e,.8);
    }
    float s=(t-born)/(land-born),left=land-t,hold=smoothstep(1.5,.15,left);
    vec3 wind=gale(x/S*.34+vec3(0.,0.,-t*.06)+g*.011,uTime*1.6+3.)*S*mix(3.1,1.6,coarse*coarse)*smoothstep(0.,.1,s)*(1.-.93*hold);
    // 绕着柱子转
    float n=dot(x,OUT),spin=uBend[pack].w*(1.-hold)*smoothstep(0.,.2,s);
    wind+=spin*(vec3(-n,0.,0.)+OUT*x.x*.8);
    if(wind.y<0.)wind.y*=mix(-.3,1.,smoothstep(.1,.45,s)); // 刚出来的时候只往上钻，不往下边窜
    x+=Q[1]-Q[0]+wind*dt+(Q[0]-x)*(1.-exp(-dt*mix(.7,3.,s*s)));
    x+=(X-x)*(1.-exp(-dt*hold*2.6/(left+.02)));
    x.z=max(x.z,0.);
    v=(x-x0)/max(dt,1e-4);
    if(s>.08+.42*r.y)k=min(1.,k+dt*9.);
   }
  }
 }else{
  float melt=meltAt(u)-.09*log(max(r.x,1e-3)),back=backAt(aFix.z)-.35*r.y;
  if(st>1.5&&st<2.5&&t>=melt){st=3.;x-=UP*sagAt(u,t)*H;}
  if(st>.5&&st<1.5)st=3.;
  if(st>2.5){
   float top=H*mix(.42,2.3,coarse*coarse)*(.62+.8*wob(vec2(x.x/W*1.1+.2,t*.12)).g),g0=3.4*H;
   float pull=smoothstep(back-1.9-.6*wob(x.xy/S*.4+.3).a,back-.8,t);
   if(st<3.5){ // 塌下来：贴着画面往下滑，细的被风托着飘在前头
    bool face=dot(x,UP)>uPic.y-H;
    vec3 down=face?-UP:vec3(0.,-.25,-1.);
    vec3 air=gale(x/S*.5,uTime*1.4)*S*mix(1.5,.35,coarse)+OUT*W*mix(.34,.1,coarse)*(face?1.:0.);
    float near=smoothstep(.22*H,0.,x.z);
    air+=vec3(x.x*1.3+g.x*W*.16,-W*(.25+.4*r.z),W*.16*(1.-coarse))*near;
    v+=(down*top+air-v)*(1.-exp(-dt*g0/top));
    x+=v*dt;
    if(x.z<=0.){x.z=0.;st=4.;float far=abs(v.z)*mix(.75,.2,coarse)*(.3+1.4*r.y*r.y);v=vec3(v.x*.5+g.x*far*.55,(r.x<.22?.5:-1.)*far+g.y*W*.1,0.);}
   }else{
    v*=exp(-dt*3.6);x+=v*dt;
   }
   if(pull>0.){ // 贴着纸往字里收
    float left=back-t;vec2 to=home.xy-x.xy;
    float bend=(wob(x.xy/S*.42+(r.xy-.5)*.1).r-.5)*6.*(.65+.7*r.z)*smoothstep(uEm*.5,W*.4,length(to))*smoothstep(0.,.7,left); // 各粒拐的弯不一样，不然全挤成一根细弧
    x.xy+=mat2(cos(bend),sin(bend),-sin(bend),cos(bend))*to*(1.25/(left+.02))*dt*pull;
    x.z=mix(x.z,uEm*.25*r.z*smoothstep(0.,W*.3,length(to)),1.-exp(-dt*5.*pull));
    v=(x-x0)/max(dt,1e-4);
   }
   if(t>back-1.25+.9*r.y)k=max(0.,k-dt*8.);
   if(t>=back){st=0.;x=home;v=vec3(0.);k=0.;}
  }
 }
 oPos=vec4(x,st);oVel=vec4(v,k);gl_Position=vec4(0.);}`,
    null,
    ['oPos', 'oVel'],
  );

  const DRAW = kit.progSoon(
    `layout(location=0) in vec4 aPos;layout(location=1) in vec4 aVel;layout(location=2) in vec4 aFix;layout(location=3) in vec4 aDest;
${CAM}${DUST}${DICE}${GALE}${codimgDust.LIT}uniform sampler2D uArt;uniform vec3 uInk,uTint;uniform vec4 uHold;uniform float uUnit,uTime;uniform int uIdle;uniform sampler2D uMist;uniform float uCell,uLod,uShut,uAlpha,uFew,uThick;uniform int uGo,uPass;
out vec4 vCol;flat out float vPx;
void main(){
 int i=uPass==1?gl_InstanceID:gl_VertexID;float st=aPos.w,t=uT,coarse=aDest.z;vec3 r=dice(i,9u),x=st<.5?vec3(aFix.xy,0.):aPos.xyz;
 float k=aVel.w,a=1.,tail=1.,px=uCell*mix(.62,1.,coarse);bool idle=i<uIdle&&uGo==1&&t>4.2;
 if(coarse>.9)px*=1.+1.5*r.x;
 if(uGo==1){
  float born=outAt(aFix.z),land=aFix.w;
  if(st<.5){float w=t-crackAt(aFix.z);px=min(px,uCell*.62);a=smoothstep(0.,.1,w)*step(r.x,uFew)*uThick;vec3 g=bell(r.zxy,dice(i,10u));w=max(w,0.);x.xy+=g.xy*uEm*(.006+.05*w*w);x.z+=abs(g.z)*uEm*.1*w*w;x.xy+=(r.yz-.5)*uEm*.05*sin(uTime*(7.+5.*r.x)+r.y*6.3)*smoothstep(.1,.4,w);}
  else if(st<1.5){float s=(t-born)/(land-born);a=mix(.6,1.,max(coarse*coarse,s))*mix(coarse>.86?1.:.16,1.,smoothstep(0.,.3,s));px=mix(px,uCell*1.25,smoothstep(.75,1.,s));}
  else{px=uCell*1.35;a=1.-smoothstep(land+.5,land+.8,t);
   if(uHold.z>0.){ // 手指底下的画化回尘埃，绕着手指打转
    vec4 Q=spot(x);vec2 q=(Q.xy/Q.w*.5+.5)*uRes-uHold.xy;float l=uHold.z*smoothstep(1.,.2,length(q)/uUnit);q/=uNear.x;
    float w=uHold.w*l*l;vec2 e=mat2(cos(w),sin(w),-sin(w),cos(w))*q-q;
    a=max(a,smoothstep(0.,.12,l));px=mix(px,uCell*mix(1.15,1.85,coarse),l)*uNear.x;
    x+=vec3(e.x,0.,0.)+UP*e.y+(gale(x/uPic.z*1.3,uTime*1.2)*.05+OUT*.03*r.x)*uPic.z*l*l;}
  }
  if(idle){k=1.;px=uCell*mix(.9,1.5,coarse);a=mix(1.,.75*(.35+.65*r.x),smoothstep(4.2,5.4,t));if(i%3==0){float p=fract(dice(i,5u).y+uTime*.05*(.6+dice(i,5u).x));k=smoothstep(.2,.7,p+(r.y-.5)*.4);a*=smoothstep(0.,.08,p)*smoothstep(1.,.86,p);}}
 }else{
  float back=backAt(aFix.z)-.35*r.y;
  if(st<.5)a=(1.-smoothstep(back+.12,back+.4,t))*step(r.x,uFew)*uThick;
  else if(st<2.5){a=t>meltAt(aDest.xy)-.12?1.:0.;px=uCell*1.3;x-=UP*sagAt(aDest.xy,t)*uPic.w;}
  else a=mix(.55,.95,coarse);
  if(i<uIdle){float q=smoothstep(0.,.7,t);a*=mix(.75*(.35+.65*r.x),1.,q);px=mix(uCell*mix(.9,1.5,coarse),px,q);k=1.;} // 刚才还在旁边飘着的，接着原来的浓淡
 }
 vec4 art=textureLod(uArt,aDest.xy,uLod);
 if(art.a<.1)a=0.;
 if(uGo==0&&st>2.5)a*=mix(step(r.x,uFew)*uThick,1.,smoothstep(uEm*.5,uEm*4.,length(x-vec3(aFix.xy,0.)))); // 字里装不下这么多，挨近了就并进墨里
 vec3 ink=mix(uInk,uTint,r.z<.1?.75:0.)*(.86+.34*r.y);
 vec3 c=mix(ink,art.rgb/max(art.a,.01)*mix(1.,.92+.16*r.y,1.-step(1.5,st)*step(st,2.5)),k);
 vec4 P=spot(x);
 px/=P.w;
 {vec2 q=P.xy/P.w*.5+.5;c=lit(c,textureLod(uMist,q,0.).a-textureLod(uMist,q+vec2(-.035,.03),0.).a);}
 if(uPass==1){ // 飞得快的，拖成一道细线
  vec4 B=spot(x-aVel.xyz*uShut);vec2 d=(P.xy/P.w-B.xy/B.w)*uRes*.5;float l=length(d);
  if(l<2.2)a=0.;
  a*=clamp(px*1.6/l,.05,1.)*1.3;
  if(gl_VertexID==1){P=B;tail=.25;}
 }else{
  vec4 B=spot(x-aVel.xyz*uShut);float l=length((P.xy/P.w-B.xy/B.w)*uRes*.5);
  a*=1.-smoothstep(1.6,5.,l)*.75;
 }
 a*=uAlpha;
 if(px<1.){a*=px*px;px=1.;}
 vPx=px;gl_PointSize=px;
 gl_Position=a<.004?vec4(2.,2.,2.,1.):P;
 vCol=vec4(c,1.)*min(a,1.)*tail;}`,
    `in vec4 vCol;flat in float vPx;out vec4 o;uniform int uPass;
void main(){float m=1.;if(uPass==0&&vPx>2.){vec2 q=gl_PointCoord*2.-1.;m=smoothstep(1.,.45,dot(q,q));}o=vCol*m;}`,
  );
  // 抽一部分尘埃画在一张小图里，抹开就是看不清颗粒的灰。uAir 0：顺着光落在纸上的影子；1：半空里带颜色的灰
  const SHADE = kit.progSoon(
    `layout(location=0) in vec4 aPos;layout(location=1) in vec4 aVel;layout(location=2) in vec4 aFix;layout(location=3) in vec4 aDest;${CAM}${DUST}
uniform float uDot,uAir,uWeight,uLod;uniform int uGo,uIdle;uniform sampler2D uArt;uniform vec3 uInk;out vec4 vCol;
void main(){vec3 x=aPos.xyz;float st=aPos.w,a=uWeight;bool on=st>.5&&(st<1.5||st>2.5);
 vec4 P=spot(uAir>.5?x:vec3(x.xy+x.z*vec2(.34,-.42),0.));
 if(uGo==1){float born=outAt(aFix.z),s=(uT-born)/(aFix.w-born);a*=mix(.15,1.,smoothstep(0.,.3,s))*(uAir>.5?1.-.8*smoothstep(.7,1.,s):1.);}
 else{if(uAir>.5&&st>3.5)a*=.5;a*=.06+.94*smoothstep(uEm*.4,uEm*6.,length(x-vec3(aFix.xy,0.)));}
 if(gl_VertexID<uIdle)a*=uGo==1?1.-smoothstep(4.2,5.5,uT):smoothstep(0.,.9,uT); // 看画时只剩它们，那时候不画灰
 vec4 art=textureLod(uArt,aDest.xy,uLod);
 gl_PointSize=max(1.,uDot/P.w);if(uAir<.5)a/=1.+x.z*uDot*.012;
 gl_Position=on&&art.a>.1?P:vec4(2.,2.,2.,1.);vCol=vec4(mix(uInk,art.rgb/max(art.a,.01),aVel.w),1.)*a;}`,
    `in vec4 vCol;out vec4 o;void main(){vec2 q=gl_PointCoord*2.-1.;o=vCol*smoothstep(1.,.2,dot(q,q));}`,
  );
  const [assign, move, draw, shade] = await Promise.all([ASSIGN, STEP, DRAW, SHADE]);

  /* ── 缓冲 ── */
  const feed = gl.createTransformFeedback();
  let n = 0; // 这一趟一共几粒
  let live = 0; // 现在还算着几粒：机器跟不上就少算一些
  let cap = 0;
  let [fix, state, sims, views] = [null, [], [], []];
  let cur = 0;
  const run = (prog, vao, out, count) => {
    gl.bindVertexArray(vao);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feed);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, out);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, count);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
    gl.bindVertexArray(null);
  };
  const size = (want) => {
    n = live = want;
    if (want <= cap) return;
    for (const b of [fix, ...state]) if (b) gl.deleteBuffer(b);
    for (const v of [...sims, ...views]) gl.deleteVertexArray(v);
    cap = want;
    const room = () => kit.buffer(cap * 32, gl.DYNAMIC_COPY);
    [fix, state] = [room(), [room(), room()]];
    const list = (b, div) => [[0, b, 4, { stride: 32, div }], [1, b, 4, { stride: 32, off: 16, div }], [2, fix, 4, { stride: 32, div }], [3, fix, 4, { stride: 32, off: 16, div }]]; // prettier-ignore
    sims = state.map((b) => kit.vao(list(b, 0)));
    views = state.map((b) => kit.vao(list(b, 1)));
  };
  let common = {};
  /** 照着 landWay、meltWay 在主线程里粗粗走一遍，看它们最小最大是多少 */
  const span = (tall, [ex, ey]) => {
    const [land, melt] = [[], []];
    for (let j = 0; j <= 40; j++)
      for (let i = 0; i <= 28; i++) {
        const [x, v] = [i / 28, j / 40];
        const y = v * tall;
        land.push((Math.hypot(x - ex, y - ey * tall) / Math.hypot(1, tall)) * 0.9 + 1.3 * noise.look(x * 0.21 + 0.37, y * 0.21 + 0.37, 3) + 0.5 * noise.look(x * 0.6 + 0.11, y * 0.6 + 0.11, 2));
        melt.push(v ** 0.9 * 0.84 + 0.42 * noise.look(x * 0.3 + 0.71, y * 0.1 + 0.71, 0) + 0.3 * noise.look(x * 0.9 + 0.2, y * 0.3 + 0.2, 1) + 0.16 * noise.look(x * 2.6 + 0.4, y * 1.7 + 0.4, 2));
      }
    return [land, melt].flatMap((l) => ((lo) => [lo, 1 / (Math.max(...l) - lo)])(Math.min(...l)));
  };
  const D = {
    noise,
    GLSL: DUST,
    get n() {
      return live;
    },
    /** 出发前排队。plan：{ count, cols, rows, pic, lean, eye, em, tall, homes, home, art, open, seed, puff, bend, k } */
    ready(plan) {
      size(plan.count);
      common = { uPic: plan.pic, uLean: plan.lean, uEye: plan.eye, uEm: plan.em, uTall: plan.tall, uCrack: plan.crack, uSpan: span(plan.tall, plan.eye), uNoise: noise, uSeed: plan.seed, uWhole: plan.whole ? 1 : 0, uIdle: IDLE, uPuff: plan.puff, uBend: plan.bend, uK: plan.k };
      let step = 7919;
      while (plan.cols % step === 0 || plan.rows % step === 0) step = 7907;
      assign.set({ ...common, uGrid: [plan.cols, plan.rows], uHop: step, uHomes: plan.homes, uHome: plan.home, uArt: plan.art || noise, uOpen: plan.art && plan.open ? 1 + plan.lod : 0 });
      run(assign, null, fix, n);
      // 起点：都在字里
      gl.bindBuffer(gl.ARRAY_BUFFER, state[0]);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(n * 8));
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      cur = 0;
    },
    /** few：只算飘着的那些（画已经落定，别的都不动了） */
    step({ go, t, dt, few }) {
      if (kit.q < 1) live = Math.min(live, Math.floor(n * (kit.q < 0.7 ? 0.45 : 0.7)));
      move.set({ ...common, uT: t, uDt: dt, uTime: kit.time, uGo: go ? 1 : 0 });
      run(move, sims[cur], state[1 - cur], few ? IDLE : live);
      cur = 1 - cur;
    },
    /** 时间表要的那些数 */
    get times() {
      return common;
    },
    draw(cam, o) {
      const set = { ...cam, ...common, uT: o.t, uGo: o.go ? 1 : 0, uArt: o.art, uInk: o.ink, uTint: o.tint, uCell: o.cell, uLod: o.lod, uShut: o.shut, uAlpha: o.alpha ?? 1, uHold: o.hold, uUnit: o.unit || 1, uTime: kit.time, uFew: o.few, uThick: o.thick, uMist: o.mist, uSoot: o.soot };
      if (!o.idle) {
        draw.set({ ...set, uPass: 1 });
        gl.bindVertexArray(views[cur]);
        gl.drawArraysInstanced(gl.LINES, 0, 2, Math.floor(live * 0.75));
      }
      draw.set({ ...set, uPass: 0 });
      gl.bindVertexArray(sims[cur]);
      gl.drawArrays(gl.POINTS, 0, o.idle ? IDLE : live);
      gl.bindVertexArray(null);
    },
    /** air：半空里的灰；不写就是纸上的影子。part：几粒里抽一粒 */
    shade(cam, o) {
      shade.set({ ...cam, ...common, uT: o.t, uGo: o.go ? 1 : 0, uArt: o.art, uInk: o.ink, uLod: o.lod + 2, uDot: o.dot, uWeight: o.weight, uAir: o.air ? 1 : 0 });
      gl.bindVertexArray(sims[cur]);
      gl.drawArrays(gl.POINTS, 0, Math.floor(live / o.part));
      gl.bindVertexArray(null);
    },
  };
  return D;
};

codimgDust.MOST = 12; // 最多几股
/* 一团灰朝光的一面亮，背光的一面暗。深色的要拉开才看得出厚薄；浅色的点到为止，亮处才不发白，
   白纸上背光处是颜色变浓（uSoot.x），不是掺黑（uSoot.y），不然像沾了煤灰 */
codimgDust.LIT = `uniform vec2 uSoot;
vec3 lit(vec3 c,float l){return l>0.?c*(1.+l*mix(.75,.1,smoothstep(.2,.8,dot(c,vec3(.3,.6,.1))))):pow(max(c,0.),vec3(1.-l*uSoot.x))*(1.+l*uSoot.y);}`;
/* 时间表：几段着色器都照它走。第几份（rank）是字里的次序，0 最先碎、最先走、也最先回来 */
codimgDust.TIMES = `
uniform sampler2D uNoise;
uniform vec4 uCrack,uSpan,uPic,uPuff[${codimgDust.MOST}];uniform vec2 uLean,uEye;uniform int uK;uniform float uT,uEm,uTall;
#define UP vec3(0.,uLean.y,uLean.x)
#define OUT vec3(0.,-uLean.x,uLean.y)
vec4 wob(vec2 p){return textureLod(uNoise,p,0.);}
// 画里的一点在哪儿
vec3 body(vec2 u){return vec3(uPic.x+u.x*uPic.z,(uPic.y-u.y*uPic.w)*uLean.yx);}
// 第几份尘埃什么时候走：一股一股的，一股里先猛后疏
float outAt(float rank){float f=clamp(rank,0.,.99999)*float(uK);vec4 p=uPuff[int(f)];return p.z+p.w*pow(fract(f),1.7);}
// 第几份什么时候从字里碎出来
float crackAt(float rank){return min(uCrack.x+uCrack.y*rank,outAt(rank)-.06);}
// 画里这一点什么时候落定：主角先，边上后，一片一片地。uSpan 把噪声拉到正好占满这一段时间，哪张画都一样长
float landWay(vec2 u){vec2 q=u*vec2(1.,uTall);
 return length(q-uEye*vec2(1.,uTall))/length(vec2(1.,uTall))*.9+1.3*wob(q*.21+.37).a+.5*wob(q*.6+.11).b;}
float landAt(vec2 u){return 3.1+1.85*clamp((landWay(u)-uSpan.x)*uSpan.y,0.,1.);}
// 画里这一点什么时候化：从顶上开始，边沿像融雪，有的地方先塌下来一大块
float meltWay(vec2 u){vec2 q=u*vec2(1.,uTall);
 return pow(max(0.,u.y),.9)*.84+.42*wob(q*vec2(.3,.1)+.71).r+.3*wob(q*vec2(.9,.3)+.2).g+.16*wob(q*vec2(2.6,1.7)+.4).b;}
float meltAt(vec2 u){return .2+1.95*clamp((meltWay(u)-uSpan.z)*uSpan.w,0.,1.);}
// 化之前先软：往下坠几成（按画的高）。越挨近画脚坠得越少，不在底边挤成一条线
float sagAt(vec2 u,float t){float s=smoothstep(-.8,.05,t-meltAt(u))*smoothstep(0.,.4,t);return .03*s*s*min(1.,(1.-u.y)*8.);}
// 第几份尘埃什么时候回到字里
float backAt(float rank){return uCrack.z+uCrack.w*rank;}`;
