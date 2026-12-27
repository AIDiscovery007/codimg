/* 黑洞。整个画面只由两样东西决定：洞心在哪、吞到第几秒（T）。按住 T 往前，松手 T 往回，
   没有一样东西是逐帧累积的，所以能停、能倒流，一粒不差。
   画：每个屏幕像素按透镜公式反着找它看到的是画上哪一点。
   粉末：每粒的轨道有闭式解，正着算到屏幕上。
   吸积盘：每个像素顺着弯过的视线找它和盘面的交点，也有闭式解；翻到黑影上方的背面、贴着下缘的细线都是算出来的 */
codimgStage(async (kit) => {
  const { gl, spec, clamp, mix } = kit;
  const count = kit.pics.length;
  const END = 9; // T 的终点。各阶段的时刻都按 9 秒的谱子写，实际快慢由 seconds 定
  const FROM = 0.65; // 第一粒脱落
  const SPAN = 5.3; // 从第一粒到最后一粒脱落
  const LIFE = 2.5; // 一粒从脱落到落进洞里，最多几秒
  const LAG = 0.16; // 脱落的先后里，花纹和偶然占几成
  const WIND = 2.6; // 绕得多紧：半径每缩到 1/e，转过多少弧度
  const TILE = 64; // 粉末按 64×64 一块分好，每帧只画正在飘的几块
  const lum = ([r, g, b]) => r * 0.3 + g * 0.6 + b * 0.1;
  const soft = (a, b, x) => ((x = clamp((x - a) / (b - a))), x * x * (3 - 2 * x));
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

  /* ── 噪声：可平铺，两个通道是两份不同的 ── */
  const noise = (() => {
    const N = 256;
    const r = kit.rng(spec.seed + 40);
    const L = Float32Array.from({ length: 8192 }, () => r() * 6.2832);
    const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
    const perlin = (o, n, x, y) => {
      const [i, j] = [Math.floor(x), Math.floor(y)];
      const [u, v] = [x - i, y - j];
      const g = (a, b) => ((w) => Math.cos(w) * (x - a) + Math.sin(w) * (y - b))(L[(((a % n) * 73 + (b % n) * 179) * 7 + o * 977) & 8191]);
      const [p, q] = [fade(u), fade(v)];
      return (g(i, j) * (1 - p) + g(i + 1, j) * p) * (1 - q) + (g(i, j + 1) * (1 - p) + g(i + 1, j + 1) * p) * q;
    };
    const d = new Uint8Array(N * N * 4);
    for (let c = 0; c < 4; c++) {
      const f = new Float32Array(N * N);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) for (let o = 0, n = 4, a = 1; o < 5; o++, n *= 2, a *= 0.55) f[y * N + x] += a * perlin(c * 5 + o, n, (x / N) * n, (y / N) * n);
      // 拉平成均匀分布：0 到 1 各处一样多，后面拿它当门槛、当先后都好用
      const rank = Uint32Array.from(f.keys()).sort((a, b) => f[a] - f[b]);
      rank.forEach((i, k) => (d[i * 4 + c] = Math.floor((k / (N * N)) * 256)));
    }
    return kit.tex(N, N, { filter: 'mip', repeat: true, data: d }).mips();
  })();
  const sharp = gl.getExtension('EXT_texture_filter_anisotropic');

  /* ── 着色器 ── */
  const LENS = `
const float PI=3.14159265;
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
// 盘的亮部先在这里收一道，颜色再浅的画也留得住一圈圈的纹理
vec3 tame(vec3 c){float m=max(c.r,max(c.g,c.b));return c*1.36*(1.-exp(-m*.95))/max(m,1e-3);}
float twist(float a,float E2,float th2){return a*E2/(th2+.2*E2);} // 越靠近洞，画被拖着转得越多`;
  const BORN = `
uniform sampler2D uBirth;
float born(ivec2 c){vec2 b=texelFetch(uBirth,c,0).rg;return (b.x*65280.+b.y*255.)/65535.*${END.toFixed(1)};}
float glowing(float left){return exp(-max(left,0.)/.13);} // 临脱落前烧亮；脱落后从这个亮度接着走`;

  // 每一粒什么时候脱落：离洞越近越早，再顺着它将来要走的螺线分出一缕一缕，最后加上每粒自己的早晚
  const seedling = kit.prog(
    null,
    `out vec4 o;uniform vec4 uDom;uniform vec2 uHole;uniform float uFar,uSeed;uniform sampler2D uNoise;
uint mixu(uint h){h^=h>>16;h*=0x7feb352du;h^=h>>15;h*=0x846ca68bu;h^=h>>16;return h;}
void main(){ivec2 c=ivec2(gl_FragCoord.xy);vec2 d=uDom.xy+(vec2(c)+.5)*uDom.z-uHole;
 float r=length(d)/uFar,l=log(r+.015),a=(atan(d.y,d.x)+${WIND.toFixed(2)}*l)/6.2831853;
 vec2 s=vec2(uSeed*.317,uSeed*.173);
 float n=textureLod(uNoise,vec2(a*2.,l*.22)+s,0.).r*.42+textureLod(uNoise,vec2(a*7.,l*.55)+s,0.).g*.3+textureLod(uNoise,vec2(a*19.,l*1.5)+s,0.).b*.17+textureLod(uNoise,vec2(a*3.,l*4.)+s,0.).a*.11;
 uint h=mixu(uint(c.x)*73856093u^uint(c.y)*19349663u^uint(uSeed*911.));float r1=float(h&65535u)/65535.;h=mixu(h+77u);float r2=float(h&255u)/255.;
 float w=clamp(smoothstep(.2,.8,n)*.74+.26-r1*r1*r1*.26,0.,1.);
 float b=${FROM.toFixed(2)}+${SPAN.toFixed(2)}*(pow(min(r,1.),.85)*${(1 - LAG).toFixed(2)}+${LAG.toFixed(2)}*w);
 float v=floor(b/${END.toFixed(1)}*65535.+.5),hi=floor(v/256.);
 o=vec4(hi,v-hi*256.,floor(fract(r1*61.7)*255.),floor(r2*255.))/255.;}`,
  );

  const scene = kit.prog(
    null,
    `in vec2 v;out vec4 o;
uniform sampler2D uBase,uFine,uEmber,uNoise;
uniform vec2 uRes,uShake,uTilt;uniform vec4 uView,uDom,uHole,uDisc;uniform ivec2 uGrid;uniform vec3 uBg,uMean,uShock;
uniform float uT,uSwirl,uRoll,uFineOn,uFeed,uDusk,uLight,uFlash,uRing,uDpr;
${LENS}${BORN}
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec3 ember(vec2 p){return textureLod(uEmber,clamp((p-uView.xy)/uView.zw,.02,.98),0.).rgb;}
// 深空：画自己的颜色留下一点点余晖，再撒几颗星。都在「源」坐标里，所以也被透镜弯着
vec3 sky(vec2 p,float foot){
 vec2 q=(p-uHole.xy)/uRes.y,o2=max(abs((p-uView.xy)/uView.zw-.5)-.38,0.);float n=textureLod(uNoise,q*.55+.3,0.).r,m=textureLod(uNoise,q*1.3+.7,0.).g;
 vec3 c=vec3(.008,.009,.014)+ember(p)*(.012+.075*n*n*n*(.4+m))*exp(-dot(o2,o2)*5.);
 for(int k=0;k<3;k++){float s=(26.+34.*float(k))*uDpr;vec2 g=p/s+float(k)*17.3,i=floor(g);float h=hash(i);
  if(h>.80){vec2 w=vec2(hash(i+3.1),hash(i+7.7))*.7+.15;float d=length((g-i-w)*s),r=(.5+.55*fract(h*51.))*uDpr;
   float b=pow(fract(h*97.),5.)*.95+.10;r=max(r,foot*.6);c+=mix(vec3(1.),ember(p),.45)*b*exp(-d*d/(r*r))*(.75+.25*sin(uT*2.+h*90.));}}
 return c;}
// 盘面上一点的光。X 向右，Z 往后，单位是洞的半径；foot 是这个像素盖住多大一块
vec4 disc(float X,float Z,float foot){
 float x=length(vec2(X,Z)),xo=uDisc.y;if(x<2.6||x>xo*1.1||uDisc.z<=0.)return vec4(0.);
 float ph=atan(-Z,X),lx=log(x),om=5.2*pow(3./x,1.5),fr=foot/x;
 vec3 sum=vec3(0.);float den=0.;
 // 里圈转得比外圈快，花纹越绕越紧：两套花纹轮流重来，一套淡出一套淡入，就一直是新鲜的
 for(int k=0;k<2;k++){float u=uT/2.2+.5*float(k),p=fract(u),id=floor(u)*2.+float(k),w=1.-abs(2.*p-1.);
  float a=ph-om*(p-.5)*2.2-uT*.35,t=a/6.2831853;
  vec2 A=vec2(1.,1.1),B=vec2(2.,5.),C=vec2(3.,17.);
  #define N(K,ch) textureLod(uNoise,vec2(t,lx)*K+vec2(id*.37,id*.61),log2(256.*fr*max(K.x*.16,K.y)+.01)).ch
  float n1=N(A,r),n2=N(B,g),n3=N(C,b);
  float s=n1*.35+n2*.4+n3*.25;s=smoothstep(.16,.8,s);
  float r0=uFeed*(.35+.85*n2+.25*n3),f=a+${WIND.toFixed(2)}*lx+n3*1.4;
  sum+=ember(uHole.xy+r0*vec2(cos(f+uRoll),sin(f+uRoll)))*(.22+1.35*s)*w;den+=(.10+1.2*s)*w;}
 float body=smoothstep(2.7,3.5,x)*(1.-smoothstep(.46,1.,x/xo));
 float ve=.46*sqrt(3./x),toward=X/x*uTilt.y,dop=pow(1.+ve*toward,3.2);
 float hot=(.30+1.55*pow(3.2/x,1.5))*uDisc.w;
 vec3 c=sum*hot*dop*(1.+toward*ve*vec3(-.35,.0,.42));c=tame(c);
 float al=clamp(body*den*1.25,0.,.97)*uDisc.z;
 return vec4(c*al,al);}
void main(){
 vec2 px=v*uRes-uShake,d=px-uHole.xy;float th=length(d)+1e-3,E2=uHole.z*uHole.z,Rs=uHole.w;vec2 dir=d/th;
 float sh=(th-uShock.x)/uShock.z,push=uShock.y*exp(-sh*sh);
 float be=th-push-E2/th;vec2 src=uHole.xy+rot(-twist(uSwirl,E2,th*th))*dir*be;
 vec2 gx=dFdx(src),gy=dFdy(src),fw=max(abs(gx)+abs(gy),1e-3);
 vec2 uv=(src-uView.xy)/uView.zw;
 vec4 t=textureLod(uBase,uv,0.);
 // 没挪动的像素用正好一比一的那张，挪动了的用高倍的：慢慢换，静止和动起来接得上
 if(uFineOn>0.)t=mix(t,textureGrad(uFine,uv,gx/uView.zw*.75,gy/uView.zw*.75),uFineOn*smoothstep(0.,1.2,length(src-px)));
 vec2 e=clamp(.5+min(src-uView.xy,uView.xy+uView.zw-src)/fw,0.,1.);float cov=e.x*e.y;
 vec3 art=t.rgb+uBg*(1.-t.a),col=mix(uBg,art,cov);float emit=0.;
 if(uT>0.){
  float foot=max(length(gx),length(gy));vec3 deep=sky(src,min(foot,6.*uDpr));
  vec2 g=(src-uDom.xy)/uDom.z-.5;ivec2 i=ivec2(floor(g));vec2 f=g-floor(g);float al=0.,left=0.;
  for(int k=0;k<4;k++){ivec2 q=ivec2(k&1,k>>1);float w=(q.x==1?f.x:1.-f.x)*(q.y==1?f.y:1.-f.y),b=born(clamp(i+q,ivec2(0),uGrid-1))-uT;
   if(b>0.){al+=w;left+=w*glowing(b);}}
  if(uLight>.5)col=mix(deep,col+col*left/max(al,1e-3)*.55,al);
  else col=mix(mix(uBg,deep,uDusk),mix(deep,art+art*left/max(al,1e-3)*.55,al),cov);
 }
 if(Rs>0.){
  float rs=Rs/2.6;vec2 q=rot(-uRoll)*d/rs;float h=-q.y,t2=dot(q,q);
  float w=mix(1.,uTilt.x+2.*uTilt.y*h/t2,1.),Zb=h/w,Xb=q.x*(1.-2.*Zb*uTilt.y/t2),Zf=h/uTilt.x;
  float fb=min(length(vec2(fwidth(Xb),fwidth(Zb))),3.),ff=min(length(vec2(fwidth(q.x),fwidth(Zf))),3.);
  float out_=clamp((th-Rs)+.5,0.,1.);
  if(Zb>0.&&uDisc.z>0.){vec4 b=disc(Xb,Zb,fb);col=col*(1.-b.a)+b.rgb;emit=b.a;}
  col*=out_;emit*=out_;
  // 贴着黑影的光子环：一条细亮线，外面托着一层薄光
  vec3 hue=ember(uHole.xy+dir*max(uFeed*.5,Rs*4.));float line=max(.018*Rs,.8*uDpr),x=(th-Rs*1.012)/line,side=1.+.55*q.x/sqrt(t2)*uDisc.z;
  float ring=exp(-x*x),halo=exp(-max(th-Rs,0.)/(Rs*.16))*out_;
  col+=mix(hue,vec3(1.),.35)*(ring*1.5+halo*.22)*side*uRing;emit=max(emit,(ring+halo*.3)*uRing);
  if(h<0.&&uDisc.z>0.){vec4 b=disc(q.x,Zf,ff);col=col*(1.-b.a)+b.rgb;emit=max(emit,b.a);}
 }
 // 收成的那个点，和扫过去的一圈光
 if(uFlash>0.){float s=uRes.y*.0065,k=s/(th+s*.35);float ray=exp(-abs(d.y)/(s*.35))*exp(-abs(d.x)/(uRes.y*.16));
  col+=mix(uMean,vec3(1.),.55)*uFlash*(k*k*1.6+ray*.7);emit=max(emit,uFlash*min(1.,k*k+ray));}
 float wave=uShock.y>0.?(exp(-sh*sh*40.)+.2*exp(-sh*sh*2.))*min(1.,uShock.y/(uRes.y*.02)):0.;col+=mix(uMean,vec3(1.),.3)*wave*.6;emit=max(emit,wave*.5);
 o=vec4(col,min(emit,1.));}`,
  );

  // 一粒粉末。前半程还在画的平面里，越往里越倒进倾斜的盘面；在洞后面的一半过透镜，被抬到黑影上方
  const dust = kit.prog(
    `uniform sampler2D uBase,uEmber,uNoise;
uniform vec2 uRes,uShake,uTilt;uniform vec4 uView,uDom,uHole,uDisc;uniform ivec2 uGrid,uTiles;uniform vec3 uBg;
uniform float uT,uSwirl,uRoll,uFar,uDpr;
out vec4 vC;flat out vec3 vP;
${LENS}${BORN}
void main(){
 gl_Position=vec4(-9.,-9.,9.,1.);gl_PointSize=1.;vC=vec4(0.);vP=vec3(0.);
 int id=gl_VertexID/${TILE * TILE},k=gl_VertexID%${TILE * TILE};ivec2 c=ivec2(id%uTiles.x,id/uTiles.x)*${TILE}+ivec2(k%${TILE},k/${TILE});
 if(c.x>=uGrid.x||c.y>=uGrid.y)return;
 float a=uT-born(c);if(a<0.||a>${LIFE.toFixed(2)})return;
 vec2 r12=texelFetch(uBirth,c,0).ba;float r1=r12.x,r2=r12.y,r3=fract(r1*17.31+r2*5.77);
 vec2 p0=uDom.xy+(vec2(c)+.5)*uDom.z,d=rot(-uRoll)*(p0-uHole.xy);float r0=length(d)+1e-3,f0=atan(d.y,d.x);
 float fall=mix(1.35,2.05,r1*.65+.35*min(1.,r0/uFar)),s=a*a/(a+.42)/fall;if(s>=1.)return;
 float shrink=pow(1.-s,.66667),r=r0*shrink,L=-log(shrink),rs=uHole.w/2.6,Rd=uDisc.x;
 float g=smoothstep(0.,1.,L/log(max(r0/Rd,1.6))),f=f0+${WIND.toFixed(2)}*L;
 float x=r/max(rs,1e-3),keep=smoothstep(2.6,4.2,x);if(keep<=0.)return;
 // 一路上的扰动：挨着的粒一起飘，拉成丝
 float loose=smoothstep(0.,.9,a);vec2 n=textureLod(uNoise,p0/uRes.y*vec2(1.7)+vec2(a*.05,-a*.04),0.).rg-.5,n2=textureLod(uNoise,p0/uRes.y*6.3+a*.09,0.).ba-.5;
 r*=1.+(n.x*.22+n2.x*.10+(r2-.5)*.06)*loose;f+=(n.y*.28+n2.y*.14)*loose;
 float ci=cos(f),si=sin(f),ti=g,cs=mix(1.,uTilt.x,ti),sn=uTilt.y*ti;
 vec2 b=vec2(r*ci,r*si*cs-(r3-.5)*r*.05*g);float back=-r*si*sn;
 float E2=uHole.z*uHole.z*(1.-g)+2.*rs*max(back,0.)*g,bl=length(b)+1e-3,root=sqrt(bl*bl+4.*E2),th=.5*(bl+root);
 vec2 q=rot(uRoll+twist(uSwirl,E2,th*th)*(1.-g))*(b/bl)*th+uHole.xy;
 float mu=th/bl*.5*(1.+bl/root); // 透镜把它放大了多少
 if(back>0.)keep*=smoothstep(uHole.w,uHole.w*1.05,th);
 vec2 uv=(p0-uView.xy)/uView.zw;vec4 t=uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.?vec4(0.):textureLod(uBase,uv,0.);
 vec3 c0=t.rgb+uBg*(1.-t.a),em=textureLod(uEmber,clamp(uv,.02,.98),0.).rgb;
 float ve=.46*sqrt(3./max(x,3.)),to=ci*uTilt.y*g,dop=pow(1.+ve*to,3.2);
 float hot=mix(1.,.6+1.7*pow(3.4/max(x,3.4),1.2),g);
 vec3 own=c0*(1.+.55*glowing(a*.8)); // 和画上临脱落的亮度接上
 float lit=max(c0.r,max(c0.g,c0.b));
 vec3 col=mix(own,mix(c0,em*(.5+.8*lit),.5+.3*g)*(1.1+.5*r2*r2),loose*(.35+.65*g))*hot*mix(1.,dop,g)*(1.+to*ve*vec3(-.35,0.,.42));col=mix(col,tame(col)*1.08,g);
 // 盘面本身会接手发光，粉末进了盘就只留一部分当闪动的颗粒
 float few=smoothstep(.15,.8,g),stay=r3<.24?1.:1.-few;keep*=stay*mix(1.,.5,few);
 float size=uDom.z*mix(1.,.62+.75*r2,loose)*clamp(sqrt(mu),1.,2.6);
 q+=uShake;vC=vec4(col*keep,keep*(1.-.8*g));
 vP=vec3(q.x,uRes.y-q.y,size);gl_PointSize=ceil(size)+2.;gl_Position=vec4(q.x/uRes.x*2.-1.,1.-q.y/uRes.y*2.,0.,1.);}`,
    `in vec4 vC;flat in vec3 vP;out vec4 o;void main(){vec2 d=clamp(.5+vP.z*.5-abs(gl_FragCoord.xy-vP.xy),0.,min(1.,vP.z));o=vC*d.x*d.y;}`,
  );
  const bright = kit.prog(null, `in vec2 v;out vec4 o;uniform sampler2D uPic;void main(){vec4 s=texture(uPic,vec2(v.x,1.-v.y));float m=max(s.r,max(s.g,s.b));o=vec4(min(s.rgb*max(s.a*.8,max(0.,m-1.)/max(m,1e-3)),vec3(6.)),1.);}`);
  // 压亮部时整个颜色一起压，红的还是红的；只有特别亮的才泛一点白。1 以内原样放行，画的颜色一点不变
  const last = kit.prog(
    null,
    `in vec2 v;out vec4 o;uniform sampler2D uPic,uBloom;uniform float uGlow;uniform vec2 uRes;uniform vec3 uDark;
void main(){vec2 u=vec2(v.x,1.-v.y);vec3 c=texture(uPic,u).rgb,b=texture(uBloom,u).rgb*uGlow;
 // 光晕照不进黑影，黑影才够黑
 b*=1.-.8*smoothstep(uDark.z,uDark.z*.8,length(v*uRes-uDark.xy));c+=b*(1.-.5*min(c,1.));
 float m=max(c.r,max(c.g,c.b));if(m>1.)c=mix(c/m,vec3(1.),.6*(1.-exp(-(m-1.)*.34)));
 o=vec4(c+(fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5)/255.,1.);}`,
  );
  const calm = kit.prog(
    `uniform vec4 uBox;uniform vec2 uRes;out vec2 u;void main(){u=vec2(gl_VertexID&1,gl_VertexID>>1);vec2 p=(uBox.xy+u*uBox.zw)/uRes;gl_Position=vec4(p.x*2.-1.,1.-p.y*2.,0.,1.);}`,
    `in vec2 u;out vec4 o;uniform sampler2D uPic;void main(){o=texture(uPic,u);}`,
  );

  /* ── 画 ── */
  /** 盘和余晖用的颜色：画缩得很小再柔化，鲜艳的地方说话更响，不然一整圈平均下来全是灰的 */
  const embers = async (i) => {
    const p = kit.pics[i];
    const k = 72 / Math.max(p.w, p.h);
    let px;
    let w;
    let h;
    const t = await kit.sheet(i, k, {
      also(im, y) {
        px ||= new Uint8ClampedArray(im.width * Math.round(p.h * k) * 4 + im.width * 16);
        w = im.width;
        h = Math.max(h || 0, y + im.height);
        px.set(im.data, y * w * 4);
      },
    });
    t.drop();
    let a = new Float32Array(w * h * 4);
    for (let j = 0; j < w * h; j++) {
      const c = [0, 1, 2].map((n) => px[j * 4 + n] / 255);
      const [hi, lo] = [Math.max(...c), Math.min(...c)];
      const g = (px[j * 4 + 3] / 255) * (0.015 + (hi - lo) ** 2 * 1.6 + 0.05 * hi * (hi - lo));
      a.set([c[0] * g, c[1] * g, c[2] * g, g], j * 4);
    }
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const b = new Float32Array(a.length);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
          for (let s = -7; s <= 7; s++) {
            const q = (clamp(y + s * dy, 0, h - 1) * w + clamp(x + s * dx, 0, w - 1)) * 4;
            const e = Math.exp((-s * s) / 11);
            for (let n = 0; n < 4; n++) b[(y * w + x) * 4 + n] += a[q + n] * e;
          }
      a = b;
    }
    const out = new Uint8Array(w * h * 4);
    const top = [...Array(w * h).keys()].map((j) => Math.max(a[j * 4], a[j * 4 + 1], a[j * 4 + 2]) / Math.max(1e-6, a[j * 4 + 3])).sort((x, y) => x - y)[Math.floor(w * h * 0.9)] || 1;
    const mean = [0, 0, 0];
    // 透明、全灰的地方自己没有主意，跟着整张画的颜色走
    const all = [0, 1, 2, 3].map((n) => a.reduce((t, v, j) => (j % 4 === n ? t + v : t), 0));
    const lean = (all[3] / (w * h)) * 0.06 + 1e-9;
    const tint = (j) => [0, 1, 2].map((n) => (a[j * 4 + n] + (all[n] / Math.max(1e-9, all[3])) * lean) / (a[j * 4 + 3] + lean));
    const gray = [...Array(w * h).keys()].map((j) => ((c) => 1 - Math.min(...c) / Math.max(1e-3, ...c))(tint(j))).sort((x, y) => x - y)[Math.floor(w * h * 0.8)];
    const rich = gray < 0.04 ? 1 : clamp(0.72 / gray, 1.1, 2.4); // 淡彩的画也绕得出有颜色的光；本来就是黑白的不硬加
    for (let j = 0; j < w * h; j++) {
      let c = tint(j);
      const m = Math.max(1e-3, ...c);
      const v = 0.5 + 0.5 * Math.min(1, m / top); // 暗的画也要有光
      c = c.map((x) => clamp(1 - Math.min(0.86, (1 - x / m) * rich)) * v);
      c.forEach((x, n) => ((out[j * 4 + n] = x * 255), (mean[n] += x / (w * h))));
      out[j * 4 + 3] = 255;
    }
    return { tex: kit.tex(w, h, { data: out }), mean };
  };
  const shelf = new Map();
  /** 第 i 张：先要正好一比一的那张和颜色，高倍的随后到 */
  const load = (i) => {
    if (shelf.has(i)) return shelf.get(i);
    const A = { i, base: null, fine: null, ember: null, bg: rgb(kit.pics[i].bg) };
    A.light = lum(A.bg) > 0.3;
    A.ready = (async () => {
      const box = kit.fit(kit.pics[i]);
      A.base = await (i ? kit.sheet(i, box.k) : kit.first());
      A.ember = await embers(i);
      return A;
    })();
    A.full = A.ready.then(() => finer(A));
    A.full.catch(console.error);
    shelf.set(i, A);
    return A;
  };
  const finer = async (A) => {
    const p = kit.pics[A.i];
    const k = kit.fit(p).k;
    const cap = kit.low ? 4e6 : 11e6;
    const want = k * Math.min(2.5, Math.sqrt(cap / (p.w * p.h * k * k)), kit.maxTex / Math.max(p.w, p.h) / k);
    if (A.fine && Math.abs(A.fine.k / want - 1) < 0.2) return A;
    const t = await kit.sheet(A.i, want, { filter: 'mip' });
    if (sharp) {
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    }
    A.fine?.drop();
    A.fine = t;
    if (count > 1 && A.i > 1) kit.shut(A.i);
    return A;
  };
  let art = load(0);
  await art.ready;
  let next = count > 1 ? load(1) : art;

  /* ── 状态 ── */
  let T = 0;
  let rate = 0; // T 正在以多快走，带惯性
  let auto = 0; // 按钮或自己演：1 一路吞到底
  let grabbed = false; // 有手按着
  let fresh = false; // 按下了，还没开始吞
  let spit = false; // 正在喷出新画
  let boom = 9; // 喷出来以后过了几秒：冲击波用
  let p = 0; // 小洞现身了几成
  let pv = 0;
  let dip = 0; // 按下去的那一沉
  let dipped = 0;
  let hole = [...spec.spots[0].at]; // 洞心，原图坐标
  let speed = [0, 0];
  let show = null; // 自己演：在画上游走
  let rested = 0; // 停稳几秒了：演示照它放下一张
  let eaten = 0; // 吞过几张了
  let poked = false;
  let taught = false;
  const born = kit.target(4, 4, { filter: 'nearest' });
  let dom = { x: 0, y: 0, g: 1, w: 1, h: 1, far: 1, tiles: [1, 1], pass: [] };

  /** 洞心在画布上的位置 */
  const spot = () => [kit.view.x + hole[0] * kit.view.k, kit.view.y + hole[1] * kit.view.k];
  /** 定好洞心以后：每一粒的脱落时刻 */
  const sow = () => {
    const f = kit.view;
    const [cx, cy] = spot();
    // 浅色的页面也是画的一部分，跟着一起被剥掉；深色的页面本来就近乎黑，慢慢换成夜空就行
    const box = art.light ? [0, 0, kit.W, kit.H] : [f.x, f.y, f.w, f.h];
    const most = kit.low ? 5e5 : 2.1e6 * (kit.q < 0.7 ? 0.5 : 1);
    const g = Math.max(kit.dpr > 1.4 ? 4 / 3 : 1, Math.sqrt((box[2] * box[3]) / most));
    const [w, h] = [Math.ceil(box[2] / g), Math.ceil(box[3] / g)];
    const far = Math.max(...[[0, 0], [1, 0], [0, 1], [1, 1]].map(([a, b]) => Math.hypot(box[0] + a * box[2] - cx, box[1] + b * box[3] - cy)));
    const tiles = [Math.ceil(w / TILE), Math.ceil(h / TILE)];
    const when = (r) => FROM + SPAN * (1 - LAG) * Math.min(1, r / far) ** 0.85;
    const pass = [];
    for (let j = 0; j < tiles[1]; j++)
      for (let i = 0; i < tiles[0]; i++) {
        const [x0, y0, s] = [box[0] + i * TILE * g - cx, box[1] + j * TILE * g - cy, TILE * g];
        const near = Math.hypot(Math.max(x0, 0, -x0 - s), Math.max(y0, 0, -y0 - s));
        pass.push(when(near), when(Math.hypot(Math.max(Math.abs(x0), Math.abs(x0 + s)), Math.max(Math.abs(y0), Math.abs(y0 + s)))) + SPAN * LAG + LIFE);
      }
    dom = { x: box[0], y: box[1], g, w, h, far, tiles, pass };
    gl.disable(gl.BLEND);
    born.size(w, h).bind();
    seedling.full({ uDom: [dom.x, dom.y, g, 0], uHole: [cx, cy], uFar: far, uSeed: spec.seed + art.i * 7, uNoise: noise });
    kit.screen();
  };

  /** 盘的外缘，画布像素 */
  const rimOf = () => Math.min(0.4 * kit.H, 0.455 * kit.W) * spec.mass;
  /** 这一刻的黑洞：半径、透镜强弱、盘多大多亮 */
  const body = () => {
    const unit = Math.min(kit.W, kit.H);
    const small = 0.024 * unit * p * (1 - 0.3 * dip);
    const big = rimOf();
    const grow = kit.ease(T / 3.4) * (1 + 0.06 * soft(3, 7.5, T));
    const shut = soft(7.7, 8.85, T);
    const Rs = (mix(small * (1 - 0.35 * Math.sin(Math.PI * clamp(T / 0.8)) ** 2), big / 4.6, grow)) * (1 - shut) ** 1.4;
    const ripe = soft(1.1, 3.6, T);
    const burnt = soft(7.2, 8.7, T);
    return {
      Rs,
      E: Rs * 1.82,
      rim: mix(7.5, 12, ripe) * (1 - 0.6 * burnt),
      disc: soft(0.5, 1.5, T) * (1 - soft(8.3, 8.85, T)),
      glow: mix(0.7, 1, ripe) * (1 + 0.9 * soft(7.6, 8.6, T)),
      swirl: mix(0.35, 0.85, grow),
      flash: Math.max(soft(8.1, 8.8, T) * (1.4 + 0.6 * soft(8.7, 9, T)), 3 * Math.exp(-boom * 5) * +(boom < 2) * clamp(1 - Rs / (0.03 * unit))),
      ripe,
    };
  };

  /* ── 声音 ── */
  Object.assign(kit.sound.beds, {
    /** 低沉的轰鸣：几个挨得很近的音互相拍打，再叠一层中频的气流，手机上也听得见 */
    hum(c, out) {
      const f = c.createBiquadFilter();
      Object.assign(f, { type: 'lowpass' });
      f.frequency.value = 620;
      for (const [hz, g] of [[55, 0.5], [55.7, 0.5], [110.4, 0.34], [164.3, 0.2], [221.5, 0.16], [329, 0.08]]) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = hz;
        const a = c.createGain();
        a.gain.value = g;
        o.connect(a).connect(f);
        o.start();
      }
      f.connect(out);
      const s = c.createBufferSource();
      s.buffer = kit.sound.noise(c);
      s.loop = true;
      const b = c.createBiquadFilter();
      b.type = 'bandpass';
      b.frequency.value = 420;
      b.Q.value = 1.1;
      const wob = c.createOscillator();
      const by = c.createGain();
      wob.frequency.value = 0.21;
      by.gain.value = 170;
      wob.connect(by).connect(b.frequency);
      const a = c.createGain();
      a.gain.value = 1.5;
      s.connect(b).connect(a).connect(out);
      s.start();
      wob.start();
    },
  });
  Object.assign(kit.sound.voices, {
    /** 按下去的一沉 */
    sink(c, out, t, { gain = 0.22 }) {
      kit.sound.tone(c, out, t, { f: 210, to: 58, dur: 0.9, gain, attack: 0.02 });
      kit.sound.tone(c, out, t, { f: 420, to: 130, dur: 0.5, gain: gain * 0.3, attack: 0.02 });
    },
    /** 喷出来：一声闷响，一片亮的余音 */
    burst(c, out, t, { gain = 0.36 }) {
      const { tone, hiss } = kit.sound;
      tone(c, out, t, { f: 190, to: 42, dur: 1.5, gain, attack: 0.004 });
      tone(c, out, t, { f: 380, to: 120, dur: 0.5, gain: gain * 0.4, attack: 0.003 });
      hiss(c, out, t, { from: 1400, to: 260, dur: 1.1, gain: gain * 0.5, q: 0.6, attack: 0.004 });
      [523.3, 784, 1046.5, 1174.7, 1568, 2093].forEach((f, i) => tone(c, out, t + 0.05 + i * 0.045, { f, dur: 2.6 - i * 0.22, gain: gain * 0.075, attack: 0.03, pan: ((i % 3) - 1) * 0.6 }));
    },
  });
  kit.sound.room(0.55);

  /* ── 时间 ── */
  const TEMPO = END / spec.seconds;
  /** T 走多快。最壮观的那一阵慢下来；倒流快一倍，快回到原画时轻轻收住；喷的时候先快后慢 */
  const pace = (t, way, out) => (way > 0 ? TEMPO * (1 - 0.36 * soft(3.6, 4.4, t) * (1 - soft(5, 5.8, t))) : way < 0 ? -(out ? 0.95 + 2.7 * soft(0, 4, t) + 2.2 * soft(6.3, 8.6, t) : 0.6 + 1.7 * TEMPO * soft(0, 1.6, t)) : 0);
  const drift = (s, way, out, dt) => {
    s.rate += (pace(s.T, way, out) - s.rate) * (1 - Math.exp(-dt * 8));
    s.T = clamp(s.T + s.rate * dt, 0, END);
    if (s.T <= 0 && way <= 0) s.rate = 0;
    return s;
  };
  const way = () => (grabbed || auto > 0 ? 1 : T > 0 ? -1 : 0);
  let said = '';
  const label = () => {
    const k = way() > 0 ? 'back' : 'eat';
    if (k !== said) kit.main(kit.t((said = k)), act);
  };
  const start = () => {
    kit.hint('');
    sow();
    T = 1e-4;
    rate = 0;
    kit.sound.play('sink');
  };
  /** 洞停在哪。窗口窄的时候往中间靠，光盘才不会有半边在窗外；用户自己指定的不动 */
  const berth = (i) => {
    const { at, own } = spec.spots[i];
    if (own) return at;
    const f = kit.fit(kit.pics[i]);
    const need = rimOf() * 0.93;
    const x = f.x + at[0] * f.k;
    return [(need * 2 > kit.W ? kit.W / 2 : clamp(x, need, kit.W - need)) - f.x, at[1] * f.k].map((v) => v / f.k);
  };
  /** 去挑好的那个地方，到了就开始吞 */
  const go = () => {
    show = { t: 0, to: berth(art.i), path: null };
  };
  function act() {
    poked = true;
    if (way() > 0) {
      auto = 0;
      grabbed = false;
      kit.sound.play('whoosh', { gain: 0.16, dur: 1.4, from: 1900, to: 260 });
    } else if (T > 0) {
      auto = 1;
      spit = false;
    } else if (!show) go();
    label();
  }
  /** 自己演时走的路：从画外进来，路过主体，停到边上。u 从 0 到 1 */
  const roam = (i, u) => {
    const { w, h } = kit.pics[i];
    const at = berth(i);
    const { busy } = spec.spots[i];
    const side = at[0] < w / 2 ? 1 : -1; // 从对面进来
    const P = [[w * (0.5 + 0.62 * side), h * 0.2], [w * (0.5 + 0.34 * side), h * 0.24], busy, [mix(busy[0], at[0], 0.75), Math.min(h * 0.8, busy[1] + h * 0.17)], at];
    const x = kit.ease(u) * 0.35 + 0.65 * u * u * (3 - 2 * u);
    const s = Math.min(3.9999, x * 4);
    const j = Math.floor(s);
    const f = s - j;
    const q = (n) => P[clamp(n, 0, 4)];
    return [0, 1].map((c) => {
      const [a, b, d, e] = [q(j - 1)[c], q(j)[c], q(j + 1)[c], q(j + 2)[c]];
      return 0.5 * (2 * b + (d - a) * f + (2 * a - 5 * b + 4 * d - e) * f * f + (3 * b - 3 * d + e - a) * f ** 3);
    });
  };
  const ROAM = 2.4;

  const swap = () => {
    // 换画：洞在屏幕上的位置不变
    const [x, y] = spot();
    auto = 0;
    grabbed = false;
    spit = true;
    boom = 0;
    eaten++;
    if (count > 1) {
      const old = art;
      art = next;
      kit.look(art.i);
      next = load((art.i + 1) % count);
      for (const [i, A] of shelf)
        if (A !== art && A !== next && A !== old && i) {
          shelf.delete(i);
          A.full.then(() => [A.base, A.fine, A.ember.tex].forEach((t) => t?.drop()));
        }
    }
    hole = [(x - kit.view.x) / kit.view.k, (y - kit.view.y) / kit.view.k];
    sow();
    kit.sound.play('burst');
  };
  const isReady = new WeakSet();
  const track = (A) => A.ready.then(() => isReady.add(A));

  const step = (dt) => {
    const at = kit.at;
    boom += dt;
    dipped *= Math.exp(-dt * 5);
    dip += (dipped - dip) * (1 - Math.exp(-dt * 16));
    if (at.down && fresh) {
      const v = Math.hypot(at.vx, at.vy) * kit.view.k;
      // 边按边拖只是带着洞走；停下来才开始吞
      if (T > 0 || (at.held > 0.14 && v < 0.35 * kit.H)) {
        fresh = false;
        grabbed = true;
        auto = 0;
        spit = false;
        show = null;
        if (T <= 0) start();
        if (!taught) kit.hint(kit.t('let'), 4);
        taught = true;
      }
    }
    // 自己演
    if (show && T <= 0) {
      show.t += dt;
      if (show.path != null ? show.t >= ROAM : (p < 0.2 && show.t < 0.1 && ((hole = [...show.to]), true)) || show.t > 0.9) {
        hole = [...show.to];
        show = null;
        auto = 1;
        start();
      }
    } else if (show) show = null;
    rested = T <= 0 && !show && !at.down ? rested + dt : 0;
    if (T <= 0 && !show && !acting) {
      if (spec.once && eaten >= Math.max(1, count - 1)) kit.tell('done');
      else if (kit.due(spec.auto * (poked ? 1 : 0.6), 1)) show = { t: 0, to: berth(art.i), path: art.i };
    }

    const w = way();
    if (w || rate) {
      const s = drift({ T, rate }, w, spit, dt);
      [T, rate] = [s.T, s.rate];
      if (T >= END && w > 0) {
        if (isReady.has(next)) swap(); // 下一张还没好就停在那个亮点上等
      } else if (T <= 0 && w <= 0) {
        rate = 0;
        if (spit) kit.sound.whole(art.i);
        spit = false;
      }
    }
    // 小洞：带一点惯性跟着手
    const want = T > 0 || at.seen || show ? 1 : 0;
    pv += ((want - p) * 120 - pv * 17) * dt;
    p = Math.max(0, p + pv * dt);
    if (!want && p < 0.004) p = pv = 0;
    if (T <= 0) {
      const lift = kit.touch && !acting && at.down ? (58 * kit.dpr) / kit.view.k : 0; // 手指会挡住洞，往上让一点
      const to = show ? (show.path == null ? show.to : roam(show.path, show.t / ROAM)) : at.seen ? [(at.px - kit.view.x) / kit.view.k, (at.py - kit.view.y) / kit.view.k - lift] : hole; // 换过画，at.x 还是上一张的坐标，从画布位置重新算
      if (p < 0.06 && want && !(show && show.path == null)) {
        hole = [...to];
        speed = [0, 0];
      } else
        for (let c = 0; c < 2; c++) {
          speed[c] += ((to[c] - hole[c]) * 260 - speed[c] * 29) * dt;
          hole[c] += speed[c] * dt;
        }
    }
    label();
    // 声音跟着 T 走，倒流时自然反着来
    const b = soft(0.2, 3.4, T) * (1 - soft(7.6, 8.9, T));
    const flying = soft(0.6, 2, T) * (1 - soft(6, 8, T)) * clamp(Math.abs(rate) / TEMPO, 0, 1.6);
    const sweep = T > 0 ? 0 : clamp(Math.hypot(...speed) / Math.max(kit.pics[art.i].w, 1) / 2) * p;
    kit.sound.scene(1 - soft(0.4, 3, T), art.i);
    kit.sound.bed('hum', b * 0.115 + sweep * 0.02);
    kit.sound.bed('rustle', flying * 0.12 + sweep * 0.05);
  };

  /* ── 画一帧 ── */
  const canvas = kit.target(4, 4, { format: 'rgba16f' });
  const half = kit.target(4, 4, { format: 'rgba16f' });
  const still = () => T <= 0 && p <= 0 && boom > 2.2;
  let tone = null;
  const paint = () => {
    const f = kit.view;
    const night = soft(1.6, 3.6, T);
    const lightNow = art.light && night < 0.5;
    if (lightNow !== tone) kit.tone((tone = lightNow));
    gl.disable(gl.BLEND);
    if (still()) {
      kit.screen();
      gl.clearColor(...art.bg, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      calm.set({ uBox: [f.x, f.y, f.w, f.h], uRes: [kit.W, kit.H], uPic: art.base });
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disable(gl.BLEND);
      return;
    }
    const B = body();
    const [cx, cy] = spot();
    const k = Math.min(1, kit.q + 0.1, Math.sqrt((kit.low ? 1.8e6 : 5.4e6) / (kit.W * kit.H)));
    canvas.size(kit.W * k, kit.H * k);
    half.size(canvas.w / 2, canvas.h / 2);
    const res = [kit.W, kit.H];
    const angle = (spec.tilt * Math.PI) / 180;
    const quake = kit.calm ? 0 : B.ripe * (1 - soft(8, 8.8, T)) * 0.9 * kit.dpr;
    const near = dom.far * clamp((T - 1.6 - FROM) / SPAN, 0.12, 1) ** 1.18; // 正落进盘里的，是画上离洞多远的那一圈
    const wave = boom < 2.2 ? Math.exp(-boom * 2) * (1 - soft(1.6, 2.2, boom)) * 0.03 * kit.H * soft(0, 0.08, boom) : 0;
    const all = {
      uBase: art.base,
      uFine: art.fine || art.base,
      uFineOn: art.fine ? 1 : 0,
      uEmber: art.ember.tex,
      uNoise: noise,
      uBirth: born,
      uRes: res,
      uShake: [Math.sin(T * 41) * quake * 0.6 + Math.sin(T * 67) * quake * 0.4, Math.sin(T * 53 + 1) * quake * 0.6],
      uTilt: [Math.cos(angle), Math.sin(angle)],
      uView: [f.x, f.y, f.w, f.h],
      uDom: [dom.x, dom.y, dom.g, 0],
      uGrid: [dom.w, dom.h],
      uTiles: dom.tiles,
      uHole: [cx, cy, B.E, B.Rs],
      uDisc: [(B.Rs / 2.6) * 12, B.rim, B.disc, B.glow],
      uBg: art.bg,
      uMean: art.ember.mean,
      uShock: [boom * kit.H * 1.1, wave, 0.03 * kit.H * (1 + boom)],
      uT: T,
      uSwirl: B.swirl,
      uRoll: -0.15,
      uFeed: near,
      uDusk: soft(0.6, 3.2, T),
      uLight: +art.light,
      uFlash: B.flash,
      uRing: T > 0 ? mix(0.62, 1, soft(0.5, 2, T)) * (1 - soft(8.5, 8.85, T)) * Math.min(1, B.Rs / (3 * kit.dpr)) : 0.62 * clamp(p),
      uDpr: kit.dpr,
      uFar: dom.far,
    };
    canvas.bind();
    scene.full(all);
    live = 0;
    if (T > FROM && T < FROM + SPAN + LIFE) {
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      dust.set(all);
      gl.bindVertexArray(null);
      const n = TILE * TILE;
      const { pass } = dom;
      for (let i = 0, from = -1; i <= pass.length / 2; i++) {
        const on = i < pass.length / 2 && T >= pass[i * 2] && T <= pass[i * 2 + 1];
        if (on && from < 0) from = i;
        if (!on && from >= 0) {
          gl.drawArrays(gl.POINTS, from * n, (i - from) * n);
          live += (i - from) * n;
          from = -1;
        }
      }
      gl.disable(gl.BLEND);
    }
    half.bind();
    bright.full({ uPic: canvas });
    const glow = kit.soften(half, half.w, half.h, 5, 'glow', 'rgba16f');
    kit.screen();
    last.full({ uPic: canvas, uBloom: glow, uGlow: 0.5, uRes: res, uDark: [cx, cy, B.Rs] });
  };
  let live = 0;

  const rest = () => {
    T = rate = auto = p = pv = dip = dipped = rested = eaten = 0;
    grabbed = fresh = spit = poked = taught = false;
    acting = false;
    cue = 0;
    boom = 9;
    show = null;
    speed = [0, 0];
    kit.at.seen = false;
    kit.at.down = false;
    if (art.i) {
      art = load(0);
      next = count > 1 ? load(1) : art;
      track(art);
      track(next);
      kit.look(0);
    }
    hole = [...spec.spots[0].at];
    label();
  };

  /* ── 演示：先静一秒，游过画面，停下来吞，松手倒流一小段，再按到底 ── */
  let acting = false;
  let cue = 0; // 演到哪一步
  const SCORE = { still: 0.9, turn: 4.7, again: 3.9 };
  /** 照同样的节奏空跑一遍，得到这出戏多长、最好看的一刻在第几秒 */
  const plan = () => {
    const s = { T: 0, rate: 0 };
    const dt = 1 / 60;
    let t = SCORE.still + ROAM + 0.2;
    let peak = 0;
    const until = (w, out, ok) => {
      while (!ok()) drift(s, w, out, dt), (t += dt);
    };
    const first = t;
    until(1, false, () => s.T >= SCORE.turn);
    peak = t;
    until(-1, false, () => s.T <= SCORE.again);
    until(1, false, () => s.T >= 5.2);
    const high = t;
    until(1, false, () => s.T >= END);
    const swapAt = t;
    until(-1, true, () => s.T <= 0);
    const leg = END / TEMPO + 0.6 + (t - swapAt);
    return { first, peak, high, swapAt, end: t, leg };
  };
  const score = plan();
  const legs = count < 3 ? 1 : count - 1;
  const runOnce = 1 + ROAM + score.leg;
  const total = spec.once ? legs * runOnce + 1.4 : score.end + (legs - 1) * (1 + ROAM + score.leg) + 1;

  track(art);
  track(next);
  if (kit.manual) await Promise.all([art.full, next.full]);
  if (kit.ui) kit.hint(kit.t('hint'), 8);
  label();

  return {
    step,
    paint,
    rest,
    async size(settled) {
      if (T > 0) sow();
      if (!settled) return;
      for (const A of [art, next]) {
        await A.ready;
        const box = kit.fit(kit.pics[A.i]);
        if (A.base.w !== box.w || A.base.h !== box.h) {
          const old = A.base;
          A.base = await (A.i ? kit.sheet(A.i, box.k) : kit.first());
          old.drop();
        }
        await A.full;
        A.full = finer(A);
        if (kit.manual) await A.full;
      }
    },
    quiet: () => still() && !kit.at.down,
    waiting: () => (art.fine && next.fine ? null : Promise.all([art.full, next.full])),
    press() {
      fresh = true;
      poked = true;
      dipped = 1;
      show = null;
    },
    release() {
      fresh = false;
      if (!grabbed) return;
      grabbed = false;
      if (T > 0) kit.sound.play('whoosh', { gain: 0.16, dur: 1.4, from: 1900, to: 260 });
    },
    move() {
      if (show && !acting) show = null;
    },
    shown: () => kit.pics[art.i],
    state: () => ({ T: +T.toFixed(3), rate: +rate.toFixed(2), way: way(), pic: art.i, p: +p.toFixed(3), grains: dom.w * dom.h, live, hole: hole.map(Math.round), eaten }),
    demo: {
      seconds: total,
      look: spec.once ? [1 + ROAM + 4.6 / TEMPO] : [score.high],
      run(t) {
        if (spec.once) return;
        acting = true;
        kit.idle = 0;
        const at = berth(0);
        if (cue === 0 && t >= SCORE.still) {
          const u = (t - SCORE.still) / ROAM;
          kit.fake(...roam(0, Math.min(1, u)));
          if (u >= 1.05) (cue = 1), kit.fake(...at, true);
        } else if (cue === 1 && T >= SCORE.turn) (cue = 2), kit.fake(...at, false);
        else if (cue === 2 && T <= SCORE.again) (cue = 3), kit.fake(...at, true);
        else if (cue === 3 && eaten) {
          cue = 4;
          kit.fake(...at, false);
          kit.at.seen = false;
        } else if (cue === 4 && T <= 0 && eaten < legs && rested > 1 && !show) show = { t: 0, to: berth(art.i), path: art.i };
      },
    },
  };
});
