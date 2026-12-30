/* 烟花。把一张画放上夜空：画熄成一片余烬落进水里，一发升空，炸开；几百颗星各飞各的，越飞越慢，弯下腰往下垂，
   一路撒下的余烬慢慢飘落。没有一颗火星会拐弯去拼画：谁落到那一刻正好在画上的位置，谁就亮起画的颜色，画就从落下的火里浮出来。
   快慢、弯多少、落多快、尾巴亮多久，都照真的花火大会录像逐格量的。
   每一颗在哪，都是「炸开后第几秒」的函数，没有一样东西逐帧累积：所以时间能放慢、能停住，检查图和出片也对得上。
   光按真实的亮度相加，最后一步才压成屏幕上的颜色；水里照的就是上面这片天 */
codimgStage(async (kit) => {
  const { gl, spec, clamp, mix } = kit;
  const count = kit.pics.length;
  const soft = (a, b, x) => ((x = clamp((x - a) / (b - a))), x * x * (3 - 2 * x));
  const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lum = ([r, g, b]) => r * 0.3 + g * 0.6 + b * 0.1;
  const FORM = 3.5; // 炸开后几秒，画整张浮出来
  const RISE = 2.6; // 字浮出来几秒
  const PACK = 1.35; // 画熄了几秒以后点火
  const WAIT = 0.4; // 页面是浅色的，先等天黑下来再化：火星在白底上看不见
  const WAVE = 0.75; // 画从第一颗火星落下到最后一颗落下
  const SETTLE = 1.9; // 压轴那张停稳以后，化开、长回原画用几秒
  // 都是线性光：屏幕上看是琥珀、暗红、银白
  const GOLD = [1, 0.53, 0.13];
  const EMBER = [1, 0.21, 0.022];
  const SILVER = [0.72, 0.86, 1];
  const tints = spec.colors?.map((c) => rgb(c).map(lin)); // 指定了小烟花的颜色，就不从画里取。头一样是主色，多放一份
  if (tints) tints.unshift(tints[0]);

  // 真的烟花怎么飞，从录像里量的，半径都以炸开 2.5 秒时的大小为 1：星越飞越慢，但一直不停；重力把它一点点拉弯，最后匀速垂下来；
  // 撒下的余烬一离开星就停住，比星轻得多，落得慢
  const PACE = 3.2;
  const reach = (s) => 0.456 * Math.log(1 + PACE * s);
  const when = (l) => (Math.exp(l / 0.456) - 1) / PACE; // reach 反过来
  const sag = (s) => ((u) => 0.00134 * (u * u - 1 - 2 * Math.log(u)) + 0.14 * Math.max(0, s - 4.6))(1 + PACE * Math.min(s, 4.6));
  const sink = (a) => a - 0.3 * (1 - Math.exp(-a / 0.3));
  const DRIFT = 0.055; // 余烬每秒落多远
  const WIND = 0.012; // 风把整朵往右带，每秒多远
  const GIRTH = 0.62; // 这个半径是画的对角线的几成
  const LIFT = 0.12; // 炸点比画的中心高多少：余烬要落一段才到画上
  const LAST = 6.4; // 炸开后几秒，星和余烬全灭了
  const SPAN = 2.8; // 每颗火星记着自己第几秒被撒下，这是记得下的最大值

  /* ── 噪声：可平铺，四个通道是四份不同的 ── */
  const noise = (() => {
    const N = 128;
    const r = kit.rng(spec.seed + 60);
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
    for (let c = 0; c < 4; c++)
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          let f = 0;
          for (let o = 0, n = 4, a = 0.62; o < 4; o++, n *= 2, a *= 0.5) f += a * perlin(c * 5 + o, n, (x / N) * n, (y / N) * n);
          d[(y * N + x) * 4 + c] = clamp(0.5 + f * 0.92) * 255;
        }
    return kit.tex(N, N, { filter: 'mip', repeat: true, data: d }).mips();
  })();

  /* ── 着色器 ── */
  const GLSL = `
const float PI=3.14159265;
uniform vec2 uRes,uYaw;uniform vec4 uCam;uniform float uHz;uniform sampler2D uNoise;
uint mx(uint h){h^=h>>16;h*=0x7feb352du;h^=h>>15;h*=0x846ca68bu;h^=h>>16;return h;}
vec4 rnd(uint i,uint s){uint a=mx(i*0x9e3779b9u^s*0x85ebca6bu),b=mx(a+0x5bd1e995u);return vec4(a&65535u,a>>16,b&65535u,b>>16)/65535.;}
vec3 lin(vec3 c){return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c));}
float reach(float s){return .456*log(1.+3.2*s);}
float when(float l){return (exp(l/.456)-1.)/3.2;}
float sag(float s){float u=1.+3.2*min(s,4.6);return .00134*(u*u-1.-2.*log(u))+.14*max(0.,s-4.6);}
float sink(float a){return a-.3*(1.-exp(-a/.3));}
// 世界坐标：原点在画的中心，单位是画摆好时的画布像素，y 向下，z 朝着看的人
vec3 cam(vec3 p){vec3 q=vec3(p.x*uYaw.x+p.z*uYaw.y,p.y,p.z*uYaw.x-p.x*uYaw.y);float s=uCam.w/max(uCam.w-q.z,uCam.w*.12);return vec3(uCam.xy+q.xy*s*uCam.z,s*uCam.z);}`;
  // 画的火星。每一颗都是从一颗星上撒下来的余烬：离开星就停住，然后只管慢慢落；form 那一刻正好落在画上自己的位置，之前之后都不停。
  // 先是一粒金的余烬，忽明忽暗地凉下去；落着落着，东一粒西一粒地亮起画的颜色，画就这么浮出来，再一粒粒烧尽
  const FLIGHT = `layout(location=0) in uvec4 aUv;layout(location=1) in uvec4 aCol;layout(location=2) in uvec4 aRnd;
${GLSL}
uniform vec4 uBox;uniform vec3 uC,uGold,uEmber,uLook;uniform vec2 uHome;uniform float uT,uForm,uHold,uTail,uSeed,uGild;uniform int uMode,uLong;uniform sampler2D uClan;
vec2 uv;vec4 r,n;vec3 P,S,E,col,hue;float R,shed,rel,burn,mass,even,quick;bool stay;
float leave(){float o=clamp(length((uv-vec2(.5,1.12))*vec2(.8,1.))/1.22,0.,1.);return ${WAVE.toFixed(2)}*(o*.78+(n.r-.32)*.5+r.x*.10);}
void who(){
 uv=vec2(aUv.xy)/65535.;r=vec4(aRnd)/255.;n=textureLod(uNoise,uv*vec2(uBox.x/uBox.y,1.)*.9+uSeed*vec2(.37,.61),0.);R=uBox.z;
 col=lin(vec3(aCol.rgb)/255.);mass=float(aCol.a)/64.;quick=.85+.3*r.z;
 // 边上的火星有几颗飘出画外，画没有硬边
 vec2 h=(uv-.5)*uBox.xy+uHome,m=min(uv,1.-uv)*uBox.xy/min(uBox.x,uBox.y);h+=normalize(h-uHome+1e-3)*R*.13*(1.-smoothstep(0.,.10,min(m.x,m.y)))*uBox.w*r.w*r.w*r.w*r.y;
 P=vec3(h,0.);if(uMode==0)return;
 int k=int(aUv.z&511u);even=float(aUv.z>>9)/24.;even*=even;shed=float(aUv.w)/65535.*${SPAN.toFixed(2)};
 hue=lin(texelFetch(uClan,ivec2(k,0),0).rgb);vec4 way=texelFetch(uClan,ivec2(k,1),0);
 S=uC+normalize(way.xyz*2.-1.)*R*(.93+.14*way.w)*reach(shed)+vec3(0.,R*sag(shed),0.);
 P=vec3(h*(uCam.w-S.z)/uCam.w,S.z);E=P-S-R*vec3(${WIND}*(uForm-shed),${DRIFT}*quick*sink(uForm-shed),0.);
 rel=uForm+uHold*(.55+.9*n.a+.45*r.y);stay=gl_InstanceID<uLong; // 头几千颗烧得久，拖长尾巴
 burn=rel+(stay?mix(.8,2.8,r.y*r.x):mix(.3,1.6,r.y*r.y));}
vec3 at(float t){
 if(uMode==0){ // 画熄了：一粒粒松手，越落越快，被风带偏一点
  float a=max(0.,t-leave());return P+R*vec3((.16*(n.g-.5)+.08*(r.y-.5)+.01)*a,mix(.28,.85,r.z*r.z)*(a-(1.-exp(-2.2*a))/2.2),0.);}
 if(uMode==2){float u=uForm+.45-t;t=u<0.?uForm:u<.9?uForm-u*u/1.8:t;} // 压轴那张越落越慢，home 那一刻正好停稳在原处
 float a=max(0.,t-shed),x=a/(uForm-shed);
 vec3 q=S+E*((1.-exp(-2.2*x))/${(1 - Math.exp(-2.2)).toFixed(5)})+R*vec3(${WIND}*a,${DRIFT}*quick*sink(a),0.)+R*.09*(n.gba-.5)*x*(1.-x);
 if(uMode==1){float b=max(0.,t-rel),g=(1.-exp(-1.2*b))/1.2;q.y+=R*mix(.05,.27,r.z)*(stay?1.:.6)*(b-g);q.xz+=R*.10*(n.ga-.5+.3*(r.xw-.5))*b*b/(b+.8);}
 return q;}`;
  const spark = kit.prog(
    `${FLIGHT}
flat out vec4 vS;flat out vec4 vC;flat out vec2 vW;
float grain(float k){return fract(sin(dot(vec2(floor(k),r.x*255.+r.y*31.7),vec2(12.9898,78.233)))*43758.5453);}
void main(){who();vec3 c;gl_Position=vec4(-9.,-9.,0.,1.);
 float hi=max(col.r,max(col.g,col.b)),tail=uTail,size=uLook.x*mix(.82,1.18,r.z)*clamp(pow(mass,.22),.7,1.35); // 亮处的大一点，暗处的小一点
 if(uMode==0){float a=uT-leave(),e=max(0.,a)/mix(.35,1.5,r.y);
  c=mix(mix(col,uGold*hi,.8*smoothstep(.05,.4,e)),uEmber*hi,smoothstep(.35,.9,e))*mass*smoothstep(-.42,-.04,a)*(1.-smoothstep(.25,1.,e));tail=.02+.09*smoothstep(.05,.5,a);}
 else{
  float a=uT-shed;if(a<=0.)return;
  vec3 g=mix(mix(vec3(1.,.90,.72),uGold,smoothstep(0.,.35,a)),uEmber,smoothstep(.5,2.2,a));g=mix(g,hue,.14)*mix(vec3(1.),vec3(1.,.5,.25),exp(-uT/.16));
  g*=even*uGild*(1.5*exp(-a/.08)+exp(-pow(a/mix(.55,1.5,r.y),1.6))+.08)*(.35+1.3*grain(uT*mix(9.,21.,r.x)+r.w*9.));
  float on=uForm-min(2.,uForm*.56)+1.15*reach(shed)+.9*(n.r-.5)+.7*(r.x-.5),q=smoothstep(on-.3,on+.4,uT); // 撒得早的先亮：炸开的那一圈过去一秒多，画跟着从里往外浮出来
  float tw=.7+.9*r.w*r.w+.3*sin(uT*mix(9.,31.,r.x)+r.y*40.)+(r.x>.955?3.2*pow(max(0.,sin(uT*mix(3.,7.,r.z)+r.w*60.)),14.):0.);
  float o=(uT-on)/.10;c=mix(g,col*mass*tw*(1.+2.*exp(-o*o)*step(.7,r.w)),q); // 不写 pow(o,2.)：o 是负的，Safari 里会变成「不是数」，一糊开整片天都黑
  if(uMode==1){float b=max(0.,uT-rel),e=clamp(b/(burn-rel),0.,1.),v=max(c.r,max(c.g,c.b));
   c=mix(c,(stay?uGold:uEmber)*v,(stay?.85:.7)*smoothstep(0.,stay?.3:.6,e))*(stay?mix(1.,.75,smoothstep(0.,.4,b))*(1.-smoothstep(.5,1.,e)):1.-smoothstep(.2,1.,e));tail+=min(b,.12)*.5;}
  else c*=1.-smoothstep(.12,.95,uLook.z);
 }
 if(max(c.r,max(c.g,c.b))<=.002)return;
 vec3 A=cam(at(max(0.,uT-tail))),B=cam(at(uT));float w=max(.62,size*B.z/uCam.z),e=w*2.2;
 vec2 d=B.xy-A.xy;float l=length(d);vec2 u=l>1e-3?d/l:vec2(1.,0.);bool head=(gl_VertexID&1)==1;
 vec2 q=(head?B.xy+u*e:A.xy-u*e)+vec2(-u.y,u.x)*(gl_VertexID<2?-e:e);
 vS=vec4(A.xy,B.xy);vC=vec4(c*uLook.y/(w*w)*pow(w/(w+l*.5),.66),1.);vW=vec2(w,smoothstep(0.,w*2.,l));gl_Position=vec4(q.x/uRes.x*2.-1.,1.-q.y/uRes.y*2.,0.,1.);}`,
    `flat in vec4 vS;flat in vec4 vC;flat in vec2 vW;out vec4 o;uniform vec2 uRes;uniform float uHz;
// 一颗火星是一小段光：从刚才的位置到现在的位置，头亮尾暗。落到水面就灭
void main(){vec2 p=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y),d=vS.zw-vS.xy;float l=dot(d,d),h=l>1e-4?clamp(dot(p-vS.xy,d)/l,0.,1.):1.;
 vec2 e=p-vS.xy-d*h;float g=exp(-dot(e,e)/(vW.x*vW.x))-.012;if(g<=0.)discard;
 g*=mix(1.,h*h,vW.y)*(1.-smoothstep(uHz-2.,uHz+3.,p.y));o=vec4(vC.rgb*g,g);}`,
  );
  // 尾巴：一条越往后越细、越凉的光带，沿着星飞过的弧线。上面一粒粒的亮点停在原处，头往前走它们不跟着走
  const SEG = 34;
  const RIBBON = `
out vec3 vC;out vec2 vX;out float vY;flat out float vK;
void band(vec3 a,vec3 b,vec3 m,float w,vec3 c,float s,float k){ // a、b 是前后两点，m 是自己；w 半宽
 vec2 d=b.xy-a.xy;float l=length(d);vec2 u=l>1e-4?d/l:vec2(0.,1.);float side=float(gl_VertexID&1)*2.-1.,e=max(w,.62)*2.2;
 vec2 q=m.xy+vec2(-u.y,u.x)*side*e;vC=c*w/max(w,.62);vX=vec2(side*2.2,s);vY=q.y;vK=k;gl_Position=vec4(q.x/uRes.x*2.-1.,1.-q.y/uRes.y*2.,0.,1.);}`;
  const SILK = `in vec3 vC;in vec2 vX;in float vY;flat in float vK;out vec4 o;uniform float uHz,uGrit;
float h1(float i){return fract(sin(i*12.9898+vK*78.233)*43758.5453);}
void main(){float g=exp(-vX.x*vX.x)-.008;if(g<=0.)discard;float i=floor(vX.y),f=vX.y-i,k=mix(h1(i),h1(i+1.),f*f*(3.-2.*f));
 g*=mix(1.,.30+2.1*k*k*k,uGrit)*(1.-smoothstep(uHz-2.,uHz+3.,vY));o=vec4(vC*g,g);}`;
  // 画落下时的长尾巴：从火星里挑出几千颗，一颗一条
  const thread = kit.prog(
    `${FLIGHT}${RIBBON}
uniform float uPx;
void main(){who();gl_Position=vec4(-9.,-9.,0.,1.);float a=uT-rel;if(a<=0.||a>burn-rel+.9)return;
 float len=mix(.55,1.35,r.z),f=float(gl_VertexID>>1)/${SEG}.,t1=min(uT,burn),t0=max(rel-.12,t1-len),t=mix(t0,t1,f),g=uT-t,e=.02;
 vec3 low=vec3(R*.012,R*.05,0.)*sink(g);vec3 m=cam(at(t)+low),A=cam(at(t-e)+low),B=cam(at(t+e)+low);
 float h=exp(-g*2.6/len),I=mix(.4,1.9,r.w*r.w)*h*smoothstep(0.,.35,a)*(1.-smoothstep(.55,1.,(t-rel)/(burn-rel)))*smoothstep(0.,.25,f)*(1.-smoothstep(.95,1.,f));
 float hi=max(col.r,max(col.g,col.b));vec3 c=mix(col*1.1,mix(vec3(1.,.53,.13),uEmber,smoothstep(.2,1.,g/len)),smoothstep(.05,.5,a)*.86)*(.5+.5*hi);
 band(A,B,m,uPx*mix(.42,1.0,h)*m.z/uCam.z*mix(.8,1.25,r.w),c*I,R*(.12*t+.35*max(0.,t-rel))*uCam.z/(uPx*4.2),r.x*61.+r.w*17.);}`,
    SILK,
  );

  // 一朵烟花，或一发正在升空的：头是一颗亮星，身后一小段光带，光带里撒下一粒粒余烬，各自飘、各自凉下去
  const STAR = `${GLSL}
uniform vec4 uStar,uTrail;uniform vec3 uC,uL,uTint,uTurn,uEmber,uAxis;uniform float uT,uSeed,uPx,uUp,uFall,uLoose;uniform int uKind,uOwn;uniform vec4 uKeep;uniform float uVeil;uniform sampler2D uClan;
vec4 a;vec3 dir;float R,burn;
void who(int i){
 a=rnd(uint(i),uint(uSeed*77.)+11u);float N=uStar.x;burn=uStar.w*(1.+(a.x-.5)*.18);
 if(uKind==9){dir=vec3(0.,-1.,0.);burn=uUp;R=length(uC-uL);return;}
 if(uOwn>0){vec4 w=texelFetch(uClan,ivec2(i,1),0);dir=normalize(w.xyz*2.-1.);R=uStar.z*(.93+.14*w.w);return;} // 和画的火星走同一批星
 float y=1.-2.*(float(i)+.5)/N,f=float(i)*2.3999632;dir=normalize(vec3(sqrt(max(0.,1.-y*y))*vec2(cos(f),sin(f)),y)+(a.yzw-.5)*.20);R=uStar.z*(.90+.17*a.y);
 if(uKind==1){float g=(float(i)+a.x*.4)/N*6.2831853;vec3 t=normalize(cross(uAxis,vec3(.31,.2,1.))),q=cross(uAxis,t);dir=t*cos(g)+q*sin(g);R=uStar.z;} // 环
 if(uKind==2){dir=normalize(vec3(dir.x,dir.y*.62-.35,dir.z));R*=.8+.35*a.z;} // 椰树
}
vec3 star(float s){ // 第 s 秒星在哪
 if(uKind==9){float u=clamp(s/uUp,0.,1.),e=1.-pow(1.-u,2.1);vec3 q=mix(uL,uC,e);float w=R*.005*u;q.x+=w*sin(s*19.+uSeed);q.z+=w*cos(s*19.+uSeed);return q;}
 s/=uUp;return uC+dir*R*reach(s)+vec3(0.,uStar.z*uFall*sag(s),0.);}
vec3 waft(vec3 p,float g){ // 撒下 g 秒的余烬，被风和自己的重量带到哪
 vec4 m=textureLod(uNoise,p.xy/uStar.z*.16+uSeed*.17+g*.015,1.5);return vec3((m.r-.45)*.09+.012,.050,(m.g-.5)*.09)*(uKind==9?R*.42:uStar.z)*sink(g);}
vec3 heat(float s,float g){ // 第 s 秒撒下、过了 g 秒是什么颜色：白热，本色，暗红。刚炸开那一下整朵都是橙红的
 float e=g/uTrail.x;vec3 c=mix(uTint,uTurn,smoothstep(.42,.58,s/burn+(a.z-.5)*.1));
 c=mix(c,mix(vec3(1.,.53,.13),uEmber,smoothstep(.25,1.5,e)),clamp(uTrail.y+smoothstep(.35,1.6,e)*.7,0.,1.));
 c=mix(c,vec3(1.,.90,.74),.8*exp(-g*7.));if(uKind!=9)c*=mix(vec3(1.),vec3(.75,.19,.055),exp(-uT*uT/(.085*uUp*uUp)));return c;}
float veil(vec2 p){vec2 d=abs(p-uKeep.xy)-uKeep.zw;return smoothstep(-.34*min(uKeep.z,uKeep.w),0.,length(max(d,0.))+min(max(d.x,d.y),0.));}`; // 画浮出来的地方，花冠淡下去；画的边上还是满的
  const ribbon = kit.prog(
    `${STAR}${RIBBON}
void main(){who(gl_InstanceID);gl_Position=vec4(-9.,-9.,0.,1.);
 float near=uKind==9?uTrail.x:min(uTrail.x*.6,.34),s1=min(uT,burn),back=near*2.4,s0=max(0.,s1-back);if(uT-s1>back)return;
 float f=float(gl_VertexID>>1)/${SEG}.,s=uKind==9?mix(s0,s1,f):mix(mix(s0,s1,f),when(mix(reach(s0),reach(s1),f)),.5),g=max(0.,uT-s),d=.012;
 vec3 w=star(s);vec3 dr=waft(w,g);vec3 m=cam(w+dr),A=cam(star(max(0.,s-d))+dr),B=cam(star(s+d)+dr);
 float h=exp(-pow(g/near,1.5)),I=h*smoothstep(0.,.12,f+step(s0,1e-4))*(1.-smoothstep(.78,1.02,s/burn)*.9);
 if(uKind!=9)I*=1.-.9*exp(-s*s*9.); // 离炸点近的地方几百条叠在一起，收着点，芯的颜色才露得出来
 if(uVeil>0.)I*=mix(1.,veil(m.xy),uVeil);
 band(A,B,m,uPx*(uKind==9?1.9:1.)*mix(.30,1.0,h)*m.z/uCam.z,heat(s,g)*I*uTrail.z,(R*reach(s)+uStar.z*uFall*sag(s)+(uKind==9?R*s/uUp:0.))*uCam.z/(uPx*4.2),a.x*61.+a.w*17.);}`,
    SILK,
  );
  const shell = kit.prog(
    `${STAR}
out vec4 vC;flat out vec3 vP;
void main(){
 gl_Position=vec4(-9.,-9.,0.,1.);gl_PointSize=1.;vC=vec4(0.);vP=vec3(0.);
 int G=int(uStar.y),i=gl_VertexID/G,j=gl_VertexID%G;who(i);vec4 b=rnd(uint(gl_VertexID),uint(uSeed*77.)+29u);
 vec3 p;float I,size;vec3 c;
 if(j==0){ // 头
  float s=min(uT,burn);if(uT>burn+.02)return;p=star(s);float e=s/burn;c=mix(uTint,uTurn,smoothstep(.42,.58,e+(a.z-.5)*.1));c=mix(c,vec3(1.,.95,.86),exp(-uT/.3));
  I=(uKind==9?mix(1.5,.25,smoothstep(.55,1.,e)):smoothstep(.12,.75,uT/uUp)*(1.-.55*smoothstep(.45,.95,e)))*(1.-smoothstep(.86,1.,e))*(1.+.35*sin(uT*47.+a.w*60.))*uTrail.w;size=uPx*(uKind==9?2.1:1.6)*mix(.75,1.2,a.y);
 }else{
  float s=burn*pow((float(j)-b.x)/float(G-1),uKind==9?1.:1.3),g=uT-s;if(g<0.)return;
  float life=uTrail.x*(b.y>.87?2.6:.45+1.7*b.y*b.y);if(g>life*2.2)return;
  float e=g/life,k=uKind==9?R*.42:uStar.z;p=star(s)+waft(star(s),g);p+=(b.wzx-.5)*k*uLoose*(1.-exp(-2.5*g));p.y+=.02*b.w*k*sink(g);
  I=exp(-pow(e,1.5))*(.4+1.7*b.w*b.w*b.w)*(.4+1.2*fract(sin(dot(vec2(floor(uT*mix(8.,20.,b.z)+b.x*7.),float(gl_VertexID%977)),vec2(12.9898,78.233)))*43758.5453));
  if(uKind==3)I=step(.72,fract(sin(dot(vec2(floor(uT*24.+b.x*7.),float(gl_VertexID%977)),vec2(12.9898,78.233)))*43758.5453))*5.5*smoothstep(.5,.9,uT/burn)*(1.-smoothstep(1.15,1.8,uT/burn))*step(b.x,.6)+I*(1.-smoothstep(.5,.9,uT/burn)); // 噼啪：快烧完的时候一粒粒爆闪
  if(uKind!=9)I*=1.-.85*exp(-s*s*9.);
  c=heat(s,g);if(uKind==3)c=mix(c,vec3(1.,.86,.62),smoothstep(.4,.8,uT/burn));I*=.8*uTrail.z;size=uPx*mix(.38,1.05,b.x*b.x);
 }
 I*=uKind==9?1.-smoothstep(.4,1.4,uT-uUp):1.-smoothstep(${(LAST - 1.6).toFixed(1)},${LAST.toFixed(1)},uT);
 vec3 q=cam(p);float w=max(.62,size*q.z/uCam.z);if(I<.004)return;
 I*=1.-smoothstep(uHz-2.,uHz+3.,q.y);if(uVeil>0.)I*=mix(1.,veil(q.xy),uVeil);
 vC=vec4(c*I*(uPx*uPx)/(w*w)*1.5,1.);vP=vec3(q.x,uRes.y-q.y,w);gl_PointSize=ceil(w*4.6)+1.;gl_Position=vec4(q.x/uRes.x*2.-1.,1.-q.y/uRes.y*2.,0.,1.);}`,
    `in vec4 vC;flat in vec3 vP;out vec4 o;void main(){vec2 d=gl_FragCoord.xy-vP.xy;float g=exp(-dot(d,d)/(vP.z*vP.z))-.006;if(g<=0.)discard;o=vec4(vC.rgb*g,g);}`,
  );

  // 一团光：点火和炸开的那一闪
  const flare = kit.prog(
    `${GLSL}uniform vec4 uSpot;uniform vec3 uHue;out vec2 u;void main(){u=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;vec2 q=uSpot.xy+u*uSpot.z*3.;gl_Position=vec4(q.x/uRes.x*2.-1.,1.-q.y/uRes.y*2.,0.,1.);}`,
    `in vec2 u;out vec4 o;uniform vec4 uSpot;uniform vec3 uHue;uniform vec2 uRes;uniform float uHz;void main(){float r=length(u)*3.,g=(.3*exp(-r*r*2.)+.7*exp(-2.4*r))*(1.-smoothstep(1.8,3.,r));float y=uRes.y-gl_FragCoord.y;o=vec4(uHue*g*uSpot.w*(1.-smoothstep(uHz-1.,uHz+3.,y)),1.);}`,
  );
  const shore = kit.prog(
    `${GLSL}uniform float uPx,uOn;out vec4 vC;flat out vec3 vP;void main(){vec4 a=rnd(uint(gl_VertexID),5u);
 float x=mix(a.x,floor(a.x*7.)/7.+(a.w-.5)*.09+.07,.72),y=uHz-uPx*(1.2+a.y*a.y*uRes.y*.004);float w=max(.7,uPx*mix(.5,.95,a.z));
 vec3 c=mix(vec3(1.,.62,.28),a.w>.8?vec3(.75,.88,1.):vec3(1.,.82,.55),fract(a.y*9.));vC=vec4(c*uOn*mix(.25,1.7,a.z*a.z*a.z),1.);vP=vec3(x*uRes.x,uRes.y-y,w);
 gl_PointSize=ceil(w*4.6)+1.;gl_Position=vec4(x*2.-1.,1.-y/uRes.y*2.,0.,1.);}`,
    `in vec4 vC;flat in vec3 vP;out vec4 o;void main(){vec2 d=gl_FragCoord.xy-vP.xy;o=vec4(vC.rgb*max(0.,exp(-dot(d,d)/(vP.z*vP.z))-.006),1.);}`,
  );
  // 烟：炸过的地方留下的，被后面的烟花照亮
  const PUFFS = 8;
  const LAMPS = 8;
  const haze = kit.prog(
    null,
    `in vec2 v;out vec4 o;uniform vec2 uRes;uniform float uTime;uniform sampler2D uNoise;uniform vec4 uPuff[${PUFFS}],uLamp[${LAMPS}];uniform vec3 uLampC[${LAMPS}];uniform vec2 uPuffS[${PUFFS}];
float fbm(vec2 p){return textureLod(uNoise,p,0.).r*.6+textureLod(uNoise,p*2.7+.31,0.).g*.4;}
void main(){vec2 p=v*uRes;vec3 light=vec3(.010,.013,.022),air=vec3(0.);vec2 to=vec2(0.);float tw=1e-3;
 for(int i=0;i<${LAMPS};i++){vec4 l=uLamp[i];if(l.w<=0.)continue;vec2 d=(l.xy-p)/l.z;float q=dot(d,d),f=l.w/(1.+q*7.);light+=uLampC[i]*f;air+=uLampC[i]*min(l.w,.9)*(.030/(1.+q*6.)+.0022*exp(-q*.3));to+=normalize(d+1e-4)*f;tw+=f;}
 to/=tw;float al=0.;vec3 c=vec3(0.);
 for(int i=0;i<${PUFFS};i++){vec4 b=uPuff[i];if(b.w<=0.)continue;vec2 q=(p-b.xy)/b.z;float r=dot(q,q);if(r>2.9)continue;
  vec2 s=q*.23+uPuffS[i].x;vec2 wv=(textureLod(uNoise,s*.8+uPuffS[i].y*.01,0.).ba-.5)*.16;float n=fbm(s+wv),n2=fbm(s+wv+to*.028);
  float dn=clamp((n-.36)*2.4-r*.42+.12,0.,1.)*b.w,sh=clamp(.55+(n-n2)*3.4,.12,1.5);
  c=c*(1.-dn)+light*sh*dn*.42;al=1.-(1.-al)*(1.-dn);}
 o=vec4(c+air*vec3(.60,.74,1.),al*.55);}`,
  );
  // 每个像素离最近的火星多远：画就从这些火星起，一圈圈化开
  const plant = kit.prog(
    `layout(location=0) in uvec2 aUv;uniform vec2 uSize;flat out vec2 vP;void main(){vec2 u=vec2(aUv)/65535.;vP=u*uSize;gl_PointSize=1.;gl_Position=vec4(u*2.-1.,0.,1.);}`,
    `flat in vec2 vP;out vec4 o;void main(){o=vec4(vP-gl_FragCoord.xy,1.,1.);}`,
  );
  const spread = kit.prog(
    null,
    `out vec4 o;uniform sampler2D uSrc;uniform int uStep;uniform ivec2 uSize;void main(){ivec2 c=ivec2(gl_FragCoord.xy);vec4 b=vec4(0.,0.,0.,1.);float m=1e9;
 for(int y=-1;y<2;y++)for(int x=-1;x<2;x++){ivec2 d=ivec2(x,y)*uStep,q=c+d;if(q.x<0||q.y<0||q.x>=uSize.x||q.y>=uSize.y)continue;vec4 t=texelFetch(uSrc,q,0);if(t.z<.5)continue;vec2 f=t.xy+vec2(d);float l=dot(f,f);if(l<m){m=l;b=vec4(f,1.,1.);}}
 o=b;}`,
  );
  const gap = kit.prog(null, `out vec4 o;uniform sampler2D uSrc;uniform float uUnit;void main(){vec4 t=texelFetch(uSrc,ivec2(gl_FragCoord.xy),0);o=vec4(t.z<.5?40.:length(t.xy)/uUnit,0.,0.,1.);}`);

  // 最后一步：天、烟、火、水、画，全在这里合成
  const LAGS = `
float leaveAt(vec2 uv,float n){return ${WAVE.toFixed(2)}*(clamp(length((uv-vec2(.5,1.12))*vec2(.8,1.))/1.22,0.,1.)*.78+(n-.32)*.5);}
float coolAt(vec2 uv,float n){return clamp(length(uv-.5)*1.05+(n-.5)*.55,0.,1.);}`;
  const last = kit.prog(
    null,
    `in vec2 v;out vec4 o;uniform sampler2D uFire,uGlow,uWide,uHaze,uPic,uCell,uNoise;
uniform vec2 uRes;uniform vec4 uView,uWin;uniform vec3 uPage;uniform float uHz,uDusk,uPx,uTime,uExp,uAspect,uSeed,uPan,uPaper;uniform int uMode;
${LAGS}
vec3 lin(vec3 c){return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c));}
vec3 srgb(vec3 c){return mix(c*12.92,1.055*pow(max(c,0.),vec3(1./2.4))-.055,step(.0031308,c));}
// 压到屏幕上：越亮越接近满格，但大半保住本来的颜色，金的不会一亮就变黄变白
vec3 tone(vec3 x){float m=max(x.r,max(x.g,x.b));return mix(1.-exp(-x),x*(m>1e-4?(1.-exp(-m))/m:1.),.62);}
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
uniform float uBlaze;vec3 blaze; // blaze：这个像素收到的火光，和天色分开算，天还没黑下来时火星就看得见
vec3 sky(vec2 p){float t=clamp(p.y/uHz,0.,1.);vec4 h=texture(uHaze,vec2(p.x/uRes.x,1.-p.y/uRes.y));
 vec3 c=mix(vec3(.0016,.0026,.0070),vec3(.0062,.0098,.0215),t*t)+vec3(.021,.0145,.0105)*exp(-(1.-t)*13.);return c*(1.-h.a)+h.rgb;}
vec3 fire(vec2 p){vec2 u=vec2(p.x/uRes.x,1.-p.y/uRes.y);return texture(uFire,u).rgb+texture(uGlow,u).rgb*.16+texture(uWide,u).rgb*.075;}
float hill(float x,float s){return textureLod(uNoise,vec2(x*.21+s,.37+s),0.).r*.055+textureLod(uNoise,vec2(x*1.3+s,.71),0.).g*.010-.012;}
vec3 stars(vec2 p){vec3 c=vec3(0.);for(int k=0;k<2;k++){float s=(30.+38.*float(k))*uPx;vec2 g=p/s+float(k)*17.3,i=floor(g);float h=hash(i);if(h>.72){vec2 w=vec2(hash(i+3.1),hash(i+7.7))*.7+.15;float d=length((g-i-w)*s),r=(.42+.35*fract(h*51.))*uPx;
  c+=mix(vec3(.75,.85,1.),vec3(1.,.9,.78),fract(h*37.))*pow(fract(h*97.),4.)*.42*exp(-d*d/(r*r))*(.8+.2*sin(uTime*1.7+h*90.));}}return c;}
vec3 night(vec2 p){
 if(p.y<uHz){float x=(p.x+uPan)/uRes.y,y=(uHz-p.y)/uRes.y,w=1./uRes.y;vec3 s=sky(p);
  float a=smoothstep(-w,w,hill(x,.13)*1.0-y),b=smoothstep(-w,w,hill(x*1.7,.57)*.62-y);
  s+=stars(p+vec2(uPan,0.))*(1.-a)*smoothstep(1.,.55,p.y/uHz);s=mix(s,s*.42+vec3(.0016,.0022,.0042),a);s=mix(s,vec3(.0011,.0014,.0026)+s*.08,b);blaze=fire(p);return s;}
 float dy=p.y-uHz,k=dy/uRes.y,z=.07/(k+.010);vec2 w=vec2((p.x/uRes.y-.5*uRes.x/uRes.y)*z*1.5,z*2.4);vec3 s=vec3(0.);blaze=vec3(0.);
 for(int i=0;i<7;i++){float f=float(i);vec2 a=texture(uNoise,w*vec2(.62,1.)*(1.+f*.31)+vec2(.017,-.031)*uTime*(1.+f*.17)+f*.373).rg-.47;
  float y=max(1.,uHz-dy*(1.22+3.1*a.y+.06*f)),x=p.x+dy*1.25*a.x;vec2 q=vec2(x,min(y,uHz-1.));s+=sky(q);blaze+=fire(q);}
 float F=mix(.86,.40,smoothstep(0.,.20,k));blaze*=F/7.;return vec3(.0012,.0020,.0036)+s/7.*F;}
void main(){
 vec2 p=v*uRes;vec3 n=1.-exp(-night(p)*uExp),c=mix(uPage,srgb(n),uDusk),f=tone(blaze*uExp*uBlaze);
 if(f.r+f.g+f.b>2e-4)c=srgb(1.-(1.-lin(c))*(1.-f));
 vec2 q=(p-uView.xy)/uView.zw,e=clamp(.5+min(p-uView.xy,uView.xy+uView.zw-p),0.,1.);float cov=e.x*e.y;
 if(cov>0.&&uMode>=0){vec4 t=texture(uPic,q);t.rgb*=t.a;float m=1.;
  if(uPaper>0.){t.rgb+=uPage*(1.-t.a);vec3 k=max((t.rgb-uPage)/max(1.-uPage,1e-3),(uPage-t.rgb)/max(uPage,1e-3));float a=clamp(max(k.r,max(k.g,k.b)),0.,1.);t=vec4(t.rgb-uPage*(1.-a),a);} // 纯色底的画：底跟着天一起黑下来，天亮了一分不差地回来
  if(uMode>0){float s=textureLod(uNoise,q*vec2(uAspect,1.)*.9+uSeed*vec2(.37,.61),0.).r,g=clamp(uMode==1?1.-(uWin.x-leaveAt(q,s)+.46)/.44:(uWin.x-uWin.y-coolAt(q,s)*uWin.z)/uWin.w,0.,1.);
   float d=texture(uCell,q).r,r=(exp2(g*g*7.2)-1.)*.36;m=g>=1.?1.:smoothstep(-.5,.5,(r-d)/(.22+.32*r))*smoothstep(0.,.08,g);}
  c=c*(1.-t.a*cov*m)+t.rgb*cov*m;
  if(uMode>0&&f.r+f.g+f.b>2e-4)c=mix(c,srgb(1.-(1.-lin(c))*(1.-f)),cov*m*t.a);
 }
 o=vec4(c+(hash(gl_FragCoord.xy)-.5)/255.*uDusk,1.);}`,
  );
  const calm = kit.prog(
    `uniform vec4 uBox;uniform vec2 uRes;out vec2 u;void main(){u=vec2(gl_VertexID&1,gl_VertexID>>1);vec2 p=(uBox.xy+u*uBox.zw)/uRes;gl_Position=vec4(p.x*2.-1.,1.-p.y*2.,0.,1.);}`,
    `in vec2 u;out vec4 o;uniform sampler2D uPic;void main(){o=texture(uPic,u);o.rgb*=o.a;}`,
  );

  /* ── 火星从哪来 ── */
  /** 画的像素 → 火星：亮的、有细节的地方密，暗的地方稀；密度乘每颗的亮度正好是画的明暗 */
  const sow = (px, w, h, want, ball, { flat = null, open = false, fade = 0.07, seed = 1, word = false } = {}) => {
    const n = w * h;
    const r = kit.rng(seed);
    const L = new Float32Array(n);
    const C = new Uint8Array(n * 3);
    const gold = [1, 0.72, 0.36];
    const tally = new Uint32Array(256);
    // 贴纸、标志、线稿：底是纯色或透明的，底上不放火星。深色在夜空里看不见，所以挨着底的那一圈烧成金色，像背后有光；细线整根都挨着底，整根是金的
    const ink = (flat || open) && !word && Float32Array.from({ length: n }, (_, i) => (px[i * 4 + 3] / 255) * (flat ? soft(0.04, 0.16, Math.max(...flat.map((v, k) => Math.abs(px[i * 4 + k] / 255 - v)))) : 1));
    const bare = ink && ink.map((v) => 1 - v);
    if (ink)
      for (const [step, len, more, rows] of [[1, w, w, h], [w, h, 1, w]]) {
        const R = Math.max(1, Math.round(0.012 * Math.min(w, h)));
        const line = new Float32Array(len);
        for (let j = 0; j < rows; j++) {
          for (let i = 0; i < len; i++) line[i] = bare[j * more + i * step];
          const at = (i) => line[clamp(i, 0, len - 1)];
          let s = 0;
          for (let i = -R; i <= R; i++) s += at(i);
          for (let i = 0; i < len; i++) (bare[j * more + i * step] = s / (2 * R + 1)), (s += at(i + R + 1) - at(i - R));
        }
      }
    for (let i = 0; i < n; i++) {
      const a = px[i * 4 + 3] / 255;
      let c = [0, 1, 2].map((k) => lin(px[i * 4 + k] / 255));
      let hi = Math.max(...c);
      let v = lum(c) * a;
      if (ink) {
        const near = soft(0.06, 0.4, bare[i]);
        const gray = 1 - (hi - Math.min(...c)) / Math.max(1e-3, hi);
        const dark = near * (1 - soft(0.02, 0.16, v)) * soft(0.35, 0.8, gray + 0.25 * (1 - soft(0, 0.05, hi)));
        c = c.map((x, k) => mix(x / Math.max(hi, 1e-3), gold[k], dark));
        v = ink[i] * mix(Math.max(mix(0.05, 0.3, near), v ** 0.8), 0.62, dark);
        hi = Math.max(...c);
      }
      L[i] = v;
      tally[Math.min(255, Math.floor(Math.sqrt(v) * 255))]++;
      const m = Math.min(...c);
      // 颜色只记色相和浓淡，亮度另存；稍微艳一点，烟花的颜色本来就纯
      for (let k = 0; k < 3; k++) C[i * 3 + k] = 255 * srgb8(Math.max(0, (c[k] - m * 0.16) / Math.max(1e-4, hi - m * 0.16)));
    }
    // 曝光：最亮的百分之三算满，暗的画也亮得起来
    let top = 255;
    for (let s = 0; top > 20 && (s += tally[top]) < n * 0.03; ) top--;
    const gain = 1 / Math.max(0.05, (top / 255) ** 2);
    const W = new Float32Array(n);
    let sum = 0;
    const lattice = Float32Array.from({ length: 1024 }, r);
    const wave = (x, y, k = 7 / Math.min(w, h)) => {
      let f = 0;
      for (const [m, a] of [[1, 0.5], [2.7, 0.3], [7.1, 0.2]]) {
        const [i, j] = [Math.floor(x * k * m), Math.floor(y * k * m)];
        const [u, v] = [soft(0, 1, x * k * m - i), soft(0, 1, y * k * m - j)];
        const g = (p, q) => lattice[(p * 37 + q * 101 + m * 300) & 1023];
        f += a * mix(mix(g(i, j), g(i + 1, j), u), mix(g(i, j + 1), g(i + 1, j + 1), u), v);
      }
      return f;
    };
    const round = 0.3 * Math.min(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const v = (L[i] = Math.min(1, L[i] * gain) ** 1.14);
        const at = (a, b) => L[clamp(b, 0, h - 1) * w + clamp(a, 0, w - 1)] ** 0.5;
        const edge = v > 0 ? Math.abs(at(x + 1, y) - at(x - 1, y)) + Math.abs(at(x, y + 1) - at(x, y - 1)) : 0;
        // 四边不留硬边：越靠边越稀、越暗，边界跟着噪声进进出出
        const [bx, by] = [Math.abs(x + 0.5 - w / 2) - w / 2 + round, Math.abs(y + 0.5 - h / 2) - h / 2 + round]; // 四角也收圆
        const d = (round - Math.hypot(Math.max(bx, 0), Math.max(by, 0)) - Math.min(Math.max(bx, by), 0)) / Math.min(w, h);
        const rim = fade && d < fade * 2 ? soft(0, fade, d - fade * 0.8 * wave(x, y)) : 1;
        W[i] = (flat || open) && v < 0.004 ? 0 : (0.035 + 0.95 * v ** 0.72 + 0.5 * Math.min(1, edge * 1.6)) * rim ** 0.6;
        L[i] *= rim ** 0.6;
        sum += W[i];
      }
    // 底上没有火星的画，数目按有画的那一块算，疏密才和满幅的一样
    if (!word) want = Math.max(4000, want * (W.reduce((k, v) => k + (v > 0), 0) / n));
    // 总数凑到 want：太密的格子最多一颗，凑两三遍就准了
    let g = want / sum;
    for (let k = 0; k < 4; k++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += Math.min(0.92, W[i] * g);
      g *= want / s;
    }
    // 误差扩散：间隔匀，不结团、不排队
    const out = [];
    let a = new Float32Array(w + 2);
    let b = new Float32Array(w + 2);
    for (let y = 0; y < h; y++) {
      const d = y & 1 ? -1 : 1;
      for (let j = 0, x = d > 0 ? 0 : w - 1; j < w; j++, x += d) {
        const i = y * w + x;
        const p = Math.min(0.92, W[i] * g);
        const v = p + a[x + 1];
        const on = p > 0 && v > 0.5 + (r() - 0.5) * 0.5;
        const e = v - (on ? 1 : 0);
        a[x + 1 + d] += e * 0.4375;
        b[x + 1 - d] += e * 0.1875;
        b[x + 1] += e * 0.3125;
        b[x + 1 + d] += e * 0.0625;
        if (on) out.push(i, Math.min(255, Math.max(3, (L[i] / p) * 64)), p);
      }
      [a, b] = [b, a.fill(0)];
    }
    // 打乱次序：只取前面一段，就是匀匀地抽一部分
    const N = out.length / 3;
    for (let k = N - 1; k > 0; k--) {
      const j = Math.floor(r() * (k + 1)) * 3;
      for (const q of [0, 1, 2]) [out[k * 3 + q], out[j + q]] = [out[j + q], out[k * 3 + q]];
    }
    const buf = new ArrayBuffer(N * 16);
    const u16 = new Uint16Array(buf);
    const u8 = new Uint8Array(buf);
    for (let k = 0; k < N; k++) {
      const i = out[k * 3];
      u16[k * 8] = clamp((i % w) + 0.15 + 0.7 * r(), 0, w) * (65535 / w);
      u16[k * 8 + 1] = clamp(Math.floor(i / w) + 0.15 + 0.7 * r(), 0, h) * (65535 / h);
      u16[k * 8 + 2] = clamp(Math.round(24 * Math.sqrt(N / n / out[k * 3 + 2])), 1, 127) << 9; // 还是金火的时候该多亮：密的地方每颗暗一点，金火才匀，先不露出画来
      for (let q = 0; q < 3; q++) u8[k * 16 + 8 + q] = C[i * 3 + q];
      u8[k * 16 + 11] = out[k * 3 + 1];
      for (let q = 0; q < 4; q++) u8[k * 16 + 12 + q] = r() * 256;
    }
    const data = kit.buffer(u8);
    const at = (loc, m, off, int) => [loc, data, m, { stride: 16, off, div: 1, int }];
    const S = {
      n: N,
      cells: n,
      soft: fade ? 1 : 0,
      bare: !!flat || open,
      vao: kit.vao([at(0, 4, 0, gl.UNSIGNED_SHORT), at(1, 4, 8, gl.UNSIGNED_BYTE), at(2, 4, 12, gl.UNSIGNED_BYTE)]),
      dots: kit.vao([[0, data, 2, { stride: 16, off: 0, int: gl.UNSIGNED_SHORT }]]),
      /** 给每颗火星找好星。手机横过来、窗口变了形，远近的比例跟着变，要重找 */
      aim(ball) {
        const old = S.ball;
        if (old && Math.abs(ball.D / old.D - 1) < 0.04 && Math.abs(ball.y - old.y) < 0.02) return;
        S.clan?.drop();
        S.clan = trace(N, u16, u8, ball, kit.rng(seed + 1));
        S.ball = ball;
        gl.bindBuffer(gl.ARRAY_BUFFER, data);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, u8);
      },
    };
    S.aim(ball);
    return S;
  };
  /**
   * 每颗火星是哪颗星、第几秒撒下来的。先算出每颗星一路上撒的余烬到 form 那一刻各自落在哪，再给画上的每一点挑一粒正好落在它附近的。
   * 所以没有一颗火星要拐弯：该在哪，是它自己落到那儿的；差的那几个像素，当是飘散
   */
  const trace = (N, u16, u8, { w, h, y: cy, D, form, stars: n }, r) => {
    const px = new Uint8Array(n * 8);
    const way = Array.from({ length: n }, (_, k) => {
      const y = 1 - (2 * k + 1) / n;
      const q = Math.sqrt(1 - y * y);
      const v = [q * Math.cos(k * 2.3999632), y, q * Math.sin(k * 2.3999632)].map((c) => c + (r() - 0.5) * 0.16);
      const l = Math.hypot(...v);
      for (let c = 0; c < 3; c++) px[(n + k) * 4 + c] = Math.round(((v[c] / l) * 0.5 + 0.5) * 255);
      px[(n + k) * 4 + 3] = r() * 255;
      const d = [0, 1, 2].map((c) => (px[(n + k) * 4 + c] / 255) * 2 - 1);
      const size = (0.93 + (0.14 * px[(n + k) * 4 + 3]) / 255) / Math.hypot(...d);
      return d.map((c) => c * size);
    });
    const J = 72;
    const far = reach(Math.min(SPAN - 0.1, form - 0.7));
    const secs = Float32Array.from({ length: J }, (_, j) => when(((j + 1) / J) * far));
    const X = new Float32Array(n * J);
    const Y = new Float32Array(n * J);
    const cell = 0.03;
    const [gw, gh] = [Math.ceil(w / cell) + 2, Math.ceil(h / cell) + 2];
    const slot = (x, y) => clamp(Math.floor((y + h / 2) / cell) + 1, 0, gh - 1) * gw + clamp(Math.floor((x + w / 2) / cell) + 1, 0, gw - 1);
    const head = new Uint32Array(gw * gh + 1);
    for (let k = 0; k < n; k++)
      for (let j = 0; j < J; j++) {
        const [t, l] = [secs[j], ((j + 1) / J) * far];
        const f = D / (D - way[k][2] * l);
        const i = k * J + j;
        X[i] = (way[k][0] * l + WIND * (form - t)) * f;
        Y[i] = (cy - LIFT + way[k][1] * l + sag(t) + DRIFT * sink(form - t)) * f - cy;
        head[slot(X[i], Y[i]) + 1]++;
      }
    for (let i = 0; i < gw * gh; i++) head[i + 1] += head[i];
    const list = new Uint32Array(n * J);
    const fill = head.slice();
    for (let i = 0; i < n * J; i++) list[fill[slot(X[i], Y[i])]++] = i;
    // 近的多半选中，偶尔选远一点的；星飞得慢的时候撒得多。用甘贝尔噪声抽签，一趟就抽完
    const odds = Float32Array.from(secs, (t) => -Math.log(1 + PACE * t));
    const luck = Float32Array.from({ length: 8192 }, () => Math.log(-Math.log(clamp(r(), 1e-6, 1 - 1e-6))));
    const sum = new Float64Array(n * 3);
    for (let i = 0; i < N; i++) {
      const x = (u16[i * 8] / 65535 - 0.5) * w;
      const y = (u16[i * 8 + 1] / 65535 - 0.5) * h;
      const [a, b] = [Math.floor((x + w / 2) / cell) + 1, Math.floor((y + h / 2) / cell) + 1];
      let best = -1;
      for (let ring = 1, low = 1e9, q = (r() * 8192) | 0; best < 0 && ring < 30; ring = ring * 2 + 1)
        for (let v = Math.max(0, b - ring); v <= Math.min(gh - 1, b + ring); v++)
          for (let c = head[v * gw + Math.max(0, a - ring)], e = head[v * gw + Math.min(gw - 1, a + ring) + 1]; c < e; c++) {
            const o = list[c];
            const d = ((X[o] - x) ** 2 + (Y[o] - y) ** 2) * 5000 + odds[o % J] + luck[q++ & 8191];
            if (d < low) [low, best] = [d, o];
          }
      best = Math.max(0, best);
      const [k, j] = [Math.floor(best / J), best % J];
      // 沿着这条路挪到离它最近的那一刻，剩下的只有横着差的一点
      const [o, e] = [best - (j > 0), best + (j < J - 1)];
      const [dx, dy] = [X[e] - X[o], Y[e] - Y[o]];
      const slide = clamp(((x - X[best]) * dx + (y - Y[best]) * dy) / Math.max(1e-9, dx * dx + dy * dy), -0.6, 0.6) * (e - o);
      u16[i * 8 + 2] = (u16[i * 8 + 2] & ~511) | k;
      u16[i * 8 + 3] = (clamp(when(clamp((j + 1 + slide) / J) * far), 0.01, SPAN) / SPAN) * 65535;
      for (let q = 0; q < 3; q++) sum[k * 3 + q] += lin(u8[i * 16 + 8 + q] / 255) * u8[i * 16 + 11];
    }
    for (let k = 0; k < n; k++) {
      let c = [0, 1, 2].map((q) => sum[k * 3 + q]);
      const [hi, lo] = [Math.max(...c, 1e-6), Math.min(...c)];
      c = c.map((v) => (v - lo * 0.62) / (hi - lo * 0.62)); // 星的颜色比画里纯
      for (let q = 0; q < 3; q++) px[k * 4 + q] = 255 * srgb8(c[q]);
      px[k * 4 + 3] = 255;
    }
    return kit.tex(n, 2, { filter: 'nearest', data: px });
  };
  const srgb8 = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

  /** 画里最有代表性的几种颜色，提亮、提纯，小烟花用 */
  const palette = (px, n) => {
    const bins = new Map();
    let gray = 0;
    let all = 0;
    for (let i = 0; i < n; i++) {
      if (px[i * 4 + 3] < 128) continue;
      const c = [0, 1, 2].map((k) => px[i * 4 + k] / 255);
      const [hi, lo] = [Math.max(...c), Math.min(...c)];
      const s = hi ? (hi - lo) / hi : 0;
      const v = s * s * hi;
      all += 1;
      gray += v;
      if (v < 0.02) continue;
      const [r, g, b] = c;
      const hue = (hi === r ? (g - b) / (hi - lo) + 6 : hi === g ? (b - r) / (hi - lo) + 2 : (r - g) / (hi - lo) + 4) % 6;
      const k = Math.floor(hue * 3);
      const o = bins.get(k) || [0, 0, 0, 0];
      o[0] += v;
      for (let q = 0; q < 3; q++) o[q + 1] += c[q] * v;
      bins.set(k, o);
    }
    const list = [...bins].sort((a, b) => b[1][0] - a[1][0]);
    const pick = [];
    for (const [k, o] of list) {
      if (pick.length >= 5 || o[0] < list[0][1][0] * 0.03) break;
      if (pick.some((p) => Math.min(Math.abs(p.k - k), 18 - Math.abs(p.k - k)) < 2)) continue;
      let c = o.slice(1).map((x) => x / o[0]);
      const [hi, lo] = [Math.max(...c), Math.min(...c)];
      c = c.map((x) => lin(clamp((x - lo * 0.72) / (hi - lo * 0.72))));
      pick.push({ k, c });
    }
    const dull = gray / Math.max(1, all) < 0.004;
    return dull ? [[1, 0.96, 0.9], [0.8, 0.9, 1]] : pick.map((p) => p.c);
  };

  const shelf = new Map();
  /** 第 i 张画的火星。原画本身的贴图另由 dress 备：一场里只有头尾两张要用 */
  const load = (i) => {
    if (shelf.has(i)) return shelf.get(i);
    const p = kit.pics[i];
    const A = { i, p, pic: null, sparks: null, cell: null, hues: [GOLD], bg: rgb(p.bg) };
    A.ready = (async () => {
      const box = kit.fit(p);
      if (!i) await dress(A); // 头一张先把原画摆出来，别的随后
      // 一颗火星占多大：约两个 CSS 像素见方，凑近看得出是一颗一颗的，退一步是一张画
      const at = seat(A, sky());
      const want = clamp((at.w * at.h) / kit.dpr ** 2 / 2.3, 9000, kit.low ? 64000 : 140000);
      const k = Math.min(box.k, Math.sqrt((want * 5.2) / (p.w * p.h)));
      let px;
      let [w, h] = [0, 0];
      const t = await kit.sheet(i, k, {
        also(im, y) {
          px ||= new Uint8ClampedArray(im.width * 4 * (Math.round(p.h * k) + 64));
          w = im.width;
          h = Math.max(h, y + im.height);
          px.set(im.data, y * w * 4);
        },
      });
      t.drop();
      // 四边大半就是页面底色：纯色底的画
      let same = 0;
      let rim = 0;
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x += y && y < h - 1 ? w - 1 : 1) {
          const q = (y * w + x) * 4;
          rim++;
          if (px[q + 3] > 200 && Math.max(...[0, 1, 2].map((c) => Math.abs(px[q + c] / 255 - A.bg[c]))) < 0.05) same++;
        }
      const flat = (A.flat = same > rim * 0.5 && lum(A.bg) > 0.25);
      A.sparks = sow(px, w, h, want, ballOf(A, 260), { flat: flat ? A.bg : null, open: !!p.open, fade: flat || p.open ? 0 : 0.12, seed: spec.seed + i * 13 + 3 });
      A.hues = palette(px, w * h);
      A.cell = gaps(A.sparks, p);
      A.done = true;
      return A;
    })();
    shelf.set(i, A);
    return A;
  };
  /** 原画的贴图，正好是摆好时的大小 */
  const dress = async (A) => {
    const box = kit.fit(A.p);
    if (A.pic?.w === box.w && A.pic.h === box.h) return A;
    const old = A.pic;
    A.pic = await (A.i ? kit.sheet(A.i, box.k, { filter: 'mip' }) : kit.first({ filter: 'mip' }));
    old?.drop();
    return A;
  };
  /* 天上的字：一个字一发，用毛笔写，照画的办法撒成火星。一起挂在天上的是一拨，一拨里有几行，一行里有几发 */
  const EM = 220; // 写的时候一个字高多少像素
  const PAD = 0.03; // 四周留多少空，几个字高
  const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const FONT = `800 ${EM * 0.86}px "PingFang SC","Hiragino Sans GB","Noto Sans SC","Noto Sans CJK SC","Source Han Sans SC","Microsoft YaHei",system-ui,sans-serif`;
  const sets = spec.wish.map((lines, set) =>
    lines.map((line) =>
      line.map((o) => {
        pen.font = FONT;
        const a = o.box ? o.a / 1000 : pen.measureText(o.t).width / EM;
        const [l, b, r, t] = o.box ? o.box.map((v) => v / 1000) : [0, -0.15, a, 0.85]; // 墨迹在哪，基线是 0
        return { word: o, set, a, gap: o.gap / 1000, at: [(l + r) / 2, 0.35 - (b + t) / 2], done: true, p: { w: Math.ceil((r - l + 2 * PAD) * EM), h: Math.ceil((t - b + 2 * PAD) * EM), l, t }, hues: tints || [GOLD], bg: [0, 0, 0] };
      }),
    ),
  );
  /** 把一发里的字写出来，撒成火星。这一拨一共 n 发，发数多，每发的星就少几颗 */
  const ink = (A, k, n) => {
    const { word, p } = A;
    Object.assign(pen.canvas, { width: p.w, height: p.h });
    pen.setTransform(EM / 1000, 0, 0, EM / 1000, (PAD - p.l) * EM, (PAD + p.t) * EM); // 从这里起，一个字高是 1000，基线在 0
    pen.fillStyle = pen.createLinearGradient(0, -830, 0, 110);
    pen.fillStyle.addColorStop(0, '#ffefc9');
    pen.fillStyle.addColorStop(1, '#ffb347');
    if (word.box) pen.fill(new Path2D(word.d));
    else (pen.font = FONT.replace(/[\d.]+px/, '860px')), pen.fillText(word.t, 0, 0);
    if (word.red) (pen.fillStyle = '#ff3d3d'), pen.fill(new Path2D(word.red)); // 心是红的
    const px = pen.getImageData(0, 0, p.w, p.h).data;
    let full = 0;
    for (let i = 3; i < px.length; i += 4) full += px[i] > 127;
    const at = seat(A, sky());
    const want = clamp((at.w * at.h * full) / (p.w * p.h) / kit.dpr ** 2 / 1.9, 1500, kit.low ? 5000 : 9000); // 笔画里每两个 CSS 像素见方一颗
    A.sparks = sow(px, p.w, p.h, want, ballOf(A, Math.round(clamp(230 / Math.sqrt(n), 90, 170))), { open: true, fade: 0, seed: spec.seed + 71 + k * 7, word: true });
    return A;
  };
  /** 一行 n 发折成 r 行，每行几发。汉字两个两个地断，不拆开一个词 */
  const fold = (line, r) => {
    const n = line.length;
    const step = n % 2 || line.some((A) => A.word.t.length > 1) ? 1 : 2;
    if (n / step < r) return null;
    const each = Array.from({ length: r }, (_, i) => (Math.floor(n / step / r) + (i >= r - ((n / step) % r))) * step);
    let k = 0;
    return each.map((c) => line.slice(k, (k += c)));
  };
  const wide = (row) => row.reduce((s, A, i) => s + A.a + (i ? A.gap : 0), 0);
  const LEAD = 1.04; // 行距，几个字高
  const plans = new Map();
  /** 这一拨字怎么摆：折成几行字最大就折成几行。竖着的手机上「新年快乐」折成两行，字大一倍。出：每一发 → 摆在哪、一个字多高；box 是整拨占的地方 */
  const compose = (set, S) => {
    const id = `${set}|${S.W}|${S.H}`;
    if (plans.has(id)) return plans.get(id);
    const lines = sets[set];
    const tall = S.H > S.W ? 0.5 : 0.46; // 最多占窗口多高
    let best = null;
    const walk = (i, picked) => {
      if (i < lines.length) return [1, 2, 3, 4].map((r) => fold(lines[i], r)).forEach((rows) => rows && walk(i + 1, [...picked, rows]));
      // 各行尽量宽，但谁也别比最矮的那行高出太多；同一行折出来的一样高
      let size = picked.map((rows) => Math.min((S.W * 0.88) / Math.max(...rows.map(wide)), S.H * 0.3));
      size = size.map((v) => Math.min(v, Math.min(...size) * 1.35));
      const all = picked.reduce((s, rows, j) => s + rows.length * size[j] * LEAD, 0);
      const k = Math.min(1, (S.H * tall) / all);
      const n = picked.flat().length;
      const score = Math.min(...size) * k * 0.84 ** (n - lines.length); // 多折一行，字得大两成才值
      if (!best || score > best.score) best = { score, picked, size: size.map((v) => v * k), all: all * k };
    };
    walk(0, []);
    const where = new Map();
    let y = S.H * 0.35 - best.all / 2 - S.O[1];
    best.picked.forEach((rows, j) => {
      const s = best.size[j];
      for (const row of rows) {
        let x = (-wide(row) / 2) * s;
        row.forEach((A, i) => {
          x += i ? A.gap * s : 0;
          where.set(A, { x: x + A.at[0] * s, y: y + (LEAD / 2 + A.at[1]) * s, s });
          x += A.a * s;
        });
        y += s * LEAD;
      }
    });
    const wall = Math.max(...best.picked.map((rows, j) => Math.max(...rows.map(wide)) * best.size[j]));
    where.box = { x: 0, y: S.H * 0.35 - S.O[1], w: wall, h: best.all };
    if (plans.size > 12) plans.clear();
    plans.set(id, where);
    return where;
  };
  /** 离最近的火星多远，单位是火星的平均间隔 */
  const gaps = (sparks, p) => {
    const k = Math.min(1, 720 / Math.max(p.w, p.h));
    const size = [Math.max(2, Math.round(p.w * k)), Math.max(2, Math.round(p.h * k))];
    let [a, b] = [0, 1].map(() => kit.target(...size, { format: 'rgba16f', filter: 'nearest' }));
    gl.disable(gl.BLEND);
    a.bind();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    plant.set({ uSize: size });
    gl.bindVertexArray(sparks.dots);
    gl.drawArrays(gl.POINTS, 0, sparks.n);
    for (const s of [32, 16, 8, 4, 2, 1, 1]) {
      b.bind();
      spread.full({ uSrc: a, uStep: s, uSize: size });
      [a, b] = [b, a];
    }
    const out = kit.target(...size, { format: 'rgba16f' });
    out.bind();
    gap.full({ uSrc: a, uUnit: Math.sqrt((size[0] * size[1]) / sparks.n) });
    kit.screen();
    a.t.drop();
    b.t.drop();
    return out;
  };

  /* ── 夜空 ── */
  // 夜里的世界以画布像素计，原点在视线正中，水面在窗口八成高的地方
  const sky = () => {
    const [W, H] = [kit.W, kit.H];
    const hz = H * 0.8;
    const O = [W / 2, H * 0.4];
    const tall = hz - H * 0.095;
    const U = 0.53 * Math.hypot(Math.min(W * 0.93, tall), tall);
    return { W, H, hz, O, tall, U, D: U * 3.3, deep: hz - O[1] };
  };
  /** 画（或一发字）在夜空里摆多大、摆哪儿；R 是它炸开的那个球多大 */
  const seat = (A, S) => {
    if (A.word) {
      const { x, y, s } = compose(A.set, S).get(A);
      const [w, h] = [(A.p.w / EM) * s, (A.p.h / EM) * s];
      return { w, h, x, y, R: Math.max(GIRTH * Math.hypot(w, h), 1.05 * s) };
    }
    const f = kit.fit(A.p);
    const m = Math.min(S.tall / f.h, (S.W * 0.93) / f.w, 1);
    const [w, h] = [f.w * m, f.h * m];
    const y = S.H * 0.045 + h / 2 + (S.tall - h) * 0.42 - S.O[1];
    return { f, m, w, h, x: 0, y, R: GIRTH * Math.hypot(w, h) };
  };
  /** 炸开的那个球和画的比例，长度都以球的半径计 */
  const ballOf = (A, stars) => {
    const S = sky();
    const P = seat(A, S);
    return { w: P.w / P.R, h: P.h / P.R, y: P.y / P.R, D: S.D / P.R, form: A.word ? RISE : FORM, stars };
  };
  /** 镜头：c = 1 看整片夜空，0 是画摆好的样子 */
  const lens = (c, A, S) => {
    const { f, m, x, y } = seat(A, S);
    const M = m ** (c - 1);
    const X = mix(f.x + f.w / 2, S.O[0] + x, c) - x * M;
    const Y = mix(f.y + f.h / 2, S.O[1] + y, c) - y * M;
    return { X, Y, M, hz: Y + S.deep * M };
  };

  let art = load(0);
  await art.ready;
  const words = sets.map((lines, i) => lines.flat().map((A, k, all) => ink(A, i * 9 + k, all.length)));

  /* ── 节目单 ── */
  // 一条 cue 是一发：at 是点火的时刻，up 是升空用几秒，炸开后的样子由种类定。画面只看 T 和这张单子
  let T = 0;
  let on = false; // 夜场开着
  let cues = [];
  let home = Infinity; // 压轴那一发从什么时候起化开、长回原画
  let [turn, turnTo, rate] = [0, 0, 1]; // 按住时：绕到哪一侧、时间放慢到几成
  const HOLD = 1.1; // 画浮出来以后，过多久火星开始一粒粒烧尽

  // 烟花的种类。n 几颗星，g 每颗撒几粒，burn 烧几秒，life 余烬亮几秒，gold 余烬有多金，tail head 余烬和头多亮，fall 坠得多快，
  // grit 光带多像一粒粒的，loose 余烬散得多开，pace 炸开的快慢：1 是大朵的快慢，小朵的快一点，重的星慢一点
  const KINDS = {
    peony: { n: 170, g: 16, burn: 1.8, life: 0.24, gold: 0, tail: 0.8, head: 4, fall: 0.9, grit: 0.4, pace: 0.8 },
    mum: { n: 150, g: 60, burn: 2.1, life: 0.6, gold: 0.15, tail: 0.75, head: 1.6, fall: 0.9, grit: 0.8, pace: 0.85 },
    willow: { n: 120, g: 200, burn: 4.2, life: 1.3, gold: 0.95, tail: 0.75, head: 0.9, fall: 1.15, grit: 0.9 },
    ring: { n: 60, g: 18, burn: 1.7, life: 0.3, gold: 0, tail: 1, head: 4, fall: 0.9, grit: 0.4, shape: 1, pace: 0.8 },
    palm: { n: 16, g: 420, burn: 2.7, life: 0.95, gold: 0.8, tail: 1.9, head: 2.6, fall: 2, grit: 0.8, shape: 2, pace: 1.5 },
    crackle: { n: 130, g: 44, burn: 1.6, life: 0.55, gold: 0.6, tail: 0.5, head: 1, fall: 1, grit: 0.8, shape: 3, pace: 0.85 },
    crown: { n: 260, g: 320, burn: 4.3, life: 1.25, gold: 0.92, tail: 0.62, head: 1.1, fall: 1, grit: 0.95 },
    core: { n: 110, g: 10, burn: 1.7, life: 0.16, gold: 0, tail: 0.5, head: 6, fall: 1, grit: 0.4, pace: 0.9 }, // 芯：正中一小朵彩色的
    comet: { n: 1, g: 520, burn: 1, life: 0.6, gold: 0.35, tail: 2.6, head: 5, fall: 1, grit: 0.35, shape: 9 },
  };
  /** 这一发什么时候彻底没了：画要等最后一根金尾巴落完，压轴的一直留到收场 */
  const over = (q) => (q.kind === 'pack' ? q.end + 1.5 : q.mode === 2 ? Infinity : q.at + q.up + (q.mode ? Math.max(LAST, q.form + q.hold * 1.9 + 3.7) : LAST));

  /* ── 画一帧 ── */
  const fire = kit.target(4, 4, { format: 'rgba16f' });
  const smoke = kit.target(4, 4, { format: 'rgba16f' });
  const night = () => {
    const S = sky();
    const main = cues.find((c) => c.A && !c.A.word && T < c.at + c.up + 0.01) || cues.findLast((c) => c.A && !c.A.word);
    const A = main.A;
    const c = kit.ease(clamp((T - 0.05) / 1.45)) * (1 - kit.ease(clamp((T - home - 0.1) / 1.75)));
    const dusk = soft(0, 0.62, T) * (1 - soft(home + 0.75, home + SETTLE, T));
    const V = lens(c, A, S);
    const Q = Math.min(1, Math.sqrt((kit.low ? 2e6 : 5.6e6) / (kit.W * kit.H))) * (kit.q < 0.7 ? 0.8 : 1);
    fire.size(kit.W * Q, kit.H * Q);
    smoke.size(kit.W / 5, kit.H / 5);
    const px = kit.dpr * Q; // 一个 CSS 像素
    const [cs, sn] = [Math.cos(turn), Math.sin(turn)];
    const base = { uRes: [fire.w, fire.h], uYaw: [cs, sn], uCam: [V.X * Q, V.Y * Q, V.M * Q, S.D], uHz: V.hz * Q, uNoise: noise, uEmber: EMBER, uPx: px };
    /** 世界里的一点 → 画布上的位置和那里的放大倍数 */
    const onto = ([x, y, z]) => {
      const s = (S.D / Math.max(S.D * 0.12, S.D - (z * cs - x * sn))) * V.M;
      return [V.X + (x * cs + z * sn) * s, V.Y + y * s, s];
    };
    const lamps = []; // 照亮烟和天的光：[x, y, 多大, 多亮] 和颜色
    const puffs = [];
    const glow = (p, r, hue, power) => {
      flare.set({ ...base, uSpot: [p[0] * Q, p[1] * Q, r * Q, power], uHue: hue });
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    /** 一个刺眼的点，外面一大圈柔光 */
    const blast = (p, r, hue, power) => {
      glow(p, r * 0.13, [1, 0.9, 0.7], 14 * power);
      glow(p, r, hue, 0.9 * power);
    };
    const lamp = (p, r, hue, power) => power > 0.004 && lamps.push([[p[0], p[1], r * p[2], power], hue]);
    let keep = [0, 0, 1, 1]; // 天上挂着画的时候，花冠让开这一块
    let veil = 0;
    /** 一朵的光带和火星 */
    const star = (o, C, L, t, k = 1) => {
      if (t > LAST) return;
      const g = Math.max(4, Math.round(o.g * (kit.low ? 0.6 : 1) * k));
      const all = {
        ...base,
        uStar: [o.n, g, o.R, o.burn],
        uTrail: [o.life, o.gold, o.tail, o.head],
        uC: C,
        uL: L,
        uTint: o.c1,
        uTurn: o.c2,
        uT: t,
        uSeed: o.seed,
        uUp: o.up || o.pace || 1,
        uLoose: o.loose ?? 0.03,
        uOwn: o.clan ? 1 : 0,
        uClan: o.clan || noise,
        uKind: o.shape || 0,
        uAxis: o.axis || [0, 1, 0],
        uFall: o.fall,
        uKeep: keep,
        uVeil: veil,
        uGrit: o.grit,
      };
      gl.bindVertexArray(null);
      ribbon.set(all);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, SEG * 2 + 2, o.n);
      shell.set(all);
      gl.drawArrays(gl.POINTS, 0, o.n * g);
    };
    /** 画的火星：mode 0 画熄了落进水里，1 炸开、落着落着浮出画、烧尽，2 落到画上停稳、就地化开 */
    const sparks = (q, mode, t, C) => {
      const { sparks: s, pic, word } = q.A;
      const P = seat(q.A, S);
      const area = P.w * P.h * (V.M * Q) ** 2;
      const all = {
        ...base,
        uBox: [P.w, P.h, P.R, s.soft],
        uHome: [P.x, P.y],
        uLook: [Math.max(Math.sqrt(area / s.n) * (word ? 0.23 : 0.34), 0.62), ((area / s.cells) * (word ? 2.3 : 2.1)) / Math.PI, mode === 2 ? clamp((T - home) / 1.25) : 0], // 一颗多大，多亮，化开了几成
        uC: C,
        uGold: GOLD,
        uGild: s.bare ? 0.1 : 0.5, // 还是金火的时候多亮。字和贴纸只有笔画上有火星，亮了就提前露馅
        uT: t,
        uForm: q.form || FORM,
        uHold: q.hold || HOLD,
        uTail: 0.05,
        uMode: mode,
        uSeed: spec.seed,
        uClan: s.clan,
        uGrit: 0.5,
        uLong: mode === 1 ? Math.min(s.n, Math.round(area / (px * 11.5) ** 2)) : 0, // 长尾巴只挑几千颗：再多就糊成一整块
      };
      gl.bindVertexArray(s.vao);
      spark.set(all);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, mode === 1 && t > all.uForm + all.uHold * 1.9 + 1.6 ? all.uLong : s.n); // 后来只剩拖长尾巴的那些
      if (mode !== 1 || t < all.uForm + all.uHold * 0.7) return;
      thread.set(all);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, SEG * 2 + 2, all.uLong);
    };

    fire.bind();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    if (dusk > 0) {
      shore.set({ ...base, uOn: dusk * 0.8 });
      gl.bindVertexArray(null);
      gl.drawArrays(gl.POINTS, 0, 110);
    }
    let view = -1; // 画本身露不露面：1 正在化成火星，2 正从火星里长回来
    if (T < wait(A)) view = 0;
    for (const q of cues) {
      const t = T - q.at;
      if (t < 0 || T > over(q)) continue;
      const L = [q.L[0] * S.U, S.deep - 3 * kit.dpr, 0];
      if (q.kind === 'pack') {
        if (t < PACK + 0.02) view = 1;
        sparks(q, 0, t, L);
        continue;
      }
      const P = q.A && seat(q.A, S);
      const C = P ? [P.x, P.y - LIFT * P.R, 0] : [q.C[0] * S.U, q.C[1] * S.U, (q.C[2] || 0) * S.U];
      const big = q.A ? 1 : 0.62;
      if (t < q.up + 1.4) star({ ...KINDS.comet, R: S.U, burn: q.up, up: q.up, life: q.A ? 0.62 : 0.4, c1: GOLD, c2: GOLD, seed: q.seed }, C, L, t, big); // 尾巴在炸开以后才慢慢散掉
      if (t < q.up) {
        const p = onto([mix(L[0], C[0], 0.4), mix(L[1], C[1], 1 - (1 - t / q.up) ** 2.1), 0]);
        lamp(p, S.U * 0.32 * big, GOLD, 0.5 * big);
        if (t < 0.3) lamp(onto(L), S.U * 0.3, GOLD, 2.4 * Math.exp(-t / 0.07) * big), blast(onto(L), 44 * kit.dpr * big, GOLD, Math.exp(-t / 0.07));
        continue;
      }
      const b = t - q.up;
      const p = onto(C);
      if (q.A) {
        const [hue, two] = [q.A.hues[0], q.A.hues[1] || SILVER];
        const clan = q.A.sparks.clan;
        if (q.mode === 2 && T > home) view = 2;
        blast(p, P.R * (0.2 + 0.7 * b) * p[2], [1, 0.7, 0.4], Math.exp(-b / 0.055));
        sparks(q, q.mode, b, C);
        const dim = q.mode === 2 ? 1 - soft(home, home + 1.4, T) : 1;
        const box = q.A.word ? compose(q.A.set, S).box : P; // 一拨字一起让：旁边那发的花冠也别盖住字
        const mid = onto([box.x, box.y, 0]);
        keep = [mid[0] * Q, mid[1] * Q, (box.w / 2) * V.M * Q, (box.h / 2) * V.M * Q];
        veil = (q.A.sparks.bare ? 0.8 : 0.94) * soft(q.form - 1.9, q.form - 0.4, b);
        star({ ...KINDS.crown, n: clan.w, clan, R: P.R, c1: mixed(GOLD, hue, 0.12), c2: GOLD, seed: q.seed }, C, C, b, clamp(1 / Math.sqrt(q.of || 1), 0.35, 1)); // 一拨发数多，每颗撒得少一点
        veil = 0;
        if (!q.A.word || tints) star({ ...KINDS.core, R: P.R * 0.44, c1: hue, c2: two, seed: q.seed + 1 }, C, C, b, q.A.word ? 0.6 : 1);
        lamp(p, P.R, [1, 0.72, 0.45], 0.4 * Math.exp(-b / 0.16));
        lamp(p, P.R * 1.35, mixed(hue, GOLD, 0.7), (0.3 + 0.8 * Math.exp(-b / 0.9)) * soft(0, 0.2, b) * Math.exp(-b / 3) * dim);
        smoky(puffs, p, P.R, b, q.seed, 0.5);
      } else {
        const o = KINDS[q.type];
        const R = q.R * S.U;
        blast(p, R * (0.22 + 0.7 * b) * p[2], [1, 0.7, 0.4], 0.8 * Math.exp(-b / 0.045));
        star({ ...o, R, c1: q.c1, c2: q.c2, seed: q.seed, axis: q.axis }, C, C, b, q.k);
        if (q.type === 'ring') star({ ...KINDS.core, n: 60, R: R * 0.45, c1: q.c2, c2: q.c2, seed: q.seed + 1 }, C, C, b, q.k);
        lamp(p, R * 1.2, [1, 0.75, 0.5], 0.6 * Math.exp(-b / 0.12));
        lamp(p, R * 1.7, mixed(q.c1, GOLD, 0.3 + 0.6 * o.gold), 0.8 * soft(0, 0.15, b) * Math.exp(-b / 0.8));
        smoky(puffs, p, R, b, q.seed, 0.32);
      }
    }
    gl.disable(gl.BLEND);

    // 烟按亮度挑最要紧的几团，画在小图上
    lamps.sort((a, b) => b[0][3] - a[0][3]);
    puffs.sort((a, b) => b[0][3] - a[0][3]);
    const flat = (list, n, k, w, s = 1) => Float32Array.from({ length: n * w }, (_, i) => (list[Math.floor(i / w)]?.[k][i % w] ?? 0) * (i % w < 3 ? s : 1));
    const sq = smoke.w / kit.W;
    smoke.bind();
    haze.full({ uRes: [smoke.w, smoke.h], uTime: T, uNoise: noise, uLamp: flat(lamps, LAMPS, 0, 4, sq), uLampC: flat(lamps, LAMPS, 1, 3), uPuff: flat(puffs, PUFFS, 0, 4, sq), uPuffS: flat(puffs, PUFFS, 1, 2) });
    const near = kit.soften(fire, fire.w, fire.h, 3, 'near', 'rgba16f');
    const wide = kit.soften(near, near.w, near.h, 5, 'wide', 'rgba16f');
    const P = seat(A, S);
    const [w, h] = [P.w * V.M, P.h * V.M];
    kit.screen();
    last.full({
      uFire: fire,
      uGlow: near,
      uWide: wide,
      uHaze: smoke,
      uPic: A.pic || art.pic, // 中间那几张只有火星，没有原画：这时 uMode 是 -1，用不上
      uCell: A.cell,
      uNoise: noise,
      uRes: [kit.W, kit.H],
      uView: [V.X + P.x * V.M - w / 2, V.Y + P.y * V.M - h / 2, w, h],
      uWin: view === 1 ? [T - wait(A), 0, 1, 1] : [T, home, 0.55, 1.1],
      uPage: A.bg,
      uHz: V.hz,
      uDusk: dusk,
      uBlaze: T > home ? Math.min(1, dusk * 1.5) : 1,
      uPx: kit.dpr,
      uTime: T,
      uExp: 1.15,
      uAspect: P.w / P.h,
      uSeed: spec.seed,
      uPan: turn * S.D * 0.8,
      uPaper: A.flat ? 1 : 0,
      uMode: view,
    });
  };
  const mixed = (a, b, k) => a.map((v, i) => mix(v, b[i], k));
  /** 炸过的地方留下的两团烟，慢慢胀、慢慢飘 */
  const smoky = (list, p, R, b, seed, thick) => {
    const e = 1 - Math.exp(-b / 0.9);
    const d = thick * soft(0.04, 0.7, b) * Math.exp(-b / 3.2);
    if (d < 0.01) return;
    for (const [k, x, y] of [
      [0, -0.24, 0.1],
      [1, 0.32, -0.04],
    ])
      list.push([[p[0] + (x + 0.05 * b) * R * p[2], p[1] + (y + 0.02 * b) * R * p[2], R * p[2] * (0.36 + 0.74 * e), d], [((seed * 0.37 + k * 0.41) % 1) + 0.1, b]]);
  };

  const paint = () => {
    if (on) return night();
    kit.screen();
    gl.clearColor(...art.bg, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const f = kit.view;
    calm.set({ uBox: [f.x, f.y, f.w, f.h], uRes: [kit.W, kit.H], uPic: art.pic });
    gl.bindVertexArray(null);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disable(gl.BLEND);
  };

  /* ── 编排一场 ── */
  let dice = kit.rng(spec.seed + 5);
  const pick = (list) => list[Math.floor(dice() * list.length)];
  /** 一发小烟花。x、y 是炸点，以 sky().U 计；t 是炸开的时刻 */
  const flower = (type, [x, y], R, t, { c1, c2, up = 0.95, from = 0.45, k = 1, own } = {}) => {
    const H = tints || art.hues;
    c1 ??= pick(H);
    c2 ??= dice() < 0.5 ? c1 : pick([...H, GOLD, SILVER]);
    const a = [(dice() - 0.5) * 1.1, 0.75 + dice() * 0.5, 0.62 + dice() * 0.35]; // 环朝着人斜过来，不会侧成一条线
    const n = Math.hypot(...a);
    return { kind: 'flower', type, at: t - up, up, C: [x, y, (dice() - 0.5) * 0.5], L: [x * from + (dice() - 0.5) * 0.2, 0], R, c1, c2, axis: a.map((v) => v / n), k, own, seed: 3 + Math.floor(dice() * 900) };
  };
  /** 天上的位置：u 从 -1 到 1 横跨窗口，v 从 0 到 1 由水面到顶 */
  const spot = (u, v) => ((S) => [(u * S.W) / 2 / S.U, (S.deep - v * S.hz) / S.U])(sky());
  // 小烟花的谱子：种类，炸在哪，多大，隔多久下一发。头几发疏、大，后面密
  const SCORE = [
    ['willow', -0.46, 0.7, 0.6, 0.36],
    ['peony', 0.44, 0.76, 0.46, 0.5],
    ['ring', -0.08, 0.6, 0.4, 0.34],
    ['mum', 0.66, 0.52, 0.42, 0.28],
    ['crackle', -0.7, 0.55, 0.4, 0.32],
    ['mum', -0.3, 0.8, 0.44, 0.25],
    ['palm', 0.32, 0.62, 0.46, 0.42],
    ['peony', -0.56, 0.62, 0.5, 0.3],
    ['willow', 0.5, 0.74, 0.55, 0.45],
    ['mum', 0.02, 0.82, 0.46, 0.33],
    ['ring', 0.62, 0.58, 0.36, 0.3],
  ];
  /** 放 n 发小烟花，第一发在 t 炸开；多于十发的，最后六发排成一排。返回最后一发炸开的时刻 */
  const barrage = (list, t, n) => {
    const H = tints || art.hues;
    const row = n >= 10 ? 6 : 0;
    for (let k = 0; k < n - row; k++) {
      const [type, u, v, R, gap] = SCORE[k % SCORE.length];
      const again = k >= SCORE.length ? 0.16 : 0;
      const gold = type === 'willow' || type === 'palm';
      const c = gold ? GOLD : type === 'crackle' ? SILVER : H[k % H.length];
      list.push(flower(type, spot(u + (dice() - 0.5) * again, v + (dice() - 0.5) * again), R, t, { c1: c, c2: gold || type === 'crackle' ? GOLD : type === 'mum' ? (k % 2 ? c : GOLD) : H[(k + 1) % H.length] }));
      t += gap;
    }
    for (let i = 0; i < row; i++) list.push(flower(i % 2 ? 'peony' : 'mum', spot(-0.8 + i * 0.32, 0.42 + 0.16 * Math.sin((i / 5) * Math.PI) + 0.05 * dice()), 0.22, t + i * 0.09, { c1: H[i % H.length], up: 0.7, from: 0.25, k: 0.6 }));
    return t + row * 0.09;
  };
  const wait = (A) => (lum(A.bg) > 0.3 ? WAIT : 0);
  const lift = () => wait(art) + PACK + 0.18; // 第一发点火的时刻
  const goal = () => (art.i + count - 1) % count; // 一场放完停在哪一张
  /** 一场：眼前这张熄了落进水里，升空、炸开、浮出画、烧尽；几张画就一张张来；再放字和小烟花；压轴的一张化开成原画 */
  const program = () => {
    dice = kit.rng(spec.seed + 5);
    const list = [{ kind: 'pack', at: wait(art), end: PACK + 0.18, A: art, L: [0, 0] }];
    let t = lift();
    const send = (A, up, o) => {
      list.push({ kind: 'art', at: t, up, A, mode: 1, form: FORM, hold: HOLD, L: [0, 0], seed: 7 + list.length * 4, ...o });
      t += up + (o?.form || FORM);
    };
    const alone = count === 1 && !spec.flowers && !words.length;
    if (alone) send(art, 1.35, { mode: 2 });
    else {
      // 上一张还在落，下一发就上去了
      for (let k = 0; k < Math.max(1, count - 1); k++) send(load((art.i + k) % count), k ? 1.1 : 1.35), (t += 0.7);
      if (words.length) {
        const n = Math.round(spec.flowers * 0.4);
        if (n) t = barrage(list, t + 0.9, n) - 0.2;
        for (const set of words) {
          // 一个字一发，一声接一声地上去；先上去的落得久一点，挂齐了再一起烧尽
          const beat = set.length > 1 ? clamp(1.5 / (set.length - 1), 0.2, 0.42) : 0;
          const more = beat * (set.length - 1);
          const S = sky();
          set.forEach((A, k) => ((late) => list.push({ kind: 'art', at: t + k * beat, up: 1.05, A, mode: 1, form: RISE + late, hold: 2.3 + late, L: [(seat(A, S).x * 0.6) / S.U, 0], seed: 7 + list.length * 4, of: set.length }))((more - k * beat) / 2));
          t += more + 1.05 + RISE + 1.9;
        }
        if (spec.flowers - n) t = barrage(list, t + 0.3, spec.flowers - n) - 0.5;
      } else if (spec.flowers) t = barrage(list, t + 1.1, spec.flowers) - 0.5;
      send(load(goal()), 1.35, { mode: 2 });
    }
    return { list, home: t + 0.45 };
  };
  const END = SETTLE + 0.12; // 长回原画以后多久收场
  let finale = null; // 压轴那一发
  let taught = false;
  let own = kit.rng(spec.seed + 91); // 用户自己放的，花样另掷

  const go = () => {
    if (on || !art.done) return;
    const p = program();
    [cues, home] = [p.list, p.home];
    finale = cues.findLast((c) => c.mode === 2);
    T = 0;
    on = true;
    kit.hint('');
    kit.sound.shot(tape.ember, { gain: 0.14, wait: wait(art) });
    label();
  };
  /** 压轴那一发挪到 t 点火 */
  const hold = (t) => {
    finale.at = t;
    home = t + finale.up + finale.form + 0.45;
  };
  /** 现在就收：没点的都不点了，压轴的上 */
  const wrap = () => {
    if (!on || T >= finale.at) return;
    cues = cues.filter((c) => c === finale || c.at <= T);
    hold(Math.max(T, lift()));
    label();
  };
  /** 用户点的一发：炸在指尖。接着玩就不催，压轴的往后让 */
  const shoot = (px, py, small) => {
    if (!on || T < lift() - 0.4 || T > home) return;
    const S = sky();
    const [x, y] = [(px - S.O[0]) / S.U, Math.min(py - S.O[1], S.deep - S.H * 0.09) / S.U];
    const keep = dice;
    dice = own;
    const up = small ? 0.42 : 0.52;
    cues.push(flower(small ? pick(['peony', 'mum']) : pick(['willow', 'peony', 'ring', 'mum', 'crackle', 'palm', 'mum', 'peony']), [x, y], small ? 0.2 : 0.34 + 0.14 * dice(), T + up, { up, from: 0.7, k: small ? 0.5 : 1, own: true }));
    dice = keep;
    if (T < finale.at) {
      cues = cues.filter((c) => c.kind !== 'flower' || c.own || c.at <= T);
      if (finale.at < T + 3.2) hold(T + 3.2);
    }
  };

  /* ── 玩：点一下炸一朵，划过去放一排，按住时间就慢下来，按着拖是绕着看 ── */
  let grip = ''; // new 刚按下，hold 按住了，swipe 划着
  let from = [0, 0];
  const label = () => {
    const free = on && T < finale.at;
    kit.main(on ? (free ? kit.t('stay') : '') : kit.t('go'), on ? wrap : go);
    kit.tone(on ? false : undefined);
  };
  const press = (at) => {
    from = [at.px, at.py];
    grip = on ? 'new' : 'first';
    kit.hint('');
    if (!on) go();
  };
  const move = (at) => {
    if (!at.down) return;
    const d = Math.hypot(at.px - from[0], at.py - from[1]) / kit.dpr;
    if (grip === 'hold') turnTo = clamp(((at.px - from[0]) / kit.W) * 2.6, -1.1, 1.1);
    else if (d > (grip === 'swipe' ? 62 : 16) && on && grip) {
      grip = 'swipe';
      from = [at.px, at.py];
      shoot(at.px, at.py, true);
    }
  };
  const release = (at) => {
    if (grip === 'new') shoot(at.px, at.py);
    grip = '';
  };

  /* ── 声音：只有烟花自己的，全是现场录音，哪张画都一样 ── */
  const tape = spec.sounds?.show || {};
  /** T 从 a 走到 b，中间该响的都响一声。声音比光慢一点点到 */
  const hear = (a, b) => {
    const { shot, dice } = kit.sound;
    const hit = (t) => a < t && b >= t;
    const half = kit.W / 2 / sky().U;
    for (const q of cues) {
      if (!q.up) continue;
      const boom = q.at + q.up;
      const pan = clamp(((q.C ? q.C[0] : q.L[0] / 0.6) / half) * 0.75, -0.8, 0.8);
      const k = q.A ? (q.of || 1) ** -0.3 : clamp(q.R / 0.5, 0.3, 1);
      if (hit(q.at)) {
        shot(tape.launch, { gain: q.A ? 0.75 * k : 0.45 * k, rate: 0.85, low: 2200, pan: pan * 0.5 });
        if (q.A || (q.up > 0.8 && dice() < 0.4)) shot(tape.whistle, { gain: q.A ? 0.2 * k : 0.07, rate: 0.95, low: 5000, dur: q.up - 0.1, pan: pan * 0.7, wait: 0.06 }); // 小的不是发发都带哨
      }
      if (hit(boom)) {
        const wait = q.A ? 0.03 : 0.05 + 0.06 * dice();
        if (q.A) {
          shot(tape.burst, { gain: 1.3 * k, rate: 0.85, low: 6500, pan, wait });
          // 对岸的山把它滚回来，一声比一声闷
          shot(tape.burst, { gain: 0.8 * k, rate: 0.66, low: 520, rise: 0.25, pan: -0.35, wait: 0.35 });
          shot(tape.burst, { gain: 0.5 * k, rate: 0.55, low: 380, rise: 0.6, pan: 0.35, wait: 1.1 });
        } else shot(tape.pop, { gain: k, rate: 1.2 - 0.3 * k, low: 7000, pan, wait });
        // 金的余烬飘下来，先密密地噼啪一阵，快落尽了只剩零星几声；彩色的星没有尾巴，不响
        const glow = q.A ? 1 : { willow: 0.6, palm: 0.35, crackle: 1 }[q.type];
        if (glow) {
          shot(tape.crackle, { gain: 0.2 * glow * k, rate: 0.9, pan, wait: 0.55 });
          shot(tape.ember, { gain: 0.16 * glow * k, rate: 0.8 + 0.3 * dice(), pan, wait: 1.7 });
        }
      }
      if (q.mode === 1 && hit(boom + q.form + q.hold)) shot(tape.ember, { gain: 0.12 * k, rate: 0.8 + 0.3 * dice() });
    }
  };

  const step = (dt) => {
    if (kit.at.down && (grip === 'new' || grip === 'first') && kit.at.held > 0.32 && on) {
      grip = 'hold';
      from = [kit.at.px, kit.at.py];
      turnTo = 0;
    }
    const slow = grip === 'hold' && on;
    rate += ((slow ? 0.05 : 1) - rate) * (1 - Math.exp(-dt * 7));
    turn += ((slow ? turnTo : 0) - turn) * (1 - Math.exp(-dt * 6));
    if (!on) {
      if (kit.due(spec.auto, 0.8)) go();
      return;
    }
    // 下一张还没备好：后面的都先等一等
    if (cues.some((c) => c.up && c.A && T < c.at && T >= c.at - 0.1 && !(c.A.done && (c !== finale || c.A.pic)))) {
      for (const c of cues) if (c.at > T) c.at += dt * rate;
      home += dt * rate;
    }
    const was = T;
    T += dt * rate;
    hear(was, T);
    if (was < finale.at && T >= finale.at) label();
    if (!taught && T > lift() + 1.3 + FORM + HOLD && T < finale.at) (taught = true), kit.hint(kit.t('play'), 5);
    cues = cues.filter((c) => T < over(c));
    if (T < home + END) return;
    on = false;
    cues = [];
    art = finale.A;
    kit.look(art.i);
    label();
    ready();
    kit.tell('done');
  };
  /** 备好下一场要用的：眼前这张和压轴那张的原画，还有中间几张的火星 */
  const ready = async () => {
    for (let k = 0; k < count; k++) await load((art.i + k) % count).ready;
    await dress(art);
    await dress(load(goal()));
    for (const A of shelf.values()) if (A.pic && A !== art && A.i !== goal() && A !== finale?.A) A.pic = void A.pic.drop();
  };
  const rest = () => {
    on = false;
    cues = [];
    finale = null;
    T = turn = turnTo = 0;
    rate = 1;
    grip = '';
    own = kit.rng(spec.seed + 91);
    if (art.i) (art = load(0)), kit.look(0);
    label();
  };
  const all = ready();
  if (kit.manual) await all; // 检查和出片：全备好了再开始
  if (kit.ui) kit.hint(kit.t('hint'), 8);

  const plan = program();
  const shows = plan.list.filter((c) => c.A && c.up);
  // 检查图要看的：第一张画、每一拨字、再是别的画，各在刚落到位的时候
  const look = [shows[0], ...words.map((set) => shows.findLast((c) => set.includes(c.A))), ...shows.slice(1, -1).filter((c) => !c.A.word)].slice(0, 5);
  return {
    step,
    paint,
    rest,
    press,
    move,
    release,
    async size(settled) {
      if (!settled) return;
      for (const A of [...shelf.values(), ...words.flat()]) A.sparks?.aim(ballOf(A, A.sparks.ball.stars));
      for (const A of shelf.values()) if (A.pic) await dress(A);
    },
    quiet: () => !on && !kit.at.down,
    waiting: () => (load(goal()).pic && [...shelf.values()].every((A) => A.done) ? null : ready()),
    shown: () => kit.pics[on ? (T > home ? finale.A.i : art.i) : art.i],
    state: () => ({ T: +T.toFixed(3), on, rate: +rate.toFixed(2), cues: cues.length, home: +home.toFixed(2), pic: art.i, sparks: art.sparks.n, stars: art.sparks.clan.w, hues: art.hues.map((c) => c.map((v) => +v.toFixed(2))) }),
    demo: {
      seconds: 0.8 + plan.home + END + 0.7,
      look: look.map((c) => 0.8 + c.at + c.up + c.form).sort((a, b) => a - b),
      run(t) {
        kit.idle = 0;
        if (t >= 0.8 && !on && !finale) go();
      },
    },
  };
});
