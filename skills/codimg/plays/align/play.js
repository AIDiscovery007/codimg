/* 错位。几张画的碎片悬在同一团空间里，一片都不动，动的只是镜头。
   每一片待在自己的视线上：从自己那张画的视点看，投影正好落回原位；所在的平面同时穿过另外两个视点，从那里看侧成一条线，面积是零。
   所以站在哪个视点，就只看见哪张画，而且严丝合缝 */
codimgStage(async (kit) => {
  const { gl, spec, clamp, mix } = kit;
  const count = kit.pics.length;
  const solo = count === 1; // 只有一张：侧面是同一批碎片按颜色排的色谱
  const faces = solo ? 2 : count;
  const D = 2.4; // 镜头到画面的距离，以窗口高度为 1
  const FAR = 14; // 只有一张画时，转到侧面镜头退远、视角收窄：近大远小会把排好的队又拉散
  const DEG = Math.PI / 180;
  const want = spec.pieces.map((n) => Math.round(kit.low ? Math.min(n, 5000) : n));

  /* ── 向量 ── */
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
  const unit = (a) => {
    const l = Math.hypot(...a) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  };
  const angle = (a, b) => Math.atan2(Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]), dot(a, b));
  /** 球面上从 a 走向 b，走 t 成 */
  const slerp = (a, b, t) => {
    const th = angle(a, b);
    if (th < 1e-6) return add(a, add(b, a, -1), t);
    return add([0, 0, 0].map((_, i) => (a[i] * Math.sin((1 - t) * th)) / Math.sin(th)), b, Math.sin(t * th) / Math.sin(th));
  };
  const sm = (a, b, x) => ((x = clamp((x - a) / (b - a))), x * x * (3 - 2 * x));

  // 正对的那一面 A 永远在 +z，H 在它的左边或右边（sx），V 在头顶或脚下（sy）；rho 是看 V 时画面转多少，走弧线上去的到顶正好摆正
  let roles;
  let pole = []; // 每一面的视点方向
  let fr = []; // 每一面那张画的 [右, 上, 朝镜头]
  const orient = (r) => {
    roles = r;
    const { A, H, V, sx, sy, rho } = r;
    const [c, s] = [Math.cos(rho), Math.sin(rho)];
    [pole, fr] = [[], []];
    [pole[A], fr[A]] = [[0, 0, 1], [[1, 0, 0], [0, 1, 0], [0, 0, 1]]]; // prettier-ignore
    [pole[H], fr[H]] = [[sx, 0, 0], [[0, 0, -sx], [0, 1, 0], [sx, 0, 0]]]; // prettier-ignore
    if (V >= 0) [pole[V], fr[V]] = [[0, sy, 0], [[c, 0, -s], [-sy * s, 0, -sy * c], [0, sy, 0]]]; // prettier-ignore
  };
  /** 镜头站在 d 方向上看原点：右、上、朝镜头。三张画时越往头顶越慢慢侧过来 */
  const eye = (d) => {
    const yaw = Math.atan2(d[0], d[2]);
    const flat = [Math.cos(yaw), 0, -Math.sin(yaw)];
    const up = [d[1] * flat[2], d[2] * flat[0] - d[0] * flat[2], -d[1] * flat[0]];
    const pitch = Math.asin(clamp(d[1], -1, 1));
    const r = roles.V >= 0 ? Math.sign(pitch) * (roles.rho - yaw) * sm(10 * DEG, 86 * DEG, Math.abs(pitch)) : 0;
    const [c, s] = [Math.cos(r), Math.sin(r)];
    return [flat.map((v, i) => v * c + up[i] * s), up.map((v, i) => v * c - flat[i] * s), d];
  };

  /* ── 着色器 ── */
  // 一片的摆放。都在这张画自己的坐标里算：x 右，y 上，z 朝自己的视点
  const PLACE = `layout(location=0) in vec4 aB;layout(location=1) in vec4 aS;
uniform vec4 uA;uniform vec2 uOff;uniform mat3 uF,uEye;uniform vec3 uV1,uV2;uniform vec4 uLens;uniform vec2 uView;uniform int uKind;uniform float uAmp,uPad,uSide,uBorn;
const float D=${D.toFixed(2)};
vec3 vH,W,N,C;
void place(){
 vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.,q=vec2(aB.x-uA.x*.5,uA.y*.5-aB.y)*uA.z+uOff;
 float z=aS.x*uAmp*uSide;if(uKind==2)z/=1.+z/D; // 只有一张画：侧面的镜头会移轴，照它反推，排出来才间隔均匀
 C=vec3(q*(1.-z/D),z);vec3 V=vec3(0.,0.,D),n;
 if(uKind==0)n=cross(uV1-C,uV2-C);
 else if(uKind==1){vec3 e=normalize(uV1-C),t=V-C;n=t-e*dot(t,e);}
 else n=vec3((1.7+.8*aS.y)*uSide,(aS.z-.5)*.5,1.);
 n=normalize(n);if(n.z<0.)n=-n;
 vec2 g=vec2(aB.x+c.x*(aB.z+uPad),aB.y-c.y*(aB.w+uPad));
 vec3 R=vec3(vec2(g.x-uA.x*.5,uA.y*.5-g.y)*uA.z+uOff,-D);float k=dot(n,C-V)/dot(n,R);
 vH=vec3(g/uA.xy*k,k);W=uF*(V+R*k);N=uF*n;C=uF*C;if(aS.w>uBorn)W=C;
}
vec4 lens(vec3 w){vec3 v=w*uEye;float z=1.-v.z/uLens.x+v.x*uLens.w;return vec4(v.xy*uLens.yz+uView*max(z,.02),(-v.z*.3)*max(z,.02),max(z,.02));}`; // prettier-ignore
  // 受光：明暗只在碎片自己的颜色上加减，不掺底色也不掺灰，转起来颜色才和原画一样鲜。k 是亮度的倍数：
  // 压暗时乘下去再加浓一点，提亮时按比例提。
  // 越亮的颜色越没有余地再提亮，压暗也跟着压得浅：不管画是亮是暗，整体亮度都和原画差不多
  const RIM = 0.95; // 色谱裁到多宽多高：边上碎片稀，裁掉一点才齐
  const LIGHT = `uniform float uLit,uAir;uniform vec3 uKey;
vec3 shade(vec3 c,float k){float m=max(c.r,max(c.g,c.b));if(k<1.)k=1.-(1.-k)*(1.-.45*m);vec3 d=max(vec3(0.),m-(m-c)*(1.+.16*uAir+.32*clamp(1.-k,0.,1.)));return d*k/max(1.,m*k);}`;
  const VERT = `${PLACE}
${LIGHT}
uniform vec3 uSun;uniform mat3 uRay;out vec3 vU;out vec3 vS;flat out vec4 vL;flat out uint vI;
void main(){place();gl_Position=lens(W);vU=vH;vI=uint(gl_InstanceID);
 vec3 e=C*uEye,d=uEye[2],j=normalize(N+(vec3(aS.y,aS.z,aS.w)-.5)*.62),to=normalize(d*D-C);if(dot(j,to)<0.)j=-j;
 float s=max(0.,dot(j,normalize(uSun+to)));
 vL=vec4(dot(j,uKey)*.5+.5,pow(s,70.)*(.5+.9*aS.w)*uAir,clamp((-e.z+.05)*1.1,0.,1.)*uAir,uAir);
 vS=(W*uRay)*vec3(.5/1.25,.5/1.25,.5/1.4)+.5;
}`;
  const FRAG = `${LIGHT}
in vec3 vU;in vec3 vS;flat in vec4 vL;flat in uint vI;uniform sampler2D uC,uShade;uniform usampler2D uI;uniform vec3 uBack;uniform float uBev,uCut,uDim,uSolid,uTrim;out vec4 o;
bool own(vec2 u){return textureLod(uI,u,0.).r==vI;}
float share(vec2 u){ivec2 z=textureSize(uI,0);vec2 q=u*vec2(z)-.5,k=fract(q);ivec2 a=clamp(ivec2(floor(q)),ivec2(0),z-1),b=min(a+1,z-1);
 vec4 w=vec4(equal(uvec4(texelFetch(uI,a,0).r,texelFetch(uI,ivec2(b.x,a.y),0).r,texelFetch(uI,ivec2(a.x,b.y),0).r,texelFetch(uI,b,0).r),uvec4(vI)));
 return mix(mix(w.x,w.y,k.x),mix(w.z,w.w,k.x),k.y);}
void main(){
 vec2 u=vU.xy/vU.z,dx=dFdx(u),dy=dFdy(u),px=(dx+dy)*.25,py=(dx-dy)*.25,e=1./vec2(textureSize(uI,0));float n;
 ${kit.dpr > 1.5 ? 'const bool near=false;' : 'bool near=uCut>0.&&length(dx/e)<.8&&length(dy/e)<.8;'}
 if(near)n=dot(step(.5,vec4(share(u+px),share(u-px),share(u+py),share(u-py))),vec4(.25));
 else n=.25*(float(own(u+px))+float(own(u-px))+float(own(u+py))+float(own(u-py)));
 if(n==0.){if(uCut>0.||!(own(u+vec2(e.x,0.)*.6)||own(u-vec2(e.x,0.)*.6)||own(u+vec2(0.,e.y)*.6)||own(u-vec2(0.,e.y)*.6)))discard;}
 if(uSolid>0.){vec2 t=uTrim/vec2(textureSize(uC,0));if(!(own(u+vec2(t.x,0.))&&own(u-vec2(t.x,0.))&&own(u+vec2(0.,t.y))&&own(u-vec2(0.,t.y))))discard;} // 色谱里去掉每片最外一圈：那里混着邻居的颜色，会留下一道道细线。片子小就去得少
 vec4 c=textureGrad(uC,u,dx*.6,dy*.6);if(c.a<mix(.02,.5,uSolid))discard;c.a=max(c.a,uSolid); // 色谱里没有纸，半透明的边不留
 float f=vL.w;vec3 k=c.rgb;
 if(f>.003){
  vec2 m=texture(uShade,vS.xy).rg;float z=vS.z-.012,v=max(m.y-m.x*m.x,.00012),p=z>m.x?0.:clamp(v/(v+(m.x-z)*(m.x-z))*1.25-.25,0.,1.);
  if(z>=m.x)p=1.;
  float edge=float(!own(u-e*uBev))-.8*float(!own(u+e*uBev));
  // 颜色和页面差不多的片（白纸上的白）：多压一点，边和影子才看得见
  float like=uLit*(1.-smoothstep(.05,.25,distance(c.rgb,uBack))),sun=mix(.74,.94,uLit)-.1*like+mix(.50,.16,uLit)*vL.x,far=(1.-mix(.26,.10,uLit)*vL.z)*uDim;
  k=shade(k,mix(1.,sun*mix(mix(.74,.88,uLit),1.,p)*far,f)*(1.+edge*mix(.26,.12,uLit)*f));
  k+=(k*.9+.1)*vL.y*.62*mix(.5,1.,p)*(1.-.7*dot(c.rgb,vec3(.3,.6,.1)));
 }
 o=vec4(mix(uBack,k,c.a),mix(1.,n,uCut));
}`;
  // 从光的方向看过去，记下每处离光多近，柔化以后当软影子用。碎片不动，只要画一次
  const CAST = `${PLACE}
uniform mat3 uRay;out vec3 vU;out float vZ;flat out uint vI;void main(){place();vec3 v=W*uRay/vec3(1.25,1.25,1.4);gl_Position=vec4(v.xy,-v.z,1.);vZ=v.z*.5+.5;vU=vH;vI=uint(gl_InstanceID);}`;
  const CASTF = `in vec3 vU;in float vZ;flat in uint vI;uniform usampler2D uI;out vec4 o;void main(){if(textureLod(uI,vU.xy/vU.z,0.).r!=vI)discard;o=vec4(vZ,vZ*vZ,0.,1.);}`;
  const GLINT = `in vec3 vU;in vec3 vS;flat in vec4 vL;flat in uint vI;uniform sampler2D uC;uniform usampler2D uI;uniform float uDim;out vec4 o;
void main(){if(vL.y<.1)discard;vec2 u=vU.xy/vU.z;if(textureLod(uI,u,0.).r!=vI)discard;vec3 c=texture(uC,u).rgb;o=vec4((c+.08)*vL.y*(1.-.6*vL.z)*uDim*(1.-.6*c.g),1.);}`;
  // 咔嗒对上时扫过去的一道光
  const SWEEP = `uniform float uSweep;uniform vec2 uSize;vec3 sweep(vec3 c,float on){if(uSweep<=0.)return c;vec2 p=gl_FragCoord.xy/uSize;float s=(p.x+(p.y-.5)*.35-mix(-.4,1.4,uSweep))/.13;return c+(1.-c)*(.12+.88*c)*.62*on*exp(-s*s);}`;
  const PLANEF = `in vec2 v;uniform sampler2D uPic;uniform float uThere,uFlip;${SWEEP}out vec4 o;void main(){o=textureLod(uPic,vec2(v.x,mix(v.y,1.-v.y,uFlip)),0.);if(o.a<.004)discard;o.rgb=sweep(o.rgb,1.);o=vec4(o.rgb,1.)*o.a*uThere;}`;
  // 细尘：悬在空间里不动，镜头从中间穿过去。离镜头近的虚一点，是柔的一点光，不是圆片
  const MOTE = `layout(location=0) in vec4 aP;layout(location=1) in vec4 aC;uniform mat3 uEye;uniform vec4 uLens;uniform vec2 uView;uniform float uTime,uAir,uPx;out vec2 vP;out vec4 vC;
void main(){vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;vec3 w=aP.xyz+.02*sin(uTime*.4+aP.yzx*17.),v=w*uEye;float z=max(.12,1.-v.z/uLens.x),near=smoothstep(.3,1.3,v.z),r=.0016+.0016*aP.w*aP.w+.0042*near*aP.w;
 float tw=.45+.55*sin(uTime*(.7+aP.w*1.6)+aP.x*90.);r=max(r,uPx*1.4);
 vP=c;vC=vec4(aC.rgb,uAir*mix(.62*tw,.16*tw,near)*smoothstep(1.6,1.1,v.z));
 gl_Position=vec4((v.xy+c*r)*uLens.yz+uView*z,-v.z*.3*z,z);if(vC.a<=.004||v.z>1.6)gl_Position=vec4(2.,2.,2.,1.);}`;
  const MOTEF = `in vec2 vP;in vec4 vC;out vec4 o;void main(){float r=dot(vP,vP);if(r>1.)discard;o=vec4(vC.rgb*vC.a*(exp(-4.*r)-.018),0.);}`;
  // 页面底色，转起来只会更深。手机上画很扁时，上下空的地方用画自己的颜色晕开一点，转起来也一起暗下去
  const BACK = `in vec2 v;out vec4 o;uniform vec3 uBack,uAmb;uniform vec2 uAsp;uniform vec2 uCov[3];uniform float uAir,uVig;uniform sampler2D uS0,uS1,uS2;
void main(){vec2 d=(v-vec2(.5,.47))*uAsp;float r=dot(d,d);vec3 c=uBack*(1.-uVig*uAir*(.18+.5*min(r,.9)));float shy=1.1-.8*abs(v.y-.47);
 vec3 a=texture(uS0,(v-.5)*uCov[0]+.5).rgb*uAmb.x+texture(uS1,(v-.5)*uCov[1]+.5).rgb*uAmb.y+texture(uS2,(v-.5)*uCov[2]+.5).rgb*uAmb.z;
 c=mix(c,a/max(.001,uAmb.x+uAmb.y+uAmb.z)*.52*shy*(1.-.8*uAir),clamp(uAmb.x+uAmb.y+uAmb.z,0.,1.));
 float n=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5;o=vec4(c+n*uAir*1.4/255.,0.);}`;
  const LAST = `in vec2 v;out vec4 o;uniform sampler2D uPic,uBloom,uFog,uGrad;uniform vec3 uBack;uniform float uGlow,uFill,uNear,uWide;uniform vec2 uOdd;uniform vec4 uRect;${SWEEP}
// 碎片之间的空隙，用旁边碎片糊开的颜色薄薄垫一层。
// 色谱那面是装裱好的一幅：uRect 是画框（左下角和宽高，屏幕像素），走近时四边收到框上，缝里透出衬底的渐变，颜色跑偏的碎片归到渐变里
void main(){vec2 u=vec2(v.x,1.-v.y);vec4 a=texture(uPic,u),f=texture(uFog,u);
 vec3 under=max(vec3(0.),(f.rgb-uBack*(1.-f.a))/max(f.a,.05)),c;float fill=(1.-a.a)*smoothstep(.3,.85,f.a)*uFill,on=a.a+fill;c=mix(a.rgb,under,fill);
 if(uRect.z>0.){vec2 q=(gl_FragCoord.xy-uRect.xy)/uRect.zw,m=max(-q,q-1.)*uRect.zw;if(max(m.x,m.y)>uWide)discard;
  vec3 g=texture(uGrad,vec2((q.x-.5)*${RIM}+.5,(.5-q.y)*${RIM}+.5)).rgb,p=(a.rgb-uBack*(1.-a.a))/max(a.a,.05);
  c=mix(c,mix(g,mix(p,g,smoothstep(uOdd.x,uOdd.y,distance(p,g))*.9),a.a),uNear);on=max(on,uNear);
  // 色谱的边和页面一个颜色时（白纸上的白、黑底上的黑）看不出画框，勾一根很淡的细线；分得清的地方不勾
  c=mix(c,vec3(step(dot(uBack,vec3(.3,.6,.1)),.5)),.22*uNear*step(-${kit.dpr.toFixed(1)},max(m.x,m.y))*(1.-smoothstep(.04,.16,distance(c,uBack))));}
 o=vec4(sweep(c,on)+texture(uBloom,u).rgb*uGlow,1.);}`;


  /* ── 数据 ── */
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const data = (i) => document.getElementById(i ? `codimg-art-${i}` : 'codimg-art').textContent.trim();
  const lum = (c) => c[0] * 0.3 + c[1] * 0.6 + c[2] * 0.1;
  const fine = kit.low ? 1.5e6 : 2e6;

  /** 每片悬在多深，-1..1。先把颜色糊开，同一块东西就在同一层；再混进低频起伏，分成几层浮岛，层里只留一点点斜坡 */
  const depths = (s, r) => {
    const { w, h } = s.pic;
    const G = 22 / Math.max(w, h);
    const [gw, gh] = [Math.ceil(w * G) + 1, Math.ceil(h * G) + 1];
    const map = [0, 1].map(() => new Float32Array(gw * gh * 4));
    for (let n = 0; n < s.n; n++) {
      const o = (Math.floor(s.box[n * 4 + 1] * G) * gw + Math.floor(s.box[n * 4] * G)) * 4;
      for (let c = 0; c < 3; c++) map[0][o + c] += s.color[n * 3 + c] * s.area[n];
      map[0][o + 3] += s.area[n];
    }
    for (let pass = 0; pass < 3; pass++)
      for (const [dx, dy] of [[1, 0], [0, 1]]) {
        map[1].fill(0);
        for (let y = 0; y < gh; y++)
          for (let x = 0; x < gw; x++)
            for (let k = -1; k <= 1; k++) {
              const [X, Y] = [x + dx * k, y + dy * k];
              if (X >= 0 && Y >= 0 && X < gw && Y < gh) for (let c = 0; c < 4; c++) map[1][(y * gw + x) * 4 + c] += map[0][(Y * gw + X) * 4 + c] * (k ? 1 : 1.6);
            }
        map.reverse();
      }
    const soft = (x, y) => {
      const [a, b] = [clamp(x * G - 0.5, 0, gw - 1.001), clamp(y * G - 0.5, 0, gh - 1.001)];
      const [i, j, u, v] = [Math.floor(a), Math.floor(b), a % 1, b % 1];
      const t = [0, 0, 0, 0];
      for (const [p, q, k] of [[i, j, (1 - u) * (1 - v)], [i + 1, j, u * (1 - v)], [i, j + 1, (1 - u) * v], [i + 1, j + 1, u * v]]) for (let c = 0; c < 4; c++) t[c] += map[0][(q * gw + p) * 4 + c] * k;
      return t.map((c) => c / (t[3] || 1));
    };
    const grid = Float32Array.from({ length: 1024 }, r);
    const noise = (x, y) => {
      const [i, j] = [Math.floor(x), Math.floor(y)];
      const [u, v] = [sm(0, 1, x - i), sm(0, 1, y - j)];
      const g = (a, b) => grid[(a * 37 + b * 101 + 4096) & 1023];
      return mix(mix(g(i, j), g(i + 1, j), u), mix(g(i, j + 1), g(i + 1, j + 1), u), v);
    };
    const m = Math.max(w, h);
    /** 排名：0..1 均匀铺开 */
    const rank = (v) => {
      const out = new Float32Array(s.n);
      Uint32Array.from(v.keys()).sort((a, b) => v[a] - v[b]).forEach((n, i) => (out[n] = (i + 0.5) / s.n));
      return out;
    };
    const at = (n) => [s.box[n * 4], s.box[n * 4 + 1]];
    const tone = rank(Float32Array.from({ length: s.n }, (_, n) => ((c) => lum(c) + 0.3 * (c[0] - c[2]))(soft(...at(n)))));
    const wave = rank(Float32Array.from({ length: s.n }, (_, n) => (([x, y]) => noise((x / m) * 3.1 + 7, (y / m) * 3.1 + 3) + 0.4 * noise((x / m) * 7.3, (y / m) * 7.3 + 9))(at(n))));
    const all = rank(tone.map((v, n) => v * 0.55 + wave[n] * 0.45));
    const LAYERS = 6;
    return all.map((v, n) => {
      const k = Math.min(LAYERS - 1, Math.floor(v * LAYERS));
      const x = (2 * (k + 0.5 + (v * LAYERS - k - 0.5) * 0.24)) / LAYERS - 1;
      const [px, py] = at(n);
      const far = Math.min(1, ((px / w) * 2 - 1) ** 2 * 0.62 + ((py / h) * 2 - 1) ** 2 * 0.62); // 外形收成椭球
      const stray = r() < 0.012 + 0.08 * far ** 3 ? (r() - 0.5) * 0.5 : 0;
      return Math.sign(x) * Math.abs(x) ** 1.15 * Math.sqrt(1 - far * 0.86) + (r() - 0.5) * 0.02 + stray;
    });
  };
  /** 只有一张画：深度就是侧面那幅色谱里的横向位置。每一横条里各自排队，相邻两条之间渐变，拼起来才是柔滑的 */
  const queue = (s, r) => {
    const hue = spec.side === 'hue';
    const key = Float32Array.from({ length: s.n }, (_, n) => {
      const [R, G, B] = s.color.subarray(n * 3, n * 3 + 3);
      if (!hue) return lum([R, G, B]) + 0.22 * (R - B);
      const [top, low] = [Math.max(R, G, B), Math.min(R, G, B)];
      const a = Math.atan2(1.732 * (G - B), 2 * R - G - B) / Math.PI / 2; // 红 0，绿 1/3，蓝 -1/3
      return top - low < 0.05 ? -1 + lum([R, G, B]) * 0.2 : (a + 1.08) % 1;
    });
    const ROWS = 22;
    const [y0, y1] = [s.frame[1], s.frame[3]];
    const rows = Array.from({ length: ROWS }, () => []);
    const row = (n) => clamp(((s.box[n * 4 + 1] - y0) / (y1 - y0)) * ROWS - 0.5, 0, ROWS - 1.001);
    for (let n = 0; n < s.n; n++) rows[Math.round(row(n))].push(n);
    const lines = rows.map((_, i) => {
      const list = [...(rows[i - 1] || []), ...rows[i], ...(rows[i + 1] || [])].sort((a, b) => key[a] - key[b]);
      let sum = 0;
      const at = list.map((n) => (sum += s.area[n]) - s.area[n] / 2);
      return { k: list.map((n) => key[n]), at: at.map((v) => v / (sum || 1)) };
    });
    const find = ({ k, at }, v) => {
      let [a, b] = [0, k.length];
      while (a < b) k[(a + b) >> 1] < v ? (a = ((a + b) >> 1) + 1) : (b = (a + b) >> 1);
      let e = a; // 颜色一样的一大片：摊开，不挤在一处
      while (e < k.length - 1 && k[e + 1] <= v) e++;
      return k.length ? mix(at[Math.min(a, k.length - 1)], at[Math.min(e, k.length - 1)], r()) : 0.5;
    };
    return Float32Array.from({ length: s.n }, (_, n) => {
      const y = row(n);
      const i = Math.floor(y);
      return 2 * mix(find(lines[i], key[n]), find(lines[i + 1], key[n]), y - i) - 1;
    });
  };
  /** 色谱的衬底：排好队以后每处的平均颜色，糊得很平滑。浅的在左 */
  const ground = (s, deep) => {
    const [w, h] = [96, 32];
    let map = new Float32Array(w * h * 5);
    const [y0, y1] = [s.frame[1], s.frame[3]];
    for (let n = 0; n < s.n; n++) {
      const x = clamp(Math.floor(((1 - deep[n]) / 2) * w), 0, w - 1);
      const y = clamp(Math.floor(((s.box[n * 4 + 1] - y0) / (y1 - y0)) * h), 0, h - 1);
      const v = [...s.color.subarray(n * 3, n * 3 + 3), 1];
      v.push(Math.max(...v.slice(0, 3)) - Math.min(...v.slice(0, 3))); // 各种颜色一平均就发灰：记下原来有多鲜，回头补上
      for (let c = 0; c < 5; c++) map[(y * w + x) * 5 + c] += v[c] * s.area[n];
    }
    const blur = (from, dx, dy, times) => {
      for (let t = 0; t < times; t++) {
        const next = new Float32Array(from.length);
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++)
            for (let k = -2; k <= 2; k++) {
              const o = (clamp(y + dy * k, 0, h - 1) * w + clamp(x + dx * k, 0, w - 1)) * 5;
              for (let c = 0; c < 5; c++) next[(y * w + x) * 5 + c] += (from[o + c] * [6, 4, 1][Math.abs(k)]) / 16;
            }
        from = next;
      }
      return from;
    };
    map = blur(blur(map, 1, 0, 4), 0, 1, 2);
    // 大片同色的画，有的格子一片也轮不到：从远处慢慢匀一点颜色过来，不然是一块黑
    const wide = blur(blur(map, 1, 0, 60), 0, 1, 12);
    map = map.map((v, i) => v + wide[i] * 1e-3);
    const out = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const [r, g, b, n, rich] = map.subarray(i * 5, i * 5 + 5).map((v, _, a) => v / (a[3] || 1));
      const m = lum([r, g, b]);
      const more = clamp((rich / Math.max(0.02, Math.max(r, g, b) - Math.min(r, g, b))) * 0.8, 1, 2.2);
      out.set([r, g, b, n].map((v, c) => (c < 3 ? clamp(m + (v - m) * more) * 255 : 255)), i * 4);
    }
    // 哪些算跑偏：每片和衬底差多少，按面积排个队，最离谱的那一成才归进渐变。颜色杂的画，门槛自然就高
    const off = Float32Array.from({ length: s.n }, (_, n) => {
      const o = (clamp(Math.floor(((s.box[n * 4 + 1] - y0) / (y1 - y0)) * h), 0, h - 1) * w + clamp(Math.floor(((1 - deep[n]) / 2) * w), 0, w - 1)) * 4;
      return Math.hypot(...[0, 1, 2].map((c) => s.color[n * 3 + c] - out[o + c] / 255));
    });
    const line = Uint32Array.from(off.keys()).sort((a, b) => off[a] - off[b]);
    const all = s.area.reduce((t, v) => t + v, 0);
    const at = (q) => {
      let [i, t] = [0, 0];
      while (i < s.n - 1 && (t += s.area[line[i]]) < all * q) i++;
      return off[line[i]];
    };
    return { tex: kit.tex(w, h, { data: out }), odd: [Math.max(0.15, at(0.85)), Math.max(0.42, at(0.98))] }; // 差不到这么多，眼睛不觉得突兀，都留着
  };

  const load = async (i) => {
    const pic = kit.pics[i];
    const [sheet, s] = await Promise.all([
      i ? kit.sheet(i, kit.fit(pic).k, { filter: 'mip' }) : kit.first({ filter: 'mip' }),
      codimgShards.crack(data(i), Math.min(3, Math.sqrt(fine / (pic.w * pic.h))), want[i], spec.seed, 0, { paper: rgb(pic.bg).map((c) => c * 255) }),
    ]);
    const ids = kit.tex(s.W, s.H, { format: 'r32ui', filter: 'nearest', data: s.id });
    delete s.id;
    kit.shut(i);
    s.pic = pic;
    const r = kit.rng(spec.seed * 31 + i * 7);
    const deep = (solo ? queue : depths)(s, r);
    const a = new Float32Array(s.n * 4);
    for (let n = 0; n < s.n; n++) a.set([deep[n], r(), r(), r()], n * 4);
    const vao = kit.vao([[0, kit.buffer(s.box), 4, { div: 1 }], [1, kit.buffer(a), 4, { div: 1 }]]); // prettier-ignore
    const k = 200 / Math.max(sheet.w, sheet.h);
    const soft = kit.soften(sheet, sheet.w * k, sheet.h * k, 4, `haze-${i}`);
    return { ...s, i, born: i ? 0 : 1, grad: solo && ground(s, deep), sheet, ids, vao, soft, bg: rgb(pic.bg), plain: s.plain || !!pic.open };
  };
  // 第一张备好就能看、能拖；别的接着备，备好了再放进来。着色器趁后台敲碎的时候编译
  const lead = load(0);
  const draw = kit.prog(VERT, FRAG);
  const caster = kit.prog(CAST, CASTF);
  const glint = kit.prog(VERT, GLINT);
  const plane = kit.prog(null, PLANEF);
  const mote = kit.prog(MOTE, MOTEF);
  const back = kit.prog(null, BACK);
  const last = kit.prog(null, LAST);
  const art = [await lead];
  const ready = () => art.length === count;

  const motes = { n: kit.low ? 260 : 700 };
  const dust = () => {
    const { n } = motes;
    const r = kit.rng(5);
    const [p, c] = [new Float32Array(n * 4), new Float32Array(n * 4)];
    for (let i = 0; i < n; i++) {
      const d = unit([r() * 2 - 1, r() * 2 - 1, r() * 2 - 1]);
      const q = 0.25 + 1.35 * Math.cbrt(r());
      p.set([...d.map((v) => v * q), r()], i * 4);
      const s = art[i % art.length];
      const u = Math.floor(r() * s.n) * 3;
      const v = s.color.subarray(u, u + 3);
      const m = Math.max(0.25, ...v);
      c.set([...v].map((x) => (x / m) * 0.75 + 0.25), i * 4);
    }
    motes.vao = kit.vao([[0, kit.buffer(p), 4, { div: 1 }], [1, kit.buffer(c), 4, { div: 1 }]]); // prettier-ignore
  };
  dust();

  /* ── 摆放：窗口一变就重算 ── */
  let scene = null;
  let half = null;
  let shade = null;
  let soft = null; // 柔化好的影子
  let put = []; // 每张画的摆放参数
  let small = 0.8; // 转到半路整团缩到几成
  let RAY;
  let amps;
  const lay = () => {
    // 只看画有多大，不等碎片备好：后来的几张放进来时，前面的不会挪
    const f = kit.pics.map((p) => kit.fit(p));
    const wide = kit.W / kit.H;
    const own = art[0].plain ? art[0].frame[2] - art[0].frame[0] : kit.pics[0].w;
    const halfs = kit.pics.map((p, i) => ((solo ? own : p.w) / 2) * (f[i].k / kit.H));
    const tall = Math.max(...f.map((v) => v.h / kit.H / 2));
    // 甲的云团有多厚，照乙有多宽来，反过来也一样：两团才套得成一个球
    amps = halfs.map((_, i) => clamp(spec.depth * (solo ? Math.min(halfs[0] * 0.98, 0.46) : mix(Math.max(...halfs.filter((_, j) => j !== i)), 0.46, 0.5)), 0.08, Math.min(0.62, 0.46 * wide)) * (solo ? 1 : 1.05));
    const across = Math.max(...halfs.map((h, i) => (h + amps[i]) * Math.SQRT1_2 * 1.12));
    small = Math.min(0.88, (0.5 * wide - 0.02) / across, 0.45 / (tall * 0.94 + Math.max(...amps) * 0.34)) * (solo ? 0.93 : 1);
    place(roles);
    cast();
  };
  /** 几面各站哪边。只在完全对准、看不出来的时候换 */
  const place = (r) => {
    orient(r);
    const f = kit.pics.map((p) => kit.fit(p));
    const c = [f[0].x + f[0].w / 2, f[0].y + f[0].h / 2];
    put = art.map((s, i) => {
      const into = (v) => fr[i].map((a) => dot(a, v) * D);
      const other = pole.filter((_, j) => j !== i);
      return {
        uA: [s.pic.w, s.pic.h, f[i].k / kit.H, 0],
        uOff: [(f[i].x + f[i].w / 2 - c[0]) / kit.H, (c[1] - f[i].y - f[i].h / 2) / kit.H],
        uF: fr[i].flat(),
        uV1: into(other[0]),
        uV2: into(other[1] || other[0]),
        uKind: solo ? 2 : count > 2 ? 0 : 1,
        uSide: solo ? Math.sign(into(other[0])[0]) : 1, // 色谱在哪边看都是浅的在左
        uAmp: amps[i],
        uPad: 0.5 / s.K,
        uBorn: 1,
        uI: s.ids,
      };
    });
  };
  // 影子只跟碎片的摆放有关，和镜头无关：摆放一换才重画
  const cast = () => {
    const sun = unit([0.34 * roles.sx, 0.8, 0.5]);
    const x = unit([sun[2], 0, -sun[0]]);
    RAY = [x, [sun[1] * x[2] - sun[2] * x[1], sun[2] * x[0] - sun[0] * x[2], sun[0] * x[1] - sun[1] * x[0]], sun].flat();
    shade ||= kit.target(1024, 1024, { format: 'rgba16f', depth: true });
    shade.bind();
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 1);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    art.forEach((s, i) => {
      caster.set({ ...put[i], uRay: RAY });
      gl.bindVertexArray(s.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, s.n);
    });
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    soft = kit.soften(shade, 1024, 1024, 2, 'shade', 'rgba16f');
  };
  /** 一开始：正面看第一张，右边是第二张，头顶是第三张 */
  const START = { A: 0, H: 1, sx: 1, V: count > 2 ? 2 : -1, sy: 1, rho: 45 * DEG };
  orient(START);

  /* ── 状态 ── */
  // 正对的那一面永远摆在 +z；另外几面在它的左右、上下，站哪边等人要转了再定（见 arrange）
  const home = [0, 0, 1];
  let cam = home; // 镜头现在在哪个方向
  let vel = [0, 0, 0];
  let aim = home; // 手拖到的方向
  let push = [0, 0, 0]; // 松手后的惯性
  let face = 0; // 锁在哪一面；-1 是在半路
  let seated = true; // 锁住以后，已经完全对准、重新摆好了
  let seat = 0; // 上一次锁住的是哪一面
  let from = { face: 1, axis: 0, sign: 1 }; // 刚从哪一面转来，它在哪个方向：0 横，1 竖
  let trip = null; // 正在自己转：{ from, to, out, t, dur, high }
  let wish = -1; // 想转去哪一面，等完全对准、画也备好了就出发
  let snap = -1; // 正被吸向哪一面
  let gate = -1; // 手拖过了头，正从哪一面上经过
  let sweep = 0; // 扫光走到哪了，0 是没有
  let hov = [0, 0];
  let hovV = [0, 0];
  let keen = 0; // 悬停的偏转有多大：手一停就慢慢摆正
  let stillFor = 9;
  let grab = false;
  let poked = false;
  let turns = 0; // 自己转过几次
  let ghost = 0; // 色谱那面换边时，上一帧还剩几成
  let [mx, my] = [0, 0];
  const near = (d) => pole.slice(0, faces).reduce((b, p, i) => ((a) => (a < b[1] ? [i, a] : b))(angle(d, p)), [0, 9]);
  const nextOf = (i) => (i + 1) % faces;
  const goal = () => (wish >= 0 ? wish : trip ? trip.to : snap >= 0 ? snap : face >= 0 ? face : near(cam)[0]);
  const viewDir = () => {
    if (!hov[0] && !hov[1]) return cam;
    const [r, u] = eye(cam);
    return unit(add(add(cam, r, hov[0]), u, hov[1]));
  };
  /** 完全对准了：屏幕上是整张画，别的碎片都侧成了线，这时换谁站哪边都看不出来 */
  const exact = () => face >= 0 && angle(viewDir(), pole[face]) < 0.03 * DEG;
  const same = (a, b) => a.H === b.H && a.sx === b.sx && a.V === b.V && a.sy === b.sy && a.rho === b.rho;

  const label = () => {
    const j = nextOf(goal());
    const go = () => ((poked = true), turn(nextOf(goal())));
    if (solo) kit.main(kit.t(j ? 'side' : 'back'), go);
    else kit.main(kit.pics[j].name ? kit.t('to', kit.pics[j].name) : kit.t('next'), go);
  };
  let old = null; // 换边前的那一帧
  /** 对准时重新安排别的几面站哪边 */
  const arrange = (r) => {
    cam = home;
    vel = [0, 0, 0];
    hov = [0, 0];
    hovV = [0, 0];
    if (same(r, roles)) return;
    if (solo && r.A === 1) {
      // 色谱是碎片自己拼的，换边会换一种拼法：留住这一帧，叠着过渡
      paint();
      if (old?.w !== kit.W || old.h !== kit.H) {
        if (old) gl.deleteTexture(old.tex);
        old = kit.tex(kit.W, kit.H);
      }
      gl.bindTexture(gl.TEXTURE_2D, old.tex);
      gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, kit.W, kit.H);
      ghost = 1;
    }
    place(r);
    cast();
  };
  /** 刚对准一面：把它转回正中，刚才那面留在来的方向，往回拖还能回去 */
  const center = () => {
    seated = true;
    const old = roles;
    const R = fr[face];
    const to = (v) => R.map((a) => dot(a, v));
    [aim, push] = [to(aim), to(push)];
    cam = home;
    vel = [0, 0, 0];
    hov = [0, 0];
    hovV = [0, 0];
    if (face === old.A) return;
    const P = old.A;
    if (face === old.H) {
      from = { face: P, axis: 0, sign: -old.sx };
      place({ A: face, H: P, sx: -old.sx, V: count > 2 ? 3 - face - P : -1, sy: 1, rho: 0 });
    } else {
      from = { face: P, axis: 1, sign: -old.sy };
      place({ A: face, H: 3 - face - P, sx: 1, V: P, sy: -old.sy, rho: 0 });
    }
    cast();
  };
  /** 手往 (x, y) 拖：来的那一面还在来的方向，别的方向都是下一面。所以一直往同一边拖，会一面接一面 */
  const decide = (x, y) => {
    const now = [roles.sx, roles.sy];
    const sign = (v, k, dead) => (Math.abs(v) < dead ? now[k] : v > 0 ? 1 : -1);
    if (count < 3) return { ...roles, sx: Math.abs(x) > Math.abs(y) * 0.4 ? sign(x, 0, 0.008) : roles.sx };
    const k = Math.abs(x) >= Math.abs(y) ? 0 : 1; // 主要往横还是往竖
    const s = [sign(x, 0, k ? 0.03 : 0.008), sign(y, 1, k ? 0.008 : 0.03)];
    const there = from.axis === k && from.sign === s[k] ? from.face : 3 - roles.A - from.face;
    const other = 3 - roles.A - there;
    return { A: roles.A, H: k ? other : there, sx: s[0], V: k ? there : other, sy: s[1], rho: 0 };
  };
  /** 自己转时的走法：一、二两面在左右，第三面在头顶 */
  const route = (j) => {
    const A = roles.A;
    if (count < 3) return { ...roles, sx: j ? 1 : -1 };
    if (A + j === 1) return { A, H: j, sx: j ? 1 : -1, V: 2, sy: 1, rho: (j ? 45 : -45) * DEG };
    const k = 3 - A - j;
    return { A, H: k, sx: k ? 1 : -1, V: j, sy: j === 2 ? 1 : -1, rho: (k ? 45 : -45) * DEG };
  };
  // 一趟怎么走：慢慢离开，半路最立体的地方停缓一下，快到时再放慢，留给人看别的画细成一根根线
  const PACE = (() => {
    const v = (x) => sm(-0.02, 0.24, x) * (1 - 0.6 * Math.exp(-(((x - 0.47) / 0.13) ** 2))) * (1 - 0.8 * sm(0.68, 0.95, x));
    const t = [0];
    for (let i = 0; i < 200; i++) t.push(t[i] + v((i + 0.5) / 200));
    return t.map((x) => x / t[200]);
  })();
  const pace = (x) => {
    const u = clamp(x) * 200;
    const i = Math.min(199, Math.floor(u));
    return mix(PACE[i], PACE[i + 1], u - i);
  };
  const along = (t) => {
    const p = pace(t.t);
    return unit(add(slerp(t.from, pole[t.to], p), t.out, Math.sin(Math.PI * p) * t.high));
  };
  /** 转到第 j 面 */
  function turn(j) {
    if (goal() === j && (trip || wish >= 0 || snap >= 0)) return;
    kit.idle = 0;
    kit.hint();
    if (face >= 0) wish = j;
    else start(j);
    label();
  }
  function start(j) {
    wish = -1;
    const far = angle(cam, pole[j]);
    if (far < 0.01) return;
    // 走弧线：往剩下那一面的方向抬起来，整团看得最立体。只有两面时往上抬
    const third = count > 2 ? [0, 1, 2].find((i) => i !== j && i !== (face >= 0 ? face : near(cam)[0] === j ? roles.A : near(cam)[0])) : -1;
    const out = third >= 0 && third !== j ? pole[third] : [0, 1, 0];
    const share = clamp(far / (Math.PI / 2), 0.45, 1);
    trip = { from: cam, to: j, out, t: 0, dur: (kit.calm ? 1.6 : spec.seconds) * share, high: kit.calm ? 0 : 0.36 * share * share };
    snap = gate = face = -1;
    push = [0, 0, 0];
    if (!kit.calm) kit.sound.play('whoosh', { gain: 0.42, dur: trip.dur * 0.6, from: 240, to: 1200 });
    label();
  }
  const CHORD = [[523.25, 659.25, 783.99], [587.33, 739.99, 880], [659.25, 830.61, 987.77]]; // prettier-ignore
  /** 对上了 */
  const lock = (i) => {
    if (seat !== i || trip || snap >= 0) {
      kit.sound.play('click', { gain: 0.34 });
      kit.sound.play('glass', { f: 3100, gain: 0.05, dur: 0.25 });
      CHORD[i].forEach((f, n) => kit.sound.play('bell', { f, gain: 0.12 - n * 0.016, dur: 2.4, pan: (n - 1) * 0.4, wait: 0.03 + n * 0.055 }));
      if (!solo || i === 0) kit.sound.whole(solo ? 0 : i);
      if (!kit.calm) sweep = 1e-4;
    }
    face = seat = i;
    seated = false;
    trip = null;
    snap = gate = -1;
    kit.idle = 0;
    stillFor = 9;
    label();
  };

  // 左右没有边，转过一面就是下一面。竖直方向出了界像橡皮筋，越拉越紧
  const limits = () => (count < 3 ? [-0.22, 0.6] : roles.sy > 0 ? [-0.25, 2] : [-2, 0.25]);
  const level = (d, y) => {
    const k = Math.sqrt(Math.max(0, 1 - y * y)) / Math.max(1e-6, Math.hypot(d[0], d[2])); // 只收横着的，不然一归一又抬高了
    return [d[0] * k, y, d[2] * k];
  };
  const band = (d0, m) => {
    const [lo, hi] = limits();
    const d = unit([roles.sx * Math.max(0, d0[0] * roles.sx), d0[1], Math.max(0, d0[2])]);
    if (d[1] < lo) return level(d, lo - m * (1 - Math.exp((d[1] - lo) / m)));
    if (d[1] > hi) return level(d, hi + m * (1 - Math.exp((hi - d[1]) / m)));
    return d;
  };
  /** 拖得再远也只记到界外一点，往回拖立刻有反应 */
  const hem = (d) => {
    const [lo, hi] = limits();
    const y = clamp(d[1], lo - 0.2, hi + 0.2);
    return y === d[1] ? unit(d) : level(d, y);
  };
  /** 这个方向已经转过了哪一面；没有就是 -1 */
  const cross = (d) => {
    const [x, z] = [d[0] * roles.sx, d[2]];
    // 竖着拖时难免左右晃一点：离左右两面越远，越要晃得明显才算
    const slack = 0.012 + 0.35 * sm(12 * DEG, 50 * DEG, Math.min(angle(d, pole[roles.A]), angle(d, pole[roles.H])));
    const [a, b] = [x < -slack, z < -slack];
    if (!a && !b) return -1;
    const list = [a && b ? -1 : a ? roles.A : roles.H, roles.V, ...(a && b ? [roles.A, roles.H] : [])].filter((i) => i >= 0);
    return list.reduce((x, i) => (angle(d, pole[i]) < angle(d, pole[x]) ? i : x), list[0]);
  };
  const PULL = 8 * DEG;
  const OPEN = 5.2 * DEG; // 锁着的时候，拖过这么多才拉得开

  const step = (dt) => {
    const at = kit.at;
    if (sweep) sweep = (sweep += dt / 1.1) >= 1 ? 0 : sweep;
    if (ghost) ghost = Math.max(0, ghost - dt / 0.3);
    for (const s of art) if (s && s.born < 1) s.born = exact() ? 1 : Math.min(1, s.born + dt / 0.6);
    let want = cam;
    let w = 12; // 跟得多紧
    if (grab && face >= 0) {
      [want, w] = [pole[face], 40];
      let go = seated;
      if (go && Math.hypot(aim[0], aim[1]) > 0.006) {
        const r = decide(aim[0], aim[1]);
        if (!same(r, roles)) (go = exact()) && arrange(r);
      }
      if (go) {
        const to = band(aim, 0.17);
        const a = angle(to, home);
        w = 22;
        if (!ready()) want = slerp(home, to, a < 1e-5 ? 0 : (0.35 * (1 - Math.exp(-a * 0.6))) / a); // 别的画还没备好：先只让转开一点
        else if (a < OPEN) want = slerp(home, to, 0.16); // 锁着：要用点力才拖得开
        else {
          kit.sound.play('tap', { f: 420, gain: 0.12 });
          face = -1;
          label();
        }
      }
    }
    if (grab && face < 0) {
      gate = cross(aim);
      if (gate >= 0) {
        // 转过头了：先从这一面上正正经过，再接着往前
        [want, w] = [pole[gate], 34];
        if (angle(cam, want) < 0.35 * DEG) lock(gate);
      } else {
        const to = band(aim, 0.17);
        const [i, a] = near(to);
        const g = a < PULL ? PULL * (a / PULL) ** 2 : a;
        want = a < 1e-5 ? to : slerp(pole[i], to, g / a);
        w = 22;
        if (g < 1.1 * DEG && angle(cam, pole[i]) < 1.6 * DEG) {
          if (i !== seat) snap = i; // 新的一面才响
          lock(i);
        }
      }
    } else if (!grab && trip) {
      trip.t += dt / trip.dur;
      want = along(trip);
      w = 13;
      if (angle(want, pole[trip.to]) < 1.3 * DEG || trip.t >= 1) {
        snap = trip.to;
        trip = null;
      }
    } else if (!grab && face < 0 && snap < 0) {
      aim = band(unit(add(aim, push, dt)), 0.1);
      const q = Math.exp(-dt * 2.6);
      push = push.map((v) => v * q);
      const land = unit(add(aim, push, 1 / 2.6));
      const past = cross(land);
      const [i, a] = near(band(land, 1e-3));
      const reach = PULL * (Math.hypot(...push) > 0.3 ? 2.6 : 1.8); // 甩出去的，落点差得远一点也接住
      if (past >= 0) snap = past;
      else if (a < reach || near(aim)[1] < PULL) snap = a < reach ? i : near(aim)[0];
      want = aim = slerp(aim, band(aim, 1e-3), 1 - Math.exp(-dt * 6));
      w = 14;
    }
    if (!grab && !trip && (snap >= 0 || face >= 0)) {
      want = pole[snap >= 0 ? snap : face];
      const a = angle(cam, want);
      w = 6.5 + 17 * (1 - Math.min(1, a / PULL)) ** 2; // 越近吸得越紧
      if (snap >= 0 && a < 0.35 * DEG) lock(snap);
      if (wish >= 0) w = 40;
    }
    // 临界阻尼的弹簧：换目标时不停顿、不过冲
    const e = Math.exp(-w * dt);
    const x = add(cam, want, -1);
    const y = add(vel, x, w).map((v) => v * dt);
    vel = vel.map((v, i) => (v - w * y[i]) * e);
    cam = unit(add(want, x.map((v, i) => (v + y[i]) * e))); // prettier-ignore
    // 悬停：跟着指针偏两三度，露出里面的深度
    stillFor += dt;
    const busy = grab || wish >= 0;
    const on = face >= 0 && !busy && !sweep && at.seen && !kit.calm && stillFor < 1.3;
    keen += ((on ? 1 : 0) - keen) * (1 - Math.exp(-dt * (on ? 5 : 3.2)));
    if (busy || (keen < 0.004 && !on)) keen = 0;
    const tilt = [clamp((at.px / kit.W) * 2 - 1, -1, 1) * 2.7 * DEG, clamp(1 - (at.py / kit.H) * 2, -1, 1) * 2.2 * DEG];
    for (const k of [0, 1]) {
      if (busy) [hov[k], hovV[k]] = [hov[k] * Math.exp(-dt * 30), 0];
      hovV[k] += ((tilt[k] * keen - hov[k]) * 70 - hovV[k] * 16) * dt;
      hov[k] += hovV[k] * dt;
      if (!keen && Math.abs(hov[k]) < 3e-5 && Math.abs(hovV[k]) < 1e-3) hov[k] = hovV[k] = 0;
    }
    if (exact()) {
      if (!seated) center();
      if (!busy && !hov[0] && !hov[1] && Math.hypot(...vel) < 2e-3) {
        cam = home;
        vel = [0, 0, 0];
      }
      if (wish >= 0 && !grab && ready()) {
        arrange(route(wish));
        start(wish);
      }
    }
    const speed = Math.min(2, Math.hypot(...vel));
    kit.sound.scene(face >= 0 ? 1 : 0.3, solo ? 0 : near(cam)[0]);
    kit.sound.bed('rustle', clamp(speed * 0.11, 0, 0.17));
    kit.sound.bed('wind', clamp(speed * 0.75, 0, 0.75));
    // 没人碰：自己转。只放一遍的，转到最后一面、那道光也扫完，就放完了；只有一张画时，去侧面再回来
    if (!trip && wish < 0 && snap < 0) {
      if (spec.once && (solo ? turns > 1 && !face : face === count - 1)) {
        if (!sweep) kit.tell('done');
      } else if (kit.due(spec.auto * (poked ? 1.4 : turns ? 1 : 0.55))) {
        poked = false;
        turns++;
        turn(face >= 0 ? nextOf(face) : near(cam)[0]);
      }
    }
  };

  const quiet = () => !trip && wish < 0 && snap < 0 && seated && cam === home && !hov[0] && !hov[1] && !sweep && !keen && !ghost;

  const size = async (settled) => {
    const cap = Math.min(1, Math.sqrt((kit.low ? 1.6e6 : 5.4e6) / (kit.W * kit.H))) * kit.q;
    const [w, h] = [kit.W * cap, kit.H * cap];
    scene = scene ? scene.size(w, h) : kit.target(w, h, { depth: true, samples: kit.low ? 2 : 4 });
    half = half ? half.size(w / 2, h / 2) : kit.target(w / 2, h / 2);
    lay();
    if (!settled) return;
    for (const s of art) {
      const k = kit.fit(s.pic).k;
      if (Math.abs(k * s.pic.w - s.sheet.w) < 1) continue;
      const old = s.sheet;
      s.sheet = await (s.i ? kit.sheet(s.i, k, { filter: 'mip' }) : kit.first({ filter: 'mip' }));
      old.drop();
      kit.shut(s.i);
    }
  };
  await size();
  const all = (async () => {
    await new Promise((r) => setTimeout(r, 80)); // 让第一帧先画出来
    for (const p of kit.pics.slice(1).map((_, i) => load(i + 1))) {
      art.push(await p);
      lay();
    }
    codimgShards.close();
    if (count < 2) return;
    dust();
    await size(true); // 备的时候窗口可能变过
  })();
  all.catch((e) => (console.error(e), kit.say(e.message || String(e))));

  let light = null;
  const paint = (raw = false) => {
    const d = viewDir();
    const [k, a] = near(d);
    const air = sm(0.3 * DEG, 13 * DEG, a);
    const out = sm(0, 46 * DEG, a);
    // 离哪张画近，页面底色就偏向哪张
    const share = art.map((_, i) => (solo ? 1 : Math.max(0, dot(d, pole[i])) ** 3));
    const sum = share.reduce((t, v) => t + v, 0);
    const w = share.map((v) => v / sum);
    const bg = [0, 1, 2].map((c) => art.reduce((t, s, i) => t + s.bg[c] * w[i], 0));
    const { sx } = roles;
    const lit = sm(0.35, 0.7, lum(bg));
    if (light !== lit > 0.5) kit.tone((light = lit > 0.5));
    const f0 = kit.fit(kit.pics[0]);
    const view = [((f0.x + f0.w / 2) / kit.W) * 2 - 1, 1 - ((f0.y + f0.h / 2) / kit.H) * 2];
    const side = solo ? sm(0, 1, clamp(angle(d, pole[0]) / (90 * DEG))) : 0;
    const dist = 1 / mix(1 / D, 1 / FAR, side);
    const zoom = mix(1, small, solo ? Math.sin(2 * Math.min(Math.PI / 4, a)) ** 1.3 : out);
    const base = {
      uEye: eye(d).flat(),
      uLens: [dist, 2 * zoom * (kit.H / kit.W), 2 * zoom, solo ? (side / D) * put[0].uSide : 0],
      uView: view,
      uAir: air,
      uLit: lit,
      uBack: bg,
      uShade: soft,
      uKey: unit([0.34 * sx, 0.8, 0.5]),
      uRay: RAY,
      uSweep: sweep,
      uTime: kit.time,
    };
    // 停在哪面就直接放那张整画；差一点点时两者叠着过渡，看不出切换
    const flat = raw || (solo && k) ? 0 : 1 - sm(0.03 * DEG, 0.24 * DEG, a);
    const cover = (s) => {
      const r = (kit.W / kit.H / s.pic.w) * s.pic.h;
      return r > 1 ? [1, 1 / r] : [r, 1];
    };
    const tight = (s) => (s.plain ? 0 : sm(1, 0.7, kit.W / kit.H) * sm(0.6, 0.45, kit.fit(s.pic).h / kit.H));
    const amb = [0, 1, 2].map((i) => (art[i] ? w[i] * tight(art[i]) : 0));
    const sky = { uBack: bg, uAmb: amb, uAsp: [Math.max(1, kit.W / kit.H), Math.max(1, kit.H / kit.W)], uCov: [0, 1, 2].flatMap((i) => (art[i] ? cover(art[i]) : [1, 1])), uAir: air, uVig: 1 - lit, uS0: art[0].soft, uS1: (art[1] || art[0]).soft, uS2: (art[2] || art[0]).soft };
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    if (flat < 1) {
      scene.bind();
      back.full(sky);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.clearDepth(1);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      if (!kit.low) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      const each = (p, more) =>
        art.forEach((s, i) => {
          // 主光只有一盏，但每张画的碎片朝向不同，各有各迎光的一刻
          const b = fr[i][2];
          const by = unit(add(add([0.62 * sx, 0.3, 0.62], b, 0), b, -2 * dot([0.62 * sx, 0.3, 0.62], b)).map((v) => -v));
          p.set({ ...put[i], ...base, uSun: by, uC: s.sheet, uBev: clamp(s.unit * 0.09, 1.2, 6), uDim: solo ? 1 : mix(0.72, 1, sm(0.12, 0.6, dot(d, b))), uBorn: s.born, uCut: Math.max(sm(0.05 * DEG, 1.2 * DEG, a), solo && k ? 0.01 : 0), uSolid: solo && k ? 1 : 0, uTrim: Math.min(1.6, (s.unit / s.W) * s.sheet.w * 0.06), ...more });
          gl.bindVertexArray(s.vao);
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, s.n);
        });
      each(draw);
      gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      const dusk = 1 - lit;
      if (!kit.calm && dusk * air > 0) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        mote.set({ ...base, uAir: air * dusk, uPx: 1 / scene.h });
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
      if (air > 0) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
        each(glint);
        gl.bindVertexArray(null);
        gl.disable(gl.BLEND);
      }
      const glow = kit.soften(half, half.w, half.h, 4, 'glow');
      const fog = kit.soften(scene, scene.w, scene.h, 4, 'fog');
      kit.screen();
      let frame = [0, 0, 0, 0];
      if (solo && k) {
        const [s, m] = [art[0], amps[0] * RIM * zoom * kit.H];
        back.full(sky); // 画框外面
        const [y0, y1] = s.plain ? [s.frame[1], s.frame[3]] : [0, s.pic.h];
        const y = [y0, y1].map((v) => kit.H - (f0.y + f0.h / 2 + (mix((y0 + y1) / 2, v, RIM) - s.pic.h / 2) * f0.k * zoom));
        const x = f0.x + f0.w / 2;
        frame = [Math.round(x - m), Math.round(y[1]), Math.round(2 * m), Math.round(y[0] - y[1])];
      }
      last.full({ uPic: scene, uBloom: glow, uFog: fog, uBack: bg, uFill: 0.28 * sm(0.1 * DEG, 2 * DEG, a), uGlow: 0.35 * dusk * air, uSweep: sweep, uSize: [kit.W, kit.H], uRect: frame, uGrad: art[0].grad ? art[0].grad.tex : art[0].soft, uOdd: art[0].grad ? art[0].grad.odd : [1, 2], uNear: sm(8 * DEG, 0.8 * DEG, a), uWide: kit.H * 0.9 * clamp((a / DEG - 1.5) / 24) ** 1.4 });
    } else {
      kit.screen();
      back.full(sky);
    }
    if (flat > 0) {
      const s = kit.fit(art[k].pic);
      gl.viewport(s.x, kit.H - s.y - s.h, s.w, s.h);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      plane.full({ uPic: art[k].sheet, uThere: flat, uFlip: 0, uSweep: sweep, uSize: [kit.W, kit.H] });
      gl.disable(gl.BLEND);
      gl.viewport(0, 0, kit.W, kit.H);
    }
    if (ghost && !raw) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      plane.full({ uPic: old, uThere: sm(0, 1, ghost), uFlip: 1, uSweep: 0, uSize: [kit.W, kit.H] });
      gl.disable(gl.BLEND);
    }
  };

  const still = (i) => {
    const A = i;
    place(i ? { A, H: 0, sx: i > 1 ? 1 : -1, V: count > 2 ? 3 - i : -1, sy: i > 1 ? -1 : 1, rho: 0 } : START);
    cast();
    from = [{ face: 1, axis: 0, sign: 1 }, { face: 0, axis: 0, sign: -1 }, { face: 1, axis: 1, sign: -1 }][i];
    cam = aim = home;
    for (const v of art) v.born = 1;
    vel = push = [0, 0, 0];
    face = seat = i;
    trip = null;
    snap = gate = wish = -1;
    seated = true;
    sweep = keen = ghost = 0;
    hov = [0, 0];
    hovV = [0, 0];
    stillFor = 9;
  };
  const rest = () => {
    still(0);
    grab = poked = false;
    turns = 0;
    kit.idle = 0;
    label();
  };
  if (kit.ui) kit.hint(kit.t(solo ? 'solo' : 'hint'), 7);
  kit.sound.room(0.35);

  // 演示：停一下，一面一面转过去，再回到第一面；只放一遍的到最后一面为止
  const HEAD = 1;
  const HOLD = 1.25;
  const hops = spec.once && !solo ? count - 1 : faces;
  const hop = (kit.calm ? 1.6 : spec.seconds) + HOLD;
  let turned = -1;
  return {
    step,
    paint: () => paint(),
    rest,
    size,
    quiet,
    waiting: () => (ready() ? null : all),
    move(at) {
      const [dx, dy] = [(at.px - mx) / kit.H, (at.py - my) / kit.H];
      [mx, my] = [at.px, at.py];
      if (Math.hypot(dx, dy) * kit.H > 1.5 * kit.dpr) stillFor = 0;
      if (!grab) return;
      const g = Math.PI / 2 / (0.72 * Math.min(1, kit.W / kit.H));
      const [r, u] = eye(unit(aim));
      aim = hem(unit(add(add(aim, r, -dx * g), u, dy * g)));
      const v = kit.view.k / kit.H;
      push = add(add([0, 0, 0], r, -at.vx * v * g), u, at.vy * v * g);
    },
    press(at) {
      grab = true;
      poked = true;
      [mx, my] = [at.px, at.py];
      if (face < 0 || trip || snap >= 0) {
        aim = cam;
        face = -1;
      } else aim = pole[face];
      trip = null;
      snap = gate = wish = -1;
      push = [0, 0, 0];
      kit.hint();
      label();
    },
    release(at) {
      grab = false;
      gate = -1;
      const v = kit.view.k / kit.H;
      const g = Math.PI / 2 / (0.72 * Math.min(1, kit.W / kit.H));
      const [r, u] = eye(cam);
      push = add(add([0, 0, 0], r, clamp(-at.vx * v * g, -4, 4)), u, clamp(at.vy * v * g, -4, 4));
      if (face < 0) aim = cam;
      label();
    },
    key(k) {
      if (k !== 'ArrowRight' && k !== 'ArrowLeft') return false;
      poked = true;
      turn((goal() + (k === 'ArrowRight' ? 1 : faces - 1)) % faces);
      return true;
    },
    shown: () => kit.pics[solo ? 0 : near(cam)[0]],
    state: () => ({ face, near: near(cam)[0], off: +(near(cam)[1] / DEG).toFixed(2), pieces: art.map((s) => s.n), blocks: art.map((s) => s.blocks), small: +small.toFixed(2) }),
    /** 检查用：站到第 i 面的正确角度，raw 时不放整画，只画碎片 */
    stand(i, raw) {
      still(i);
      paint(raw);
    },
    poses: {
      count: faces,
      async show(i) {
        await all; // 后面几张可能还在备
        still(i);
        paint();
        const p = kit.fit(kit.pics[solo ? 0 : i]);
        const q = kit.dpr;
        return [{ no: i + 1, name: kit.pics[solo ? 0 : i].name || '', box: [p.x / q, p.y / q, p.w / q, p.h / q] }];
      },
    },
    demo: {
      seconds: HEAD + hops * hop + 0.35,
      look: Array.from({ length: Math.min(hops, 3) }, (_, n) => HEAD + n * hop + (hop - HOLD) * 0.47),
      run(t, dt) {
        if (spec.once) return;
        if (t < dt) turned = -1;
        const n = Math.floor((t - HEAD) / hop);
        if (n > turned && n < hops) {
          turned = n;
          turn(nextOf(n % faces));
        }
        kit.idle = 0;
      },
    },
  };
});
