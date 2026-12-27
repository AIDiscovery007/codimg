/* 雪长什么样：噪声贴图、估光、几段着色器。play.js 只管雪在哪、有多厚，这里管画出来。
   雪没有自己的颜色，看的是照在它上面的光，所以先从画里估每一处的光：旁边亮雪就亮，路灯底下的雪是暖的，暗处的雪也暗。
   坐标：v 是画面里 0..1（左上角起），长度一律以画的长边为 1 */
const codimgSnow = (kit, spec, land) => {
  const { gl, clamp } = kit;
  const PIC = kit.pics[0];
  const LONG = Math.max(PIC.w, PIC.h);
  const size = [PIC.w / LONG, PIC.h / LONG];
  const bg = [1, 3, 5].map((i) => parseInt(PIC.bg.slice(i, i + 2), 16) / 255);
  const ROW = 1024; // 雪檐的点存成贴图，一行多少个

  /* ── 噪声：一张能无缝平铺的贴图。r 大起伏，b 颗粒，a 小疙瘩 ── */
  const noise = (() => {
    const N = 512;
    const r = kit.rng(71);
    const out = new Float32Array(N * N);
    /** 叠几层平滑起伏：[每边几格, 多高] */
    const hills = (list) => {
      out.fill(0);
      for (const [f, high] of list) {
        const g = Float32Array.from({ length: f * f * 2 }, () => 0);
        for (let i = 0; i < f * f; i++) {
          const a = r() * 2 * Math.PI;
          g[i * 2] = Math.cos(a);
          g[i * 2 + 1] = Math.sin(a);
        }
        const k = f / N;
        const at = Array.from({ length: N }, (_, x) => {
          const X = Math.floor(x * k);
          const u = x * k - X;
          return [X % f, (X + 1) % f, u, u * u * u * (u * (u * 6 - 15) + 10)];
        });
        for (let y = 0; y < N; y++) {
          const [y0, y1, v, sv] = at[y];
          for (let x = 0; x < N; x++) {
            const [x0, x1, u, su] = at[x];
            const a = (y0 * f + x0) * 2;
            const b = (y0 * f + x1) * 2;
            const c = (y1 * f + x0) * 2;
            const d = (y1 * f + x1) * 2;
            const top = g[a] * u + g[a + 1] * v;
            const low = g[c] * u + g[c + 1] * (v - 1);
            const p = top + (g[b] * (u - 1) + g[b + 1] * v - top) * su;
            const q = low + (g[d] * (u - 1) + g[d + 1] * (v - 1) - low) * su;
            out[y * N + x] += (p + (q - p) * sv) * high;
          }
        }
      }
      return out;
    };
    const px = new Uint8Array(N * N * 4);
    const store = (c, a) => {
      for (let i = 0; i < N * N; i++) px[i * 4 + c] = clamp(Math.round((a[i] * 0.62 + 0.5) * 255), 0, 255);
    };
    store(0, hills([[5, 1], [11, 0.55], [23, 0.3], [47, 0.17], [101, 0.1]])); // prettier-ignore
    store(3, hills([[16, 1], [37, 0.6], [79, 0.34], [160, 0.2]])); // prettier-ignore
    for (let i = 0; i < N * N; i++) px[i * 4 + 2] = Math.floor(r() * 256);
    return kit.tex(N, N, { data: px, repeat: true, filter: 'mip' }).mips();
  })();

  /* ── 共用的几段 ── */
  /** 离屏的几张图都按「第一行在上」存，和传上去的数据一样取 */
  const SAME = `out vec2 v;void main(){v=vec2(gl_VertexID&1,gl_VertexID>>1)*2.;gl_Position=vec4(v*2.-1.,0.,1.);}`;
  const BOX = `out vec2 v;uniform vec4 uBox;uniform vec2 uRes;
void main(){v=vec2(gl_VertexID&1,gl_VertexID>>1);vec2 p=(uBox.xy+v*uBox.zw)/uRes*2.-1.;gl_Position=vec4(p.x,-p.y,0.,1.);}`;
  const TONE = `
vec3 lin(vec3 c){return pow(max(c,0.),vec3(2.2));}
vec3 srgb(vec3 c){return pow(max(c,0.),vec3(1./2.2));}
float lum(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
uniform float uHue,uNight;
/* 雪面朝 n 时有多亮、偏什么颜色。n：x 朝右，y 朝上，z 朝着看的人。A 是照到这里的光，g 是画里哪边亮。
   天光从上面罩下来，所以顶上亮、侧面暗，朝下的更暗；另有一点偏左上的光，画里哪边亮就再往哪边偏。背光处发蓝，黑白的画不发蓝 */
vec3 snow(vec3 A,vec2 g,vec3 n,float ao){
 float key=dot(n,normalize(vec3(-.45+g.x*2.2,.62-g.y*.8,.42)));
 float e=(mix(.37,.10,uNight)+mix(.38,.47,uNight)*pow(clamp(.5+.5*n.y,0.,1.),2.1)+mix(.21,.40,uNight)*smoothstep(-.6,1.,key)+.55*n.y*clamp(dot(n.xz,normalize(vec2(-.8+g.x*3.,-.6))),-.3,.3))*ao; /* 最后一项是贴着地面扫过来的光，平地上一点点起伏全靠它看出来 */
 return A*e*mix(vec3(1.),mix(vec3(.80,.90,1.06),vec3(1.01,1.,.988),smoothstep(.2,.9,e)),uHue);}
`;
  const LIGHT = `${TONE}
uniform sampler2D uGlow,uWide,uNoise;uniform vec3 uMean,uTone;uniform float uMono;
/* 照到这里的光：近处、远处、整张画各占几成。夜里灯是什么颜色，旁边的雪就是什么颜色；雪比什么都白，暗处也该是那一带最亮的，不然像灰泥。
   白天的光从天上来，到处差不多亮，旁边是黑衣服不等于光暗，所以往整张画的亮度上抬；颜色跟整张画的调子走一点点，雪总归是白的。
   天光、灯光没有发绿的，偏绿的是草地、树叶自己的颜色，不跟 */
vec3 ambient(vec2 v){vec4 g=texture(uGlow,v),b=texture(uWide,v); /* .a 小：近处全是很艳的东西（红车身），看不出光是什么颜色，听远一点的 */
 vec3 B=mix(uMean,b.rgb/max(b.a,1e-3),smoothstep(.01,.05,b.a)),G=mix(B,g.rgb/max(g.a,1e-3),smoothstep(.01,.05,g.a)),a=G*mix(.45,.6,uNight)+B*.35+uMean*mix(.2,.05,uNight);float l=lum(a),m=max(lum(uMean),1e-4),day=1.-uNight;vec3 c=mix(a/max(l,1e-4),uMean/m,.7*day);
 float green=smoothstep(.08,.4,c.g-(c.r+c.b)*.5)*day;l=mix(l,max(l,min(l*8.,clamp(m*1.4,.42,.55))),day);
 return mix(mix(vec3(1.),c,mix(.3,.72,uNight)*(1.-green)),uTone,uMono)*(1.-exp(-mix(5.,9.,uNight)*l));}
float bright(vec2 v){vec4 b=texture(uWide,v);return lum(b.rgb)/max(b.a,.02);}
uniform float uMood,uAir;
/* 雪天的空气：颜色淡一点，越远蒙得越白。d 是多近 */
vec3 mist(vec3 c,vec2 v,float d){float l=lum(c);c=mix(c,mix(vec3(l),c,.84)*mix(vec3(.99),vec3(.97,.99,1.02),uHue),uMood);
 return mix(c,srgb(min(ambient(v)*.88,1.)),(1.-exp(-uAir*min(1./max(d,.03),22.)))*uMood);}
vec2 lean(vec2 v){vec2 e=vec2(.03,0.);return vec2(bright(v+e)-bright(v-e),bright(v+e.yx)-bright(v-e.yx))/(bright(v)+.01);}
`;

  /* 地上的雪在 v 这一点看不看得见，d 是那点雪多近。立在地上的东西照它踩在哪儿算：踩得比这点雪近，就挡住它；踩得远，雪隆起来埋住它的脚 */
  const SEEN = `uniform sampler2D uGeo,uFront,uStand;uniform vec3 uFloor;uniform vec2 uDom;
float seen(vec2 v,float d){vec2 p=v*uSize,w=p/uDom;vec4 s=texture(uStand,w);float r=texture(uGeo,v).r,g=dot(vec3(p,1.),uFloor),x=(s.r-d)/max(uFloor.y,.01);
 float m=mix(smoothstep(.3,.7,texture(uFront,w).r),smoothstep(.35,.6,(r-g)/max(s.g-g,1e-4)),smoothstep(.03,.09,(s.g-g)/max(g,.02)));
 float over=clamp(.5-(x-.003)/max(fwidth(x),1e-5),0.,1.)*step(1e-3,s.r);return max(over,mix(1.-smoothstep(1.2,1.32,r/d),over,m*step(1e-3,s.r)));} /* 雪在它前头的，轮廓上那一线也一样盖住 */
`;

  /* ── 从画里量出来的几张小图 ── */
  /* uMode：0 原样缩小，1 换成线性的，2 估光用：亮的说话更响（黑衣服旁边的雪也是白的，光看它附近最亮的东西），
     很艳的多半是东西自己的颜色，不是光，少算一点；又艳又亮的（看着刺眼，或者有一个颜色顶到头了）是灯，照算。红车、红衣服再鲜也不算亮。
     脸上的亮处只说得出光有多强：颜色是脸自己的，冲淡了再算，不然帽子上的雪发粉 */
  const copy = kit.prog(
    SAME,
    `in vec2 v;out vec4 o;uniform sampler2D uPic;uniform vec3 uBg;uniform vec2 uPx;uniform float uMode;
void main(){vec4 s=vec4(0.);for(int j=0;j<4;j++)for(int i=0;i<4;i++)s+=texture(uPic,v+(vec2(i,j)-1.5)*uPx);s/=16.;
 vec3 c=mix(uBg,s.rgb,s.a);if(uMode>.5)c=pow(c,vec3(2.2));
 if(uMode<1.5){o=vec4(c,1.);return;}
 float hi=max(c.r,max(c.g,c.b)),lo=min(c.r,min(c.g,c.b)),y=max(dot(c,vec3(.2126,.7152,.0722)),1e-4),glare=smoothstep(.85,1.,hi),vivid=smoothstep(.2,.7,(hi-lo)/(hi+.004));
 float w=mix(1.,.03,vivid*(1.-max(smoothstep(.25,.5,y),glare)))*(.06+dot(c,vec3(.33)));
 o=vec4(y*pow(max(c/y,1e-3),vec3(1.-.65*vivid*(1.-max(smoothstep(.55,.85,y),glare))))*w,w);}`,
  );
  /* 远近图只有两三百像素宽，照着画里的颜色边界把它描清楚 */
  const refine = kit.prog(
    SAME,
    `in vec2 v;out vec4 o;uniform sampler2D uPic,uMini,uLand;uniform vec3 uBg;uniform vec2 uGrid;
void main(){vec4 c4=texture(uPic,v);vec3 c=mix(uBg,c4.rgb,c4.a);vec2 p=v*uGrid-.5,b=floor(p+.5);vec3 s=vec3(0.);float t=0.;
 for(int j=-2;j<=2;j++)for(int i=-2;i<=2;i++){vec2 q=b+vec2(i,j),u=(q+.5)/uGrid,e=q-p;vec3 d=texture(uMini,u).rgb-c;
  vec2 k=1.-e*e/6.25;float near=k.x*k.x*k.y*k.y,w=near*(exp(-dot(d,d)/.012)+1e-5*near);s+=texture(uLand,u).rgb*w;t+=w;} /* 到边上正好是 0，不然一格一格的 */
 s/=t;o=vec4(s.x*s.x,s.y,s.z,1.);}`,
  );
  /* 站在雪地上的东西，脚边要暗一圈：四周同样远近、又不朝上的地方占多少。顺手把雪的边抹匀，不跨到前后别的东西上：画布的纹理会让它毛糙成一道道 */
  const foot = kit.prog(
    SAME,
    `in vec2 v;out vec4 o;uniform sampler2D uGeo;uniform vec2 uSize;
void main(){vec4 g=texture(uGeo,v);float d=max(g.r,.03),s=0.,t=0.;
 for(int i=0;i<40;i++){float a=float(i)*2.39996,r=sqrt((float(i)+.5)/40.);vec2 e=vec2(cos(a),sin(a)*.55-.25)*r*.06*(.15+d);
  vec4 q=texture(uGeo,v+e/uSize);float w=1.-r*.7;s+=w*(1.-smoothstep(.3,.7,q.b))*smoothstep(.8,.92,q.r/d)*(1.-smoothstep(1.3,1.6,q.r/d));t+=w;}
 float l=0.,k=0.,lo=d,hi=d;vec2 px=1./vec2(textureSize(uGeo,0));
 for(int j=-2;j<=2;j++)for(int i=-2;i<=2;i++){vec2 e=vec2(i,j);vec4 q=texture(uGeo,v+e*px);float w=exp(-dot(e,e)/3.)*(1.-smoothstep(.06,.2,abs(q.r/d-1.)))+1e-4;l+=q.g*w;k+=w;
  float r=texture(uGeo,v+e*px*1.6).r;lo=min(lo,r);hi=max(hi,r);}
 /* 前后两样东西交界的地方远近是糊的，靠近哪边就算哪边，挡雪才挡得干净。说不准的是勾的墨线，算前面的 */
 float cut=smoothstep(.25,.5,(g.r-lo)/max(hi-lo,1e-4));o=vec4(mix(g.r,mix(lo,hi,cut),smoothstep(1.08,1.25,hi/max(lo,.01))),l/k,g.b,s/t);}`,
  );
  const landT = kit.tex(...spec.land, { data: land });
  const T = Object.fromEntries(['mini', 'rough', 'geo', 'lite', 'mid'].map((k) => [k, kit.target(4, 4, { format: k === 'mini' ? 'rgba8' : 'rgba16f' })]));
  const S = { size, LONG, bg, noise, ROW, geo: T.geo, glow: null, wide: null, hush: null, mean: [0, 0, 0], tone: [1, 1, 1], mono: 0, hue: 1, night: 0 };
  /** 画换了大小就重量一遍。geo：r 多近，g 站不站得住雪，b 多朝上，a 脚边多暗 */
  S.survey = (base) => {
    S.base = base;
    gl.disable(gl.BLEND);
    const take = (t, w, h, mode) => {
      t.size(w, h).bind();
      copy.full({ uPic: base, uBg: bg, uPx: [0.25 / t.w, 0.25 / t.h], uMode: mode });
    };
    take(T.mini, ...spec.land, 0);
    const k = Math.min(1, 1100 / Math.max(base.w, base.h));
    T.rough.size(base.w * k, base.h * k).bind();
    refine.full({ uPic: base, uMini: T.mini, uLand: landT, uBg: bg, uGrid: spec.land });
    T.geo.size(T.rough.w, T.rough.h).bind();
    foot.full({ uGeo: T.rough, uSize: size });
    take(T.lite, 128 * size[0], 128 * size[1], 2);
    S.glow = kit.soften(T.lite, T.lite.w, T.lite.h, 3, 'glow', 'rgba16f');
    S.wide = kit.soften(T.lite, T.lite.w, T.lite.h, 5, 'wide', 'rgba16f');
    take(T.mid, 420 * size[0], 420 * size[1], 1);
    S.hush = kit.soften(T.mid, T.mid.w, T.mid.h, 3, 'hush', 'rgba16f');
    // 整张画的光平均多亮、什么颜色（和上面估光一样挑着算），画里有多少颜色
    const t = kit.target(16, 16);
    take(t, 16, 16, 0);
    const px = new Uint8Array(1024);
    gl.readPixels(0, 0, 16, 16, gl.RGBA, gl.UNSIGNED_BYTE, px);
    t.t.drop();
    S.mean = [0, 0, 0];
    let [hi, all, sum] = [0, 1e-3, 1e-3];
    const cast = []; // 每一格多亮、什么颜色、往哪边偏色
    const smooth = (a, b, v) => ((v = clamp((v - a) / (b - a))), v * v * (3 - 2 * v));
    for (let i = 0; i < 1024; i += 4) {
      const c = [0, 1, 2].map((j) => (px[i + j] / 255) ** 2.2);
      const [top, low] = [Math.max(...c), Math.min(...c)];
      const y = Math.max(c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722, 1e-4);
      const glare = smooth(0.85, 1, top);
      const vivid = smooth(0.2, 0.7, (top - low) / (top + 0.004));
      const w = (1 - 0.97 * vivid * (1 - Math.max(smooth(0.25, 0.5, y), glare))) * (0.06 + (c[0] + c[1] + c[2]) * 0.33);
      const own = 1 - 0.65 * vivid * (1 - Math.max(smooth(0.55, 0.85, y), glare));
      c.forEach((v, j) => (S.mean[j] += y * Math.max(v / y, 1e-3) ** own * w));
      sum += w;
      hi += top - low;
      all += top;
      cast.push({ y, c, a: (c[0] - c[1]) / (y + 0.02), b: (c[2] - c[1]) / (y + 0.02) });
    }
    S.mean = S.mean.map((v) => v / sum);
    // 发黄的老照片、蓝晒、单色版画：偏色全朝一个方向。雪就是这个调子里最亮的那种白，背光也不发蓝
    const [A, B, C] = cast.reduce(([p, q, r], { a, b }) => [p + a, q + b, r + Math.hypot(a, b)], [0, 0, 1e-3]);
    const D = Math.hypot(A, B) || 1;
    const stray = Math.sqrt(cast.reduce((n, { a, b }) => n + ((a * B - b * A) / D) ** 2, 0) / 256) / (C / 256);
    S.mono = smooth(0.987, 0.994, D / C) * (1 - smooth(0.1, 0.16, stray)) * smooth(0.03, 0.1, C / 256);
    const pale = cast.sort((p, q) => q.y - p.y).slice(0, 30);
    S.tone = [0, 1, 2].map((j) => pale.reduce((n, p) => n + p.c[j], 0) / pale.reduce((n, p) => n + p.y, 0));
    S.hue = smooth(0.03, 0.2, hi / all) * (1 - S.mono);
    // 夜里、暗处：大半张都黑。白天穿黑衣服的也黑一大片，可是总有亮的地方；夜里的亮只是几盏灯
    const lit = Array.from({ length: 256 }, (_, i) => (px[i * 4] / 255) ** 2.2 * 0.2126 + (px[i * 4 + 1] / 255) ** 2.2 * 0.7152 + (px[i * 4 + 2] / 255) ** 2.2 * 0.0722).sort((a, b) => a - b);
    S.night = 1 - smooth(0.04, 0.13, lit[128]) * smooth(0.14, 0.26, lit[230]);
  };

  /** 量一遍给积雪用：每格四个数，√近、站不站得住雪、朝上、画里多亮 */
  const scan = kit.prog(SAME, `in vec2 v;out vec4 o;uniform sampler2D uGeo,uPic;uniform vec3 uBg;void main(){vec4 g=texture(uGeo,v),p=texture(uPic,v);o=vec4(sqrt(g.r),g.g,g.b,dot(mix(uBg,p.rgb,p.a),vec3(.3,.6,.1)));}`);
  S.scan = (w, h) => {
    const t = kit.target(w, h);
    const px = new Uint8Array(w * h * 4);
    t.bind();
    scan.full({ uGeo: T.geo, uPic: S.base, uBg: bg });
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    t.t.drop();
    return px;
  };

  /* ── 画本身 ── */
  /* uTurn：画在离屏画布上的，第一行在下 */
  S.flat = kit.prog(BOX, `in vec2 v;out vec4 o;uniform sampler2D uPic;uniform vec3 uBg;uniform float uTurn;void main(){vec4 p=texture(uPic,vec2(v.x,mix(v.y,1.-v.y,uTurn)));o=vec4(mix(uBg,p.rgb,p.a),1.);}`);

  const soon = {}; // 又长又慢的几段在后台编，编好了归到 S 里

  /* ── 积雪。面上的是一张网，每个点按积了多厚往上抬；边上的是一条条带子，横截面像个面包：顶上圆，侧面几乎竖直。
        两样用同一段着色，画进一张只有雪的透明画布 ── */
  const PLACE = `uniform vec4 uBox;uniform vec2 uRes,uSize;
out vec2 vQ;out vec3 vN;out vec4 vI; /* vQ 底下是哪一点；vN 朝向；vI：多近、多厚、能积多厚、是什么（1 边，0.2 到 0.4 东西上的面，越往下越跟着它弯，0 地） */
void place(vec2 p,float d,float low){vec2 c=(uBox.xy+p/uSize*uBox.zw)/uRes*2.-1.;gl_Position=vec4(c.x,-c.y,.9-clamp(d*.5+low*.02,0.,1.6),1.);}
`;
  const FACE = `in vec2 vQ;in vec3 vN;in vec4 vI;out vec4 o;uniform vec2 uSize;${LIGHT}${SEEN}
uniform sampler2D uPic,uD,uK,uHush,uLand,uBrim;uniform vec3 uBg;uniform vec2 uTexel,uRes;uniform float uPx,uTile;uniform vec2 uGrit; /* x 地上，y 东西上 */
float D(vec2 q){return texture(uD,q/uDom).r;}
float K(vec2 q){return texture(uK,q/uDom).r;}
/* 一片片、一团团雪的疙瘩往哪边坡：图里 22 个数是一格那么高 */
#define SLOPE(F,q) (vec2(F(q+vec2(uTexel.x,0.))-F(q-vec2(uTexel.x,0.)),F(q+vec2(0.,uTexel.y))-F(q-vec2(0.,uTexel.y)))*255./44.)
float L(vec2 q){vec2 u=q/uSize;vec4 p=texture(uPic,u);return lum(mix(uBg,p.rgb,p.a));}
/* 疙瘩和雪粒：k 是一张噪声铺多密。越近越大，可是照着远近直接放大会歪成斜纹，所以在两档大小之间渐变。返回 xy 朝哪边坡，z 高低；e 是隔多远量坡 */
vec3 lump(vec2 p,float k,float e){float l=log2(k),s=exp2(floor(l)),m=smoothstep(0.,1.,fract(l));vec3 r=vec3(0.);
 for(int i=0;i<2;i++){float lod=max(0.,log2(s*512.*uPx));vec2 w=p*s+.37;float a=textureLod(uNoise,w,lod).a;
  r+=(i<1?1.-m:m)*vec3(a-textureLod(uNoise,w+vec2(e,0.),lod).a,a-textureLod(uNoise,w+vec2(0.,e),lod).a,a-.5);s*=2.;}
 return r/sqrt(m*m+(1.-m)*(1.-m));}
void main(){
 vec2 v=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y)/uRes;float d=vI.x,z=vI.y,T=max(vI.z,1e-4),k=clamp(z/T,0.,1.3);
 /* 前面有东西挡着就看不见 */
 float hide=vI.w<.1?seen(v,d):1.-smoothstep(1.07,1.2,texture(uGeo,v).r/d);if(hide<.01)discard;
 vec2 q=vQ,p=v*uSize;float thing=step(.1,vI.w); /* 是东西上的还是地上的 */
 vec3 f=lump(p,uTile*.9/mix(max(d,.05),.75,thing),.004);vec2 grit=f.xy*mix(uGrit.x,uGrit.y,thing); /* 一粒粒的糙劲，近处、特写里才看得出 */
 float a,side=smoothstep(.75,.35,vN.y);vec3 n=vN;vec2 fresh=SLOPE(K,p);fresh*=.17*(1.-side)/max(1.,length(fresh)*.5); /* 刚落上去的一团团。照画面上的位置取，雪面高了它不跟着走 */
 if(vI.w<.5){
  float c=D(q),fat=smoothstep(.06,.35,k);a=smoothstep(.03,.1,c+f.z*.05)*mix(.62,1.,smoothstep(.06,.42,c)); /* 薄薄一层是透的，看得见底下的颜色 */
  a=max(a,max(side,smoothstep(.3,.6,k))*smoothstep(uPx*.8,uPx*2.2,z)); /* 侧面是竖着的一截，花纹拉长了像冰溜子，直接当成实心的；积厚了的也没有洞 */
  /* 雪往下越来越薄的地方不是一条齐边：先破成一团团，再剩零星几点。厚的地方是整块的 */
  vec2 b=q/(.012+.05*d);float clump=clamp((texture(uNoise,b*.034).a*.55+texture(uNoise,b*.13+.3).a*.45-.5)*2.6+.5,0.,1.);
  a*=smoothstep(-.12,.12,(texture(uBrim,q/uDom).r-.1)/.55-clump*(1.-smoothstep(.12,.5,k)));
  vec2 g=SLOPE(D,q);float near=smoothstep(.12,.7,d);
  g=mix(g*.22*mix(.35,1.,near)*(1.-side)/max(1.,length(g)*.5),fresh*mix(.35,1.,near),fat);g+=grit*near;
  /* 盖住的石缝、路沿先没了颜色，还留一道浅浅的起伏，再厚才全看不见 */
  vec2 h=vec2(uPx*1.6,0.);g+=vec2(L(q+h)-L(q-h),L(q+h.yx)-L(q-h.yx))*exp(-z/(.0035+.01*d))*(1.-smoothstep(.16,.42,c))*(1.-texture(uFront,q/uDom).r);
  n=normalize(vec3(n.x-g.x,n.y,n.z-g.y*.7));
  /* 帽子、伞、鸟背是鼓的，雪跟着它弯：顶上朝天，越往下越朝人，靠边的朝两边 */
  vec4 l=texture(uLand,q/uSize);float up=clamp(l.b,.3,1.),tip=l.a*2.-1.;vec2 bow=vec2(tip,sqrt(max(0.,1.-up*up-tip*tip)))/up;
  n=normalize(vec3(n.xz/max(n.y,.15)+bow*clamp(vI.w*5.-1.,0.,1.)*.8,1.).xzy);
 }else{a=smoothstep(uPx*.4,uPx*1.6,z);vec2 g=fresh+grit*(1.-side);n=normalize(vec3(n.x-g.x,n.y,n.z-g.y*.7));}
 /* 侧面有一个个疙瘩，顶上没有 */
 n=normalize(n+vec3(grit.x,0.,grit.y)*side*.7);
 if(side>.02){float big=vI.w>.9?.006+1.9*T:.012+.05*d;vec2 b=lump(p,.055/big,.012).xy*2.6+lump(p,.21/big,.012).xy*1.5;n=normalize(n+vec3(-b.x,b.y,0.)*side);}
 float ao=mix(1.,mix(.72,1.,smoothstep(0.,.75,k)),side)*(1.-.25*smoothstep(.1,.6,texture(uGeo,v).a)*step(vI.w,.1)); /* 脚边暗一圈，只算地上的 */
 float here=max(lum(texture(uHush,v).rgb),1e-4);vec4 gl=texture(uGlow,v);
 float keep=pow(clamp(here*max(gl.a,.02)/max(lum(gl.rgb),1e-4),.5,1.2),mix(.06,.16,uNight))*pow(clamp(L(v*uSize)/max(srgb(vec3(here)).x,.02),.3,1.5),.9*(1.-smoothstep(.03,.12,d)));
 vec3 c=snow(ambient(v),lean(v),n,ao)*keep*(1.+(texture(uNoise,p*uTile*1.3).b-.5)*.05);
 /* 白天地上原来的阳光和树影、房影照样落在雪上：比四周亮的是太阳照着的，暖一点；暗的是影子，蓝一点 */
 float day=(1.-uNight)*(1.-thing),sun=clamp(lum(gl.rgb)/max(gl.a,.02)/max(bright(v),1e-4),.35,2.2);
 c*=mix(vec3(1.),pow(sun,.42)*.9*mix(vec3(1.),mix(vec3(.92,.985,1.08),vec3(1.05,1.,.92),smoothstep(.7,1.4,sun)),uHue*.7),day);
 a*=hide;o=vec4(mist(srgb(min(c,1.)),v,d)*a,a);if(a<.02)discard;}`;
  soon.field = kit.progSoon(
    `${PLACE}uniform highp sampler2D uZ,uNear;uniform float uCell;
float Z(ivec2 c){return texelFetch(uZ,clamp(c,ivec2(0),textureSize(uZ,0)-1),0).r;}
void main(){ivec2 s=textureSize(uZ,0),c=ivec2(gl_VertexID%s.x,gl_VertexID/s.x);float z=Z(c);vec4 b=texelFetch(uNear,c,0);
 float up=Z(c-ivec2(0,1)),low=Z(c+ivec2(0,1));vec2 g=vec2(Z(c+ivec2(1,0))-Z(c-ivec2(1,0)),min(low-up,(z-up)*2.))/(2.*uCell); /* 正面一直陡到最底下：末尾那一小截不算摊平了，不然下沿亮出一条边 */
 vQ=(vec2(c)+.5)*uCell;if(c.x==0)vQ.x=0.;if(c.x==s.x-1)vQ.x=uSize.x;if(c.y==0)vQ.y=0.;g.x/=1.+.7*abs(g.y);vN=normalize(vec3(-g.x,1.,-g.y*b.z)); /* 陡的那一面朝着人，左右一点点高低差不算，不然是一道道竖纹 */vI=vec4(b.x,z,b.y,b.a*.4);place(vQ-vec2(0.,z),b.x,vQ.y);}`,
    FACE,
  );
  soon.ledge = kit.progSoon(
    `${PLACE}uniform highp sampler2D uRimA,uRimB,uRimH;uniform vec2 uTexel;
ivec2 P(int i){return ivec2(i%${ROW},i/${ROW});}
void main(){int i=gl_VertexID/6,k=gl_VertexID%6;vec4 A=texelFetch(uRimA,P(i),0),B=texelFetch(uRimB,P(i),0);float h=texelFetch(uRimH,P(i),0).r;
 /* 雪顶那条线往哪边斜：边线减去积的高度。底下的边坑坑洼洼，顶上是圆顺的 */
 int e=max(i-6,0);vec2 l=texelFetch(uRimA,P(e),0).xy,m=texelFetch(uRimA,P(i+6),0).xy;float gap=m.x-l.x,lean=gap>0.&&gap<.03?(m.y-l.y-texelFetch(uRimH,P(i+6),0).r+texelFetch(uRimH,P(e),0).r)/gap:B.y;
 float t=float[6](0.,.05,.16,.36,.68,1.)[k],f=float[6](1.,.985,.88,.6,.24,0.)[k],up=mix(float[6](1.,.96,.84,.6,.3,0.)[k],1.,B.w*.85);
 float w=min(h,A.w)*B.z,sl=clamp(lean,-2.,2.);
 vQ=vec2(A.x,A.y+t*max(w,uTexel.y));vN=normalize(vec3(sl*up,up,sqrt(max(0.,1.-up*up))));vI=vec4(B.x,h,A.w,1.);
 place(vec2(A.x,A.y-h*f+w*t),B.x*mix(1.01,.94,B.w),A.y+t*w);}`,
    FACE,
  );

  /* ── 掉下来的一块雪。样子是切的那一刻拍下来的照片（uPelt）；照片上每一格是第几小块记在 uTag，那一小块现在跟着谁走记在 uWho。
        aA：在照片上的哪儿（中心、半宽高）；aB：绕着转的那一点在照片上哪儿、现在在哪儿；aC：转角和放大、多近、露出多厚的侧面；aD：它是谁、动了没有（整数部分是画在多近的东西前面，40 是它自己那么近；1000 以上是平铺在地上的，每一点各算各的远近，多出来的数是走近了百分之几）、重新打光打了几成（整数部分是平躺着几成，10 是全平）、底下是哪一行；aE：翻过去的时候看着压扁了几成 ── */
  S.lift = kit.prog(SAME, `in vec2 v;out vec4 o;uniform sampler2D uPic;void main(){o=texture(uPic,v);}`);
  soon.chunk = kit.progSoon(
    `layout(location=0) in vec4 aA;layout(location=1) in vec4 aB;layout(location=2) in vec4 aC;layout(location=3) in vec4 aD;layout(location=4) in float aE;${LIGHT}
uniform vec4 uBox;uniform vec2 uRes,uSize,uDom;uniform float uPx;uniform sampler2D uTag;
out vec2 vP,vV;flat out vec4 vI,vM,vH;flat out vec3 vA;flat out vec2 vE,vG;
void main(){vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.,m=aC.xy,w=aB.zw/uSize;vE=vec2(m.y,m.x)/dot(m,m)*aC.w/aE; /* 屏幕上往下 aC.w，在它自己转过的坐标里是哪个方向 */
 vP=aA.xy+c*(aA.zw+uPx*2.+abs(vE));vec2 r=vP-aB.xy;vV=(aB.zw+vec2(r.x*m.x-r.y*m.y,(r.x*m.y+r.y*m.x)*aE))/uSize;
 float f=floor(aD.y);vI=vec4(aD.x,f<999.?aC.z*f/40.:(1000.-f)/100.,fract(aD.y),aD.z);vM=vec4(normalize(m),.003+.026*aC.z/length(m),0.);vM.w=min(vM.z*.42,min(aA.z,aA.w)*.6)/uDom.x*float(textureSize(uTag,0).x);
 vA=ambient(w);vG=lean(w);vH=vec4(srgb(min(vA*.88,1.)),(1.-exp(-uAir*min(1./max(aC.z,.03),22.)))*uMood);
 vec2 g=(uBox.xy+vV*uBox.zw)/uRes*2.-1.;gl_Position=vec4(g.x,-g.y,.9-clamp(aC.z*(f<999.?.57:.52)+aD.w*.02,0.,1.6),1.);}`, /* 压得住它底下沾着的那几片 */
    `in vec2 vP,vV;flat in vec4 vI,vM,vH;flat in vec3 vA;flat in vec2 vE,vG;out vec4 o;uniform vec2 uSize;${TONE}${SEEN}uniform sampler2D uPelt,uNoise,uTag,uWho;
/* 这一格归不归它：x 静着的时候，y 动起来以后，z 藏在人后面、动起来才露出来的。毛边静着的时候算，动起来不算 */
vec3 is(ivec2 b){vec2 t=floor(texelFetch(uTag,clamp(b,ivec2(0),textureSize(uTag,0)-1),0).rg*255.+.5);float f=step(127.5,t.y),h=step(63.5,t.y-f*128.);
 vec2 w=floor(texelFetch(uWho,ivec2(t.x,t.y-f*128.-h*64.),0).rg*255.+.5);return abs(w.x+w.y*256.-vI.x)<.5?vec3(1.-h,(1.-f)*(1.-h),h):vec3(0.);}
/* 断口上的毛糙劲：查之前先把位置拧一点点。大家拧得一样，拼得回去 */
vec2 at(vec2 q){vec2 n=q/uDom*vec2(textureSize(uTag,0)),w=n/250.;return n+(vec2(texture(uNoise,w).r,texture(uNoise,w+.43).r)-.5)*3.;}
vec2 hide; /* 动起来以后，前面站着人就看不见。原来就藏在后面的要卡得紧，不然脚边会凭空冒出一条 */
vec3 lit(vec3 n,float ao){return mix(srgb(min(snow(vA,vG,normalize(n),ao),1.)),vH.rgb,vH.a);}
vec2 turned(vec2 b){return vec2(b.x*vM.x-b.y*vM.y,b.x*vM.y+b.y*vM.x);}
vec4 photo(vec2 q){vec2 u=q/uSize;return texture(uPelt,vec2(u.x,1.-u.y));}
/* 它占不占这一点：周围九格按远近算，断口才没有一格一格的台阶。还没动的时候边上两块各让一半会漏出缝，所以过半就算满；动起来只看它占哪几格，不看照片上的毛边 */
float mine(vec2 q,float a){vec2 g=at(q),b=floor(g),f=g-b-.5;ivec2 i=ivec2(b);mat3x2 w=mat3x2(.5*(.5-f)*(.5-f),.75-f*f,.5*(.5+f)*(.5+f));vec3 c=vec3(0.);for(int y=0;y<3;y++)for(int x=0;x<3;x++)c+=w[x].x*w[y].y*is(i+ivec2(x-1,y-1));
 return mix(a*smoothstep(.1,.5,c.x),smoothstep(.32,.68,dot(c.yz,hide)),vI.z);}
/* 周围一圈里：xy 哪边空着，z 占了几成。掉着的雪块一路磕掉棱角，轮廓和断口都照这个圆下去。每一粒错开一点角度数，数出来的就带着雪粒的糙劲 */
vec3 ring(vec2 q,float R,float r){vec2 g=at(q),t=vec2(0.);float n=0.;
 for(int k=0;k<9;k++){float a=float(k)*2.4+r;vec2 e=vec2(cos(a),sin(a))*sqrt((float(k)+.6)/9.);vec3 c=is(ivec2(g+e*R));t+=e*(1.-c.y-c.z);n+=dot(c.yz,hide);}return vec3(t*.3,n/9.);}
const vec2 FULL=vec2(.4,.56);
void main(){if(vI.y>0.){float far=texture(uGeo,vV).r/vI.y;hide=1.-vec2(smoothstep(1.08,1.12,far),smoothstep(1.02,1.06,far));}else hide=vec2(seen(vV,max(.01,-vI.y*dot(vec3(vP,1.),uFloor))));
 if(vI.z>.99&&hide.x<.01)discard;
 vec4 p=photo(vP),s=vec4(0.);float lying=floor(vI.w)/10.,turn=fract(vI.w)/.99,A=p.a<.01&&vI.z<.01?0.:mine(vP,p.a);
 /* 照片上没有的那一点（原来藏在人后面）补个颜色：跟着左右两边的雪 */
 vec4 b=vec4(lit(vec3(0.,.8,.5),1.),1.)*.02;if(p.a<.6)for(int k=1;k<=6;k++){vec2 e=vec2(.004*exp2(float(k)*.8),0.);b+=(photo(vP+e)+photo(vP-e))/float(k*k);}
 vec3 c=mix(b.rgb/b.a,p.rgb/max(p.a,.01),smoothstep(.1,.6,p.a));
 if(turn>.01){ /* 掉下来以后重新打光：照片上的明暗是照着原来那一面拍的。大的明暗按现在的朝向算，雪粒还是照片上那些。平躺着滑的没换朝向，差不多还是原来的样子 */
  float R=vM.w*(1.-.4*lying),j=texture(uNoise,vP*2.).b*.8;vec3 w=ring(vP,R,j);A=mix(A,smoothstep(FULL.x,FULL.y,w.z),turn);
  if(A>.01){vec2 u=vP/vM.z*.02+vI.x*.13,e=vec2(.02,0.),r=vec2(vM.z*.1,0.);float f=texture(uNoise,u).a;
   vec2 b=turned(w.xy*1.3+vec2(f-texture(uNoise,u+e).a,f-texture(uNoise,u+e.yx).a)*1.7);
   vec4 m=photo(vP+r)+photo(vP-r)+photo(vP+r.yx)+photo(vP-r.yx);float grain=p.a>.6&&m.a>2.4?clamp(lum(p.rgb)/p.a*m.a/max(lum(m.rgb),.01),.8,1.15):1.;
   c=mix(c,lit(vec3(b.x,mix(.62,1.,lying)-b.y,mix(.75,.3,lying)),1.1)*grain,turn*(1.-.8*lying));}
  if(A<.99&&dot(vE,vE)>1e-9){float t=texture(uNoise,vP/vM.z*.035+vI.x*.37).a-.5; /* 露出的侧面：顶上那一面往下拖出来的一截，越往下越圆、越暗 */
   for(int k=1;k<=4;k++){float h=float(k)/4.;vec3 w=ring(vP-vE*h*(1.+t),R*(1.+.5*h),j+h);vec2 b=turned(w.xy);float g=smoothstep(FULL.x,FULL.y,w.z)*(1.-s.a);s+=vec4(lit(vec3(b.x*1.4,.42-.85*h,.85),1.-.12*h)*g,g);}}}
 o=vec4(c,1.)*A+s*(1.-A);if(o.a<.01)discard;}`,
  );

  /* 画、雪、雪投在画上的影子合在一起，再盖上一层雪天的空气 */
  soon.air = kit.progSoon(
    BOX,
    `in vec2 v;out vec4 o;${LIGHT}
uniform sampler2D uPic,uGeo,uSkin;uniform vec3 uBg;uniform vec2 uSize;uniform float uPx;
float S(vec2 e){vec2 u=v+e/uSize;return texture(uSkin,vec2(u.x,1.-u.y)).a;}
void main(){vec4 p=texture(uPic,v);vec3 c=mix(uBg,p.rgb,p.a);float d=max(texture(uGeo,v).r,.03);vec4 s=texture(uSkin,vec2(v.x,1.-v.y));
 /* 雪的下沿在底下的东西上落一道影子：贴着的一线最深，再往下淡开 */
 float b=(.25+d)*.004,t=S(vec2(0.,-uPx*1.5))*.5+S(vec2(0.,-b))*.3+S(vec2(-b*.4,-b*2.2))*.2;c*=1.-.42*t*(1.-s.a);
 o=vec4(mist(c,v,d)*(1.-s.a)+s.rgb,1.);}`,
  );

  /* ── 飘着的和掉下来的。aA：位置、拖影（雪块是转角）；aB：半径、多近、种子、种类×2+多实。种类 0 雪花雪末，1 雪块，2 雪雾 ── */
  soon.bits = kit.progSoon(
    `layout(location=0) in vec4 aA;layout(location=1) in vec4 aB;${LIGHT}
uniform vec4 uBox;uniform vec2 uRes,uSize;uniform float uPx;
out vec2 vQ,vV;flat out vec4 vI;flat out vec3 vA;flat out vec2 vG,vR;
void main(){float kind=floor(aB.w/2.),al=aB.w-kind*2.,r=aB.x/uPx,len=kind<.5?length(aA.zw)/uPx:0.;
 vec2 dir=len>.01?normalize(aA.zw):vec2(1.,0.);
 /* 太近的失焦发虚；不到一个像素的按面积变淡，不然一闪一闪 */
 float blur=kind<.5?abs(aB.y-.75)*max(0.,aB.y-.5)*.0009/uPx:0.,R=max(r,.8)+blur;
 al*=min(1.,r*r/.64)*(kind<.5?R/(R+len*.75)*r/(r+blur*.55):1.);
 vec2 q=(vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.)*(R*1.5+1.+vec2(len,0.)),at=aA.xy+(dir*q.x+vec2(-dir.y,dir.x)*q.y)*uPx,w=aA.xy/uSize;
 vQ=q;vR=vec2(R,kind>.5?aA.z:len);vV=at/uSize;vA=ambient(w);vG=lean(w);vI=vec4(kind,al,aB.y,aB.z);
 vec2 p=(uBox.xy+vV*uBox.zw)/uRes*2.-1.;gl_Position=al<.003?vec4(2.,2.,2.,1.):vec4(p.x,-p.y,0.,1.);}`,
    `in vec2 vQ,vV;flat in vec4 vI;flat in vec3 vA;flat in vec2 vG,vR;out vec4 o;${TONE}uniform sampler2D uNoise,uGeo;
void main(){float R=vR.x,s=vI.w,a;vec3 c;
 if(vI.x<.5){float r=length(vec2(max(abs(vQ.x)-vR.y,0.),vQ.y))/R,far=smoothstep(1.1,2.2,vI.z);
  if(R>2.5){float t=atan(vQ.y,vQ.x)+s;r/=1.+(1.-far*.75)*(.17*sin(t*2.+s*7.)+.13*sin(t*3.+s*13.)+.08*sin(t*5.+s*29.));}
  a=1.-smoothstep(R<2.5?.1:mix(.25,.1,far),1.,r);c=vA*1.02;}
 else{vec2 q=vQ/R;
  if(vI.x<1.5){float cs=cos(vR.y),sn=sin(vR.y);vec2 p=vec2(q.x*cs+q.y*sn,q.y*cs-q.x*sn),e=vec2(.01,0.),u=p*.03+s;
   vec4 f=texture(uNoise,u);float r=length(p*vec2(1.,1.2))/(.68+.5*f.a);
   vec2 b=vec2(texture(uNoise,u+e).a-f.a,texture(uNoise,u+e.yx).a-f.a)*2.2;b=vec2(b.x*cs-b.y*sn,b.y*cs+b.x*sn);
   a=1.-smoothstep(.8-1./R,1.,r+(f.b-.5)*.2);vec2 m=q*.95-b;c=snow(vA,vG,normalize(vec3(m.x,-m.y,sqrt(max(0.,1.-r*r))+.2)),1.04);}
  else{float r=length(q),n=texture(uNoise,q*.05+s).r*.6+texture(uNoise,q*.11+s*1.7).a*.4;
   a=smoothstep(1.,.1,r)*smoothstep(.28,.72,n+.25*(1.-r));c=vA*.93;}}
 a*=vI.y*(1.-smoothstep(1.03,1.18,texture(uGeo,vV).r/vI.z));if(a<.003)discard;
 o=vec4(srgb(min(c,1.))*a,a);}`,
  );

  S.ready = Promise.all(Object.keys(soon).map(async (k) => (S[k] = await soon[k])));

  /** 每段着色器都要的参数 */
  S.all = (base) => {
    const f = kit.view;
    return { uBox: [f.x, f.y, f.w, f.h], uRes: [kit.W, kit.H], uSize: size, uPx: 1 / Math.max(f.w, f.h), uPic: base, uBg: bg, uGeo: T.geo, uGlow: S.glow, uWide: S.wide, uHush: S.hush, uLand: landT, uNoise: noise, uMean: S.mean, uTone: S.tone, uMono: S.mono, uHue: S.hue, uNight: S.night };
  };
  return S;
};
