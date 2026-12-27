/* 闪卡：一张画的走向、刻纹，六种工艺，边框、厚度、背面、影子和星芒。
   世界单位：窗口高 = 1，原点在窗口正中，y 向上，z 朝着人，镜头在 z = D。
   方向都用倍角存，见 flow.js。反光的算法：四盏灯，q 是半角向量落在卡面上的分量，
   它顺着丝的那部分决定光带落在哪、是什么颜色，所以倾斜时光带沿着丝走 */
/** 每种工艺怎么闪，一种一项，写在 film.js、metal.js、sand.js：接进正面那段着色器的几处插槽（seat light mix decl，见 film.js 开头），
    还可以有 set(C) 给自己的 uniform、ready(kit) 提前备好自己的着色器、step(C, dt, g, kit) 走一步、after(C, U, kit) 正面画完接着画浮在卡面前头的东西（U 是正面那些 uniform）。
    着色器里现成的：uSpan 是这张画印出来最暗、最亮到哪和是不是白底（face 的 span），要用就在 decl 里声明 */
const PACK_FINISH = {};
/** 稀有度从低到高。hue 是这一级的光的颜色（翻开前背面透出来的），tint 是边框的金属，holo 是边框带几成彩虹。哪种工艺是哪一级写在 index.mjs。
    边框和铭牌的料：skin [哑光纸, 黑漆, 四角嵌宝石, 抛光几成：倒角更亮、丝更浅]；inlay 边框上嵌的线、mark 铭牌上的字 [颜色, 0 平涂 1 珐琅 2 金属]；side 侧面 */
const PACK_TIER = {
  N: { hue: [0.86, 0.9, 0.96], tint: [0.9, 0.89, 0.86], holo: 0, skin: [1, 0, 0, 0], inlay: [0, 0, 0, 0], mark: [0.3, 0.3, 0.32, 0], side: [0.86, 0.85, 0.82] },
  R: { hue: [0.3, 0.62, 1], tint: [0.8, 0.82, 0.87], holo: 0, skin: [0, 0, 0, 0], inlay: [0.05, 0.3, 0.95, 1], mark: [0.05, 0.3, 0.95, 1], side: [0.9, 0.9, 0.92] },
  SR: { hue: [0.7, 0.42, 1], tint: [0.8, 0.82, 0.87], holo: 0, skin: [0, 0, 0, 0], inlay: [0.5, 0.12, 0.95, 1], mark: [0.5, 0.12, 0.95, 1], side: [0.9, 0.9, 0.92] },
  SSR: { hue: [1, 0.72, 0.26], tint: [0.96, 0.71, 0.3], holo: 0, skin: [0, 0, 0, 0.45], inlay: [0, 0, 0, 0], mark: [0.16, 0.07, 0.02, 1], side: [0.95, 0.74, 0.36] },
  UR: { hue: [1, 0.92, 0.98], tint: [0.8, 0.82, 0.87], holo: 1, skin: [0, 0, 1, 0], inlay: [0, 0, 0, 0], mark: [0.07, 0.05, 0.16, 1], side: [0.9, 0.9, 0.92] },
  SP: { hue: [1, 0.62, 0.2], tint: [0.96, 0.71, 0.3], holo: 0, skin: [0, 1, 0, 0], inlay: [0.96, 0.71, 0.3, 2], mark: [0.96, 0.71, 0.3, 2], side: [0.2, 0.17, 0.13] },
};
const PACK_GL = `const float TAU=6.2831853,PI=3.14159265;
float hash(vec2 p){p=fract(p*vec2(.1031,.1030));p+=dot(p,p.yx+33.33);return fract((p.x+p.y)*p.x);}
vec2 half2(vec2 q){float a=.5*atan(q.y,q.x);return vec2(cos(a),sin(a));}`;
/** 照箔的四盏灯：离得近、排得开，怎么歪都有一盏正好照出彩虹 */
const PACK_LAMPS = `const vec4 LAMP[4]=vec4[4](vec4(-.36,.19,2.03,1.),vec4(.5,.53,1.39,1.),vec4(.85,-.67,2.05,1.),vec4(-1.06,-.62,1.19,.8));`;

const packFoil = (kit, { D }) => {
  const { gl } = kit;
  const sharp = gl.getExtension('EXT_texture_filter_anisotropic');
  const crisp = (T) => {
    if (!sharp) return T;
    gl.bindTexture(gl.TEXTURE_2D, T.tex);
    gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    return T;
  };
  /** 画到自己的离屏图上，画完把帧缓冲、视口、混合原样还回去：face 是切开做的，中间别人还在画 */
  const aside = (fn) => {
    const [fb, box, blend] = [gl.getParameter(gl.FRAMEBUFFER_BINDING), gl.getParameter(gl.VIEWPORT), gl.isEnabled(gl.BLEND)];
    gl.disable(gl.BLEND);
    fn();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.viewport(...box);
    if (blend) gl.enable(gl.BLEND);
  };
  const breath = () => new Promise((ok) => setTimeout(ok));
  /** 小数贴图：走向要平滑采样，8 位存不下亮线的先后 */
  const float4 = (w, h, data) => {
    const T = kit.tex(w, h, { format: 'rgba16f' });
    gl.bindTexture(gl.TEXTURE_2D, T.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.FLOAT, data);
    return T;
  };

  /* ── 刻纹：格点上的相位互相对齐，再叠出处处等距、顺着走向的线 ── */
  const FLOW = `${PACK_GL}uniform sampler2D uFlow;vec2 dirAt(vec2 u){return half2(texture(uFlow,u).xy);}`;
  const sync = kit.prog(
    null,
    `${FLOW}
out vec4 o;uniform sampler2D uZ;uniform vec2 uGrid;uniform int uFirst;
void main(){ivec2 i=ivec2(gl_FragCoord.xy);vec2 c=(vec2(i)+.5)/uGrid;vec2 t=dirAt(c),n=vec2(-t.y,t.x);
 if(uFirst==1){float a=hash(vec2(i)*1.7+3.1)*TAU;o=vec4(cos(a),sin(a),n);return;}
 vec2 s=vec2(0.);
 for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){ivec2 j=i+ivec2(x,y);if(j.x<0||j.y<0||j.x>=int(uGrid.x)||j.y>=int(uGrid.y))continue;
  vec4 z=texelFetch(uZ,j,0);float sg=dot(z.zw,n)<0.?-1.:1.;vec2 m=z.zw*sg;z.y*=sg;vec2 d=-vec2(x,y),mm=normalize(m+n);
  float p=TAU*dot(d,mm);s+=exp(-dot(d,d)*.32)*vec2(z.x*cos(p)-z.y*sin(p),z.x*sin(p)+z.y*cos(p));}
 o=vec4(normalize(s+1e-6),n);}`,
  );
  const lay = kit.prog(
    null,
    `${FLOW}
out vec4 o;uniform sampler2D uZ;uniform vec2 uGrid,uSize; // 出：线的高低、沟壁朝向、这里光不光滑
void main(){vec2 u=gl_FragCoord.xy/uSize,g=u*uGrid-.5;ivec2 b=ivec2(floor(g))-1;vec2 t=dirAt(u),n=vec2(-t.y,t.x),s=vec2(0.);
 for(int y=0;y<4;y++)for(int x=0;x<4;x++){ivec2 j=b+ivec2(x,y);vec4 z=texelFetch(uZ,clamp(j,ivec2(0),ivec2(uGrid)-1),0);float sg=dot(z.zw,n)<0.?-1.:1.;vec2 m=z.zw*sg;z.y*=sg;vec2 d=g-vec2(j);
  float p=TAU*dot(d,m);s+=exp(-dot(d,d)*.75)*vec2(z.x*cos(p)-z.y*sin(p),z.x*sin(p)+z.y*cos(p));}
 float a=length(s);vec2 e=s/max(a,1e-4);float k=smoothstep(.05,.5,a);o=vec4(.5+.5*e.x*k,.5+.5*n*e.y*k,texture(uFlow,u).z);}`,
  );
  const comb = kit.prog(
    null,
    `${FLOW}
out vec4 o;uniform vec2 uSize; // 顺着走向拉开的噪声：细、粗、中三种丝
vec3 seed(vec2 p){return vec3(hash(floor(p)+.5),hash(floor(p/4.)+71.3),hash(floor(p/2.)+13.7));}
void main(){vec2 p=gl_FragCoord.xy;vec3 s=seed(p);float n=1.;
 for(int k=0;k<2;k++){vec2 q=p,d=dirAt(p/uSize)*(k==0?1.:-1.);for(int i=0;i<26;i++){q+=d*1.6;vec2 e=dirAt(q/uSize);d=dot(e,d)<0.?-e:e;s+=seed(q);n+=1.;}}
 o=vec4((s/n-.5)*vec3(8.,4.,6.)*.5+.5,1.);}`,
  );

  /* ── 一张画：贴图、走向、刻纹 ── */
  const LONG = 760; // 看走向时长边缩到多少格
  /** i：第几张画；px：卡面在屏幕上最宽多少像素；focus：[x, y] 画里的比例，不给就自己找。
      一张占的显存（1440×900 二倍屏，竖卡宽约 1100 像素）：画 10 MB、刻纹 14 MB、丝 10 MB、走向和衬底不到 1 MB，坡度 2 MB，共约 37 MB；手机上卡宽约 700 像素，共约 13 MB。
      重活在后台线程和显卡上，主线程每一段只有几毫秒，中间让出去 */
  const face = async (i, { px, focus } = {}) => {
    const pic = kit.pics[i];
    const pool = await kit.open(i);
    const art = crisp(await kit.sheet(i, Math.min(px / pic.w, kit.maxTex / Math.max(pic.w, pic.h), Math.sqrt((kit.low ? 4e6 : 9e6) / (pic.w * pic.h))), { filter: 'mip' }));
    const K = LONG / Math.max(pic.w, pic.h);
    const [w, h] = [Math.max(8, Math.round(pic.w * K)), Math.max(8, Math.round(pic.h * K))];
    const see = new Uint8ClampedArray(w * h * 4);
    await pool.raster(w / pic.w, 0, 0, w, h, (im, y) => see.set(im.data, y * w * 4));
    // 印在卡上的明暗（透明的地方是黑的）：最暗、最亮到哪（各去掉 4%），四边是不是一圈白（logo、线稿这种，黑金要反过来刻），
    // 和浮雕用的坡度：高度就是明暗，大形、细节各一份，存成小数贴图
    const tones = new Uint32Array(256);
    const [bw, bh] = [Math.ceil(w / 2), Math.ceil(h / 2)];
    const high = new Float32Array(bw * bh);
    let [pale, ring] = [0, 0];
    for (let y = 0, n = 0; y < h; y++)
      for (let x = 0; x < w; x++, n += 4) {
        const v = ((see[n] * 77 + see[n + 1] * 153 + see[n + 2] * 26) * see[n + 3]) / 65280;
        tones[v | 0]++;
        high[(y >> 1) * bw + (x >> 1)] += v / (255 * ((x | 1) < w ? 2 : 1) * ((y | 1) < h ? 2 : 1));
        if (x < 3 || y < 3 || x >= w - 3 || y >= h - 3) ring++, (pale += v > 215);
      }
    const level = (part) => {
      let [v, left] = [0, w * h * part];
      while (v < 255 && (left -= tones[v]) > 0) v++;
      return v / 255;
    };
    const span = [level(0.04), level(0.96), pale > ring * 0.6 ? 1 : 0];
    const lum = tones.reduce((sum, n, v) => sum + n * v, 0) / (w * h * 255); // 平均多亮
    const hills = [codimgBlur(high, bw, bh, Math.max(2, Math.round(Math.max(bw, bh) / 48)), 3), codimgBlur(high, bw, bh, 1, 1)];
    // 认不认得出画的是什么，靠的是一块块的明暗（碎花纹、整体的深浅不算）。灰蒙蒙的画这一层很浅，彩光一上就盖住了：
    // 印到箔上时把明暗撑开，撑到平常的画那么多；撑到头还不够的，光收着点。punch：[绕着哪个深浅撑, 撑几倍, 光留几成]
    const broad = codimgBlur(high, bw, bh, Math.max(2, Math.round(Math.min(bw, bh) / 14)), 2);
    const form = Math.sqrt(broad.reduce((sum, v, n) => sum + (hills[1][n] - v) ** 2, 0) / broad.length);
    const gain = Math.max(1, Math.min(0.1 / Math.max(form, 1e-3), 1.8, 0.95 / Math.max(span[1] - span[0], 0.05)));
    const punch = [lum, gain, kit.clamp((form * gain) / 0.1, 0.6, 1)];
    const slopes = new Float32Array(bw * bh * 4);
    for (let y = 0, n = 0; y < bh; y++)
      for (let x = 0; x < bw; x++, n++) {
        const [l, r, u, d] = [y * bw + Math.max(0, x - 1), y * bw + Math.min(bw - 1, x + 1), Math.max(0, y - 1) * bw + x, Math.min(bh - 1, y + 1) * bw + x];
        hills.forEach((a, k) => ((slopes[n * 4 + k * 2] = a[r] - a[l]), (slopes[n * 4 + k * 2 + 1] = a[d] - a[u])));
      }
    // 缩小了看要的是抹平了的坡度：自己一级级缩好存进去（小数贴图不一定能让显卡代劳）
    const bump = kit.tex(bw, bh, { format: 'rgba16f', filter: 'mip' });
    gl.bindTexture(gl.TEXTURE_2D, bump.tex);
    for (let lv = 0, a = slopes, [mw, mh] = [bw, bh]; ; lv++) {
      gl.texSubImage2D(gl.TEXTURE_2D, lv, 0, 0, mw, mh, gl.RGBA, gl.FLOAT, a);
      if (mw === 1 && mh === 1) break;
      const [nw, nh] = [Math.max(1, mw >> 1), Math.max(1, mh >> 1)];
      const b = new Float32Array(nw * nh * 4);
      for (let y = 0; y < nh; y++)
        for (let x = 0; x < nw; x++)
          for (let c = 0, [x1, y1] = [Math.min(mw - 1, x * 2 + 1), Math.min(mh - 1, y * 2 + 1)]; c < 4; c++)
            b[(y * nw + x) * 4 + c] = (a[(y * 2 * mw + x * 2) * 4 + c] + a[(y * 2 * mw + x1) * 4 + c] + a[(y1 * mw + x * 2) * 4 + c] + a[(y1 * mw + x1) * 4 + c]) / 4;
      [a, mw, mh] = [b, nw, nh];
    }
    const bg = [1, 3, 5].map((k) => parseInt(pic.bg.slice(k, k + 2), 16));
    for (let n = 0; n < see.length; n += 4) if (see[n + 3] < 255) for (let a = see[n + 3] / 255, c = 0; c < 3; c++) see[n + c] = see[n + c] * a + bg[c] * (1 - a);
    await breath();
    // 衬底和背面用的：整张画柔化成一小张
    const [sw, sh] = [Math.ceil(w / 4), Math.ceil(h / 4)];
    const sum = new Float32Array(sw * sh * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0, n = y * w * 4, o = (y >> 2) * sw * 4; x < w; x++, n += 4, o += (x & 3) === 0 ? 4 : 0) (sum[o] += see[n]), (sum[o + 1] += see[n + 1]), (sum[o + 2] += see[n + 2]), sum[o + 3]++;
    const small = new Uint8Array(sw * sh * 4).fill(255);
    for (let c = 0; c < 3; c++) {
      const a = codimgBlur(Float32Array.from({ length: sw * sh }, (_, n) => sum[n * 4 + c] / sum[n * 4 + 3]), sw, sh, 2, 2);
      for (let n = 0; n < sw * sh; n++) small[n * 4 + c] = a[n];
    }
    const soft = kit.tex(sw, sh, { data: small });
    await breath();
    const f = await packThink({ px: see, w, h, focus });
    const pack = ([x, y], z) => {
      const d = new Float32Array(f.w * f.h * 4);
      for (let n = 0; n < f.w * f.h; n++) (d[n * 4] = x[n]), (d[n * 4 + 1] = y[n]), (d[n * 4 + 2] = z[n]), (d[n * 4 + 3] = f.reach[n]);
      return float4(f.w, f.h, d);
    };
    const flow = pack(f.fine, f.grain);
    const wide = pack(f.wide, f.sure);
    // 刻多少根线：屏幕上约三个像素一根
    const n = Math.round(kit.clamp(px / (3 * kit.dpr), 90, 220));
    const grid = [n, Math.max(8, Math.round((n * pic.h) / pic.w))];
    let [a, b] = [0, 1].map(() => kit.target(...grid, { format: 'rgba16f', filter: 'nearest' }));
    for (let k = 0; k <= 90; ) {
      await breath();
      aside(() => {
        for (const stop = Math.min(91, k + 13); k < stop; k++) {
          b.bind();
          sync.full({ uFlow: flow, uZ: a, uGrid: grid, uFirst: k ? 0 : 1 });
          [a, b] = [b, a];
        }
      });
    }
    await breath();
    // 一根线分六个点存（手机五个），再细放大也看不出差别
    const size = grid.map((v) => v * (kit.low ? 5 : 6));
    const line = kit.target(...size, { filter: 'mip' });
    aside(() => {
      line.bind();
      lay.full({ uFlow: flow, uZ: a, uGrid: grid, uSize: size });
      crisp(line.t.mips());
    });
    await breath();
    const cw = Math.min(kit.low ? 800 : 1100, Math.round(px));
    const hair = kit.target(cw, Math.round((cw * pic.h) / pic.w), { filter: 'mip' });
    aside(() => {
      hair.bind();
      comb.full({ uFlow: flow, uSize: [hair.w, hair.h] });
      crisp(hair.t.mips());
    });
    [a.t, b.t, flow].forEach((t) => t.drop());
    return { i, w: pic.w, h: pic.h, art, wide, line: line.t, hair: hair.t, soft, lines: n, focus: f.focus, silk: f.silk, deep: f.tone, lum, span, punch, bump, drop: () => [art, wide, line.t, hair.t, soft, bump].forEach((t) => t.drop()) };
  };
  /** 一张卡：哪张画、什么工艺、哪一级、宽高比 a、画的哪一块（[左, 上, 宽, 高]，画里的比例，可以超出去，超出的是衬底）。
      like：同一张卡换了贴图再做一份（更清楚的、铺平用的）时给原来那张，会流的东西（流沙的亮粉）两份共用，换过去不跳；宽高比要一样 */
  const card = (F, { kind = 'etch', tier = 'UR', a = F.w / F.h, crop = [0, 0, 1, 1], like } = {}) => ({ F, kind, tier, a, crop, live: like ? like.live : {} });

  /* ── 画卡 ── */
  const BODY = `uniform vec4 uMesh;uniform mat3 uR;uniform vec3 uC;uniform vec2 uView;uniform float uD,uBend;out vec2 vL;out vec3 vP;out float vA;
const int NX=24; // uMesh：网格的半宽半高，沿法线抬多少
void main(){int c=gl_VertexID/6,k=gl_VertexID%6;vec2 q=vec2(float(c+(k==1||k==2||k==4?1:0))/float(NX),k==2||k==4||k==5?1.:0.);
 vec2 p=(q*2.-1.)*uMesh.xy;vL=p;float a=p.x*uBend;vA=a;vec3 l=abs(uBend)<1e-3?vec3(p,0.):vec3(sin(a)/uBend,p.y,(1.-cos(a))/uBend);
 l+=vec3(-sin(a),0.,cos(a))*uMesh.z;vec3 w=uC+uR*l;vP=w;gl_Position=vec4(w.xy*uView,0.,1.-w.z/uD);}`;
  const METAL = `${PACK_GL}
in vec2 vL;in vec3 vP;in float vA;out vec4 o;uniform mat3 uR;uniform vec4 uBox;uniform float uD,uRound,uAlpha,uDim;
// 两组灯：LAMP 照箔；KEY 照边框和徽记，离得远，金属才有明有暗
${PACK_LAMPS}
const vec4 KEY[4]=vec4[4](vec4(-.7,1.1,1.5,1.),vec4(1.2,.25,1.3,.75),vec4(.35,-1.2,1.4,.7),vec4(-1.4,-.5,1.2,.55));
vec3 gX,gY,gN,gV; // 卡片在这一点的右、上、朝外，和看过来的方向
vec3 bump3(vec3 x,vec3 y){vec3 z=1.-x*x;return clamp(z-y,0.,1.);}
vec3 spectral(float x){const vec3 c1=vec3(3.54585104,2.93225262,2.41593945),x1=vec3(.69549072,.49228336,.27699880),y1=vec3(.02312639,.15225084,.52607955),c2=vec3(3.90307140,3.21182957,3.96587128),x2=vec3(.11748627,.86755042,.66077860),y2=vec3(.84897130,.88445281,.73949448);
 return bump3(c1*(x-x1),y1)+bump3(c2*(x-x2),y2);}
// 光栅：偏开多少，第几级衍射，就是什么颜色。级和级不叠，叠了就发灰
vec3 grating(float u){u=abs(u)*8.;float m=u<1.75?1.:u<3.5?2.:u<5.25?3.:4.,x=(u/m-1.)/.75,from=m<3.?0.:m<4.?.222:.417;return spectral(clamp(x,0.,1.))*step(0.,x)*step(x,1.)*smoothstep(from,from+.12,x)*(1.18-.18*m);}
float round2(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
vec2 grad2(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r,s=vec2(p.x<0.?-1.:1.,p.y<0.?-1.:1.);return s*(q.x>0.&&q.y>0.?normalize(q):q.x>q.y?vec2(1.,0.):vec2(0.,1.));}
float noise1(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(hash(vec2(i,7.3)),hash(vec2(i+1.,7.3)),f);}
float noise2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
// 金属照见的摄影棚：上亮下暗，两块柔光板。金属像不像金属，全看有亮有暗
float studio(vec3 r){return .14+.5*smoothstep(-.6,.9,r.y)+.9*smoothstep(.5,.95,dot(r,vec3(-.42,.68,.6)))+.45*smoothstep(.72,.98,dot(r,vec3(.78,.1,.62)));}
// 一小块抛光的金属，nl 是它在卡面上的朝向
float shine(vec3 nl,float tight){vec3 n=normalize(gX*nl.x+gY*nl.y+gN*nl.z);float s=.16+.7*studio(reflect(-gV,n));
 for(int j=0;j<4;j++)s+=KEY[j].w*pow(max(dot(normalize(normalize(KEY[j].xyz-vP)+gV),n),0.),tight);return s;}
void frame(){gX=uR[0]*cos(vA)+uR[2]*sin(vA);gY=uR[1];gN=uR[2]*cos(vA)-uR[0]*sin(vA);gV=normalize(vec3(0.,0.,uD)-vP);}`;

  /* 边框和铭牌：料按稀有度换；字是距离场，只有五个字母 */
  const RANKS = Object.keys(PACK_TIER);
  const LETTERS = [0.66, 0.6, 0.5, 0.62, 0.57]; // N R S U P 各有多宽，字高是 1
  /** 铭牌占着卡面的哪一块：[中心 x, 中心 y, 半宽, 半高]，卡面自己的坐标；浮在画前面的东西要让开它 */
  const plate = (C, { ih, rim }) => {
    const half = (rim / 0.045) * 0.065;
    const wide = [...C.tier].reduce((w, k) => w + LETTERS['NRSUP'.indexOf(k)] + 0.26, -0.26);
    return [0, half * (1 + 0.012 / 0.065) - ih - rim, half * (wide * 0.46 + 0.86), half];
  };
  const RANK = `uniform vec3 uTint;uniform vec4 uSkin,uInlay,uMark,uPlate;uniform float uHolo;uniform int uRank;
float rimE,rimS,rimT; // rimSkin 顺手留下的：这一小块照见的环境、拉丝的高光、抛光的高光
// nl 是这一小块在卡面上的朝向，tl 顺着丝，br 丝的深浅，ph 彩虹错开多少，bev 是不是倒角
vec3 rimSkin(vec3 nl,vec3 tl,float br,float ph,float bev){vec3 bl=cross(nl,tl),rb=vec3(0.),nw=normalize(gX*nl.x+gY*nl.y+gN*nl.z);float e0=studio(reflect(-gV,nw)),sp=0.,tp=0.;
 for(int j=0;j<4;j++){vec3 h=normalize(normalize(KEY[j].xyz-vP)+gV),hl=vec3(dot(h,gX),dot(h,gY),dot(h,gN));float hT=dot(hl,tl),hB=dot(hl,bl),hd=max(dot(hl,nl),0.),hn=max(hd,.2);hn*=hn;
  sp+=KEY[j].w*(exp(-(hT*hT/.004+hB*hB/.35)/hn)+.35*exp(-(hT*hT/.05+hB*hB/.6)/hn));rb+=KEY[j].w*grating(hT*1.5+ph+br*.03)*exp(-hB*hB/.5);tp+=KEY[j].w*pow(hd,160.);}
 rimE=e0;rimS=sp;rimT=tp;br*=1.-uSkin.w;
 vec3 m=uTint*((.16+.62*e0)*(1.+.5*br)+sp*.85*(1.+.6*br))*(1.+uSkin.w*bev);
 m=mix(m,m*.78+rb*.5*(1.+.5*br),uHolo);
 // 哑光白卡纸只有漫反射；钢琴漆是黑的，照得见柔光板，高光又小又利
 m=mix(m,uTint*(.66+.34*clamp(dot(nw,vec3(-.33,.57,.75)),0.,1.))*(1.+br*.06),uSkin.x);
 return mix(m,vec3(.014,.014,.018)+vec3(.9,.92,1.)*(.085*e0*e0+.07*bev*e0+tp*.7),uSkin.y);}
// 嵌进去的料：平涂的墨、珐琅、金属
vec3 rimFill(vec4 k){return k.a<.5?k.rgb:k.a<1.5?k.rgb*(.3+.62*rimE)+(.5*rimT+.05*rimE*rimE):k.rgb*(.16+.62*rimE+rimS*.85);}
float plSeg(vec2 p,vec2 a,vec2 b){vec2 d=b-a,q=p-a;return length(q-d*clamp(dot(q,d)/dot(d,d),0.,1.));}
float plArc(vec2 p,float r,float m,float h){float a=atan(p.y,p.x)-m;a=clamp(mod(a+PI,TAU)-PI,-h,h)+m;return length(p-r*vec2(cos(a),sin(a)));}
// 一个字母笔画的中线：字高 1，左下角是原点。1 N 2 R 3 S 4 U 5 P
const float PL_WIDE[6]=float[6](0.,${LETTERS.join()});
const int PL_WORD[18]=int[18](${RANKS.flatMap((k) => [0, 1, 2].map((i) => 'NRSUP'.indexOf(k[i]) + 1)).join()});
float plGlyph(int k,vec2 p){
 if(k==1)return min(min(plSeg(p,vec2(0.),vec2(0.,1.)),plSeg(p,vec2(0.,1.),vec2(.66,0.))),plSeg(p,vec2(.66,0.),vec2(.66,1.)));
 if(k==3)return min(plArc(p-vec2(.25,.75),.25,2.5744,2.138),plArc(p-vec2(.25),.25,-.5672,2.138));
 if(k==4)return min(min(plSeg(p,vec2(0.,1.),vec2(0.,.31)),plSeg(p,vec2(.62,1.),vec2(.62,.31))),plArc(p-vec2(.31),.31,-PI*.5,PI*.5));
 float d=min(min(plSeg(p,vec2(0.),vec2(0.,1.)),plSeg(p,vec2(0.,1.),vec2(.3,1.))),min(plSeg(p,vec2(0.,.46),vec2(.3,.46)),plArc(p-vec2(.3,.73),.27,0.,PI*.5)));
 return k==2?min(d,plSeg(p,vec2(.28,.46),vec2(.6,0.))):d;}
float plWord(vec2 p,float tw){float d=9.,x=-tw*.5;for(int i=0;i<3;i++){int k=PL_WORD[uRank*3+i];if(k>0){d=min(d,plGlyph(k,p-vec2(x,-.5)));x+=PL_WIDE[k]+.26;}}return d;}`;
  const KEEP = `c=art*mix(1.,mix(mix(1.,.62,smoothstep(0.,.8,lum)*mix(.35,1.,sure*gr)),mix(.95,.85,sure),env)*(1.+rel*e.x*.14)*(1.-.5*min(max(f.r,max(f.g,f.b)),1.)*lum),uFoil)+(f*(art*.85+.16)+glit*(art*.6+.5))*uFoil;`; // 保住画的原色，光加在上面
  const fronts = {};
  /** 一种工艺一个着色器：[顶点, 片元] */
  const recipe = (kind) => {
    const K = PACK_FINISH[kind];
    return [
    BODY,
    `${METAL}
uniform sampler2D uArt,uWide,uLine,uHair,uSoft;uniform vec4 uCrop,uPic;uniform vec3 uC,uDeep;uniform vec2 uIn,uFocus,uPitch;
uniform float uFoil,uTone,uRun,uFlash,uPlain,uZoom,uPx;uniform vec3 uPunch;
vec3 punch(vec3 a){return max(uPunch.x+(a-uPunch.x)*mix(1.,uPunch.y,uFoil),0.);} // 画的明暗撑开，见 face
${RANK}
${K.decl || ''}
void main(){
 float d=round2(vL,uBox.xy,uRound),aa=fwidth(d),al=uRound>0.?clamp(.5-d/aa,0.,1.):1.;if(al<=0.)discard;
 frame();vec3 X=gX,Y=gY;vec2 l=vL,in01=vec2(l.x,-l.y)/uIn*.5+.5,uv=uCrop.xy+in01*uCrop.zw;
 float rim=uBox.x-uIn.x,ed=round2(l,uIn,max(uRound-rim,0.));
 // 画以外是衬底：画自己放大、柔化、压暗
 vec2 pq=abs(l-uPic.xy)-uPic.zw;float dp=length(max(pq,0.))+min(max(pq.x,pq.y),0.);bool mat=dp>0.;vec2 tv=mat?(uv-.5)*uZoom+.5:uv;
 vec3 art=punch(texture(uArt,uv).rgb);vec4 wd=textureLod(uWide,tv,0.),ln=texture(uLine,tv);vec3 e=ln.xyz*2.-1.,st=texture(uHair,tv).xyz*2.-1.;
 float mute=1.;if(mat){vec3 s=textureLod(uSoft,tv,0.).rgb;art=mix(vec3(dot(s,vec3(.3,.6,.1))),s,.8)*.34;mute=.5;}
 vec2 g=tv*uPitch,t=half2(wd.xy);float px=length(vec2(length(dFdx(g)),length(dFdy(g)))); // 一个像素跨几根线
 // sure：这里有没有丝；gr：这里光不光滑。脸颊、平涂的底反光要淡、要静，不刻线，丝也不顺着明暗绕圈；整张都没有丝的画（logo、线稿）当成一整片缎面。
 // sure 抹开过，比轮廓宽一圈：底子压暗、上彩虹都再乘 gr，不然主角外面多一圈影子。线在屏幕上越粗（放大了看），起伏越收着
 float gr=mix(ln.a,1.,uPlain),sure=mix(smoothstep(.08,.8,wd.z),1.,uPlain),fine=1.-smoothstep(.30,.70,px),rel=fine*mix(.55,1.,smoothstep(.08,.3,px))*gr*mix(.3,1.,sure)*mute,calm=mix(.12,1.,sure*mix(.25,1.,gr))*mute*uPunch.z;st*=mix(.2,1.,gr);
 float lum=dot(art,vec3(.3,.6,.1));vec2 cg=in01*vec2(uIn.x/uIn.y,1.),off=vec2(0.);float pw=aa/(2.*uIn.y);
 ${K.seat || ''}
 // 四盏灯不是加在一起（加起来就灰了）：哪盏在这儿最亮，就是哪盏的颜色
 vec2 b=vec2(-t.y,t.x),Q[4];vec3 f=vec3(0.);float lit=0.,sum=1e-4,top=0.;
 for(int j=0;j<4;j++){vec3 S=normalize(LAMP[j].xyz-vP)+gV;vec2 q=vec2(dot(S,X),-dot(S,Y));Q[j]=q;q+=off;
  float a=dot(q,t)+st.x*.012+st.y*.025,u=dot(q,b),w=LAMP[j].w*exp(-u*u/.405),k=w*exp(-a*a/.4);
  f+=k*k*k*(1.+rel*.65*dot(e.yz,q/max(length(q),1e-3)))*(1.+st.x*.8*sure)*(mix(vec3(.22),grating(a),mix(.3,1.,sure))+exp(-a*a/.003)*.45);
  sum+=k*k*k;top=max(top,k);lit+=w*exp(-a*a/.03);}
 f*=top/sum*calm;float env=clamp(lit*.8,0.,1.);vec3 c,glit=vec3(0.);
 ${K.light || ''}
 ${K.mix || KEEP}
 // 亮线从焦点顺着丝往外跑：一根根丝各有快慢，前沿亮而细碎，后面拖一段彩色的余辉
 if(uRun>=0.){float k=wd.w+st.x*.15+st.z*.1-uRun*1.1,head=k>0.?exp(-k/.004):exp(k/.03),tail=k>0.?0.:exp(k/.09)*(1.-exp(k/.03)),hot=smoothstep(.02,.3,st.x+.5*st.z);
  c+=(head*(.1+1.3*hot)*(art*.6+.5)*mix(.5,1.,sure)+tail*spectral(fract(.12-k*5.+st.y*.08))*(.4+.4*st.x)*(art*.7+.35)*.45*mix(.12,1.,sure*gr))*smoothstep(0.,.04,uRun)*(1.-smoothstep(.9,1.,uRun))*mute;}
 c+=uFlash*(art*.5+.5);
 // 衬底和画之间一道细金属线
 float hw=max(uIn.y*.007,uPx*.8),ml=clamp(.5-(abs(dp)-hw)/max(fwidth(dp),1e-6),0.,1.);
 if(ml>0.)c=mix(c,uTint*shine(normalize(vec3((pq.x>pq.y?vec2(l.x<uPic.x?-1.:1.,0.):vec2(0.,l.y<uPic.y?-1.:1.))*clamp(dp/hw,-1.,1.)*.8,1.)),60.),ml);
 // 边框：一圈金属（或纸、或漆），里外两道倒角
 if(rim>1e-5){c*=1.-.3*smoothstep(-rim*.4,0.,ed);
  if(ed>-aa){float rho=clamp(ed/rim,0.,1.);vec2 G=grad2(l,uIn,max(uRound-rim,0.));
   float bev=smoothstep(.74,.95,rho)-(1.-smoothstep(.05,.26,rho));
   float x=ed/rim*16.+noise2(l/rim*.6)*1.6,br=((noise1(x)-.5)+.6*(noise1(x*2.7+3.1)-.5))*(1.-smoothstep(.3,.8,aa/rim*16.))*(1.-abs(bev));
   vec3 metal=rimSkin(normalize(vec3(G*bev*.85,1.)),vec3(-G.y,G.x,0.),br,(rho-.5)*.1,abs(bev));
   // 嵌的那道线：珐琅贴着里口，金线走正中；细到不足一个像素就淡下去
   if(uInlay.a>0.){float w=rim*(uInlay.a<1.5?.1:.13),wide=max(w,uPx*.7);metal=mix(metal,rimFill(uInlay),clamp(.5-(abs(ed-rim*(uInlay.a<1.5?.4:.5))-wide)/aa,0.,1.)*w/wide);}
   c=mix(c,metal,clamp(.5+ed/aa,0.,1.));}
  // 四个角的宝石：台面、一圈冠面、一圈腰面，各有各的朝向，转一点就换一批亮
  if(uSkin.z>0.){float gr0=rim*.58;vec2 gp=(abs(l)-(uBox.xy-uRound+(uRound-rim*.82)*.7071))/gr0*vec2(l.x<0.?-1.:1.,l.y<0.?-1.:1.);float r=length(gp),fe=aa/gr0;
   if(r<1.32+fe){float an=atan(gp.y,gp.x)/TAU,ring=smoothstep(.46-fe,.46+fe,r)+smoothstep(.76-fe,.76+fe,r),n8=ring>1.5?16.:8.,s=an*n8+(ring>.5&&ring<1.5?0.:.5),fl=floor(s),wa=clamp(fe*n8/(TAU*max(r,.2)),0.,.5);
    float aq=(fl+smoothstep(.5-wa,.5+wa,s-fl)-(ring>.5&&ring<1.5?0.:.5))/n8*TAU,tilt=mix(mix(.16,.62,min(ring,1.)),1.05,max(ring-1.,0.));
    float id=hash(vec2(fl,n8+floor(ring+.5)));vec3 nf=normalize(vec3(vec2(cos(aq+(id-.5)*1.1),sin(aq+(id-.5)*1.1))*tilt*(.7+.6*id),1.));float sh=smoothstep(.22,.85,shine(nf,36.));
    // 钻石：亮的面近乎全白，暗的面发蓝黑，少数几面闪一点火彩
    vec3 hf=normalize(normalize(KEY[0].xyz-vP)+gV),gem=mix(vec3(.16,.2,.32),vec3(1.06,1.03,1.1),sh)*mix(vec3(1.),spectral(fract(id*3.7+dot(vec2(dot(hf,gX),dot(hf,gY)),nf.xy)*2.6))*1.7,.42*step(.55,id)*(.3+.7*sh));
    gem+=.5*exp(-dot(gp-vec2(-.3,.34),gp-vec2(-.3,.34))/.02);
    // 包边：一圈抛光的金属
    float bz=clamp(.5-(1.-r)/fe,0.,1.);gem=mix(gem,uTint*shine(normalize(vec3(gp/max(r,1e-3)*(r<1.16?-.7:.8),1.)),50.),bz);
    c=mix(c*(1.-.4*exp(-max(r-1.3,0.)*9.)),gem,clamp(.5-(r-1.3)/fe,0.,1.));}}
  // 铭牌：骑在下边框正中的一块小牌子，刻着这一级的名字
  {float hh=uPlate.w,pp=aa/hh,tw=(uPlate.z/hh-.86)/.46;
   vec2 P=(l-uPlate.xy)/hh,q=abs(P)-vec2(uPlate.z/hh,1.);float dP=max(max(q.x,q.y),(q.x+q.y+.6)*.7071);
   if(dP<.6){c*=1.-.42*exp(-max(dP,0.)*8.);
    if(dP<pp){vec2 sg=vec2(P.x<0.?-1.:1.,P.y<0.?-1.:1.),Gp=sg*((q.x+q.y+.6)*.7071>max(q.x,q.y)?vec2(.7071):q.x>q.y?vec2(1.,0.):vec2(0.,1.));
     float bv=smoothstep(-.24,-.1,dP),show=smoothstep(5.,8.,.92/pp);
     float y=P.y*17.+noise2(P*vec2(.3,2.))*.7,br=((noise1(y)-.5)+.6*(noise1(y*2.7+3.1)-.5))*.7*(1.-smoothstep(.3,.8,pp*17.))*(1.-bv),ink=0.,wall=0.;vec2 gW=vec2(0.);
     if(show>0.&&dP<-.3){vec2 pc=P/.92;float h=.02,ppc=pp/.92,d0=plWord(pc,tw);gW=vec2(plWord(pc+vec2(h,0.),tw),plWord(pc+vec2(0.,h),tw))-d0;gW/=max(length(gW),1e-4);
      float all=clamp(.5-(d0-.108)/ppc,0.,1.)*show;ink=clamp(.5-(d0-.074)/ppc,0.,1.)*show;wall=all-ink;br*=1.-all;}
     vec3 nl=normalize(vec3(Gp*bv*.85-gW*wall*.9,1.)),pm=rimSkin(nl,bv>.5?vec3(-Gp.y,Gp.x,0.):vec3(1.,0.,0.),br,P.x*.03,bv);
     pm=mix(pm,rimFill(uMark),ink);
     c=mix(c,pm,clamp(.5-dP/pp,0.,1.));}}}}
 float hi=max(c.r,max(c.g,c.b));if(hi>.82)c*=mix(1.,(.82+(1.-exp(-(hi-.82)*2.2))*.18)/hi,uTone);
 if(dot(gN,gV)<0.)c=uDeep;
 o=vec4(c*uDim*al,al)*uAlpha;
}`,
    ];
  };
  /** 没提前备好的，用到时当场编 */
  const front = (kind) => (fronts[kind] ||= kit.prog(...recipe(kind)));

  /* 背面：深色哑光的底，箔的刻纹取自封面那张画，线的粗细跟着画的明暗，转动时才看见画的影子 */
  const rear = kit.prog(
    BODY,
    `${METAL}
uniform sampler2D uWide,uLine,uHair,uSoft;uniform vec3 uDeep;uniform vec2 uFit,uPitch;uniform float uRun,uFlash,uPx,uInk;uniform vec4 uHue; // 纹路亮起来是什么颜色、染上几成（剩下的是彩虹）；uInk：亮的时候底子沉成黑的
void main(){
 float d=round2(vL,uBox.xy,uRound),aa=fwidth(d),al=uRound>0.?clamp(.5-d/aa,0.,1.):1.;
 // 快翻开了，正面的光从四边漏过来：卡片外面一圈光晕，边沿里面也染上
 float leak=uRun>=0.?smoothstep(.15,1.,uRun):0.,span=min(uBox.x,uBox.y)*.16;vec3 glow=mix(spectral(abs(fract(atan(vL.y,vL.x)/TAU*2.+.2+uRun*.5)*2.-1.)*.8+.1)*1.1+.15,uHue.rgb,uHue.a);
 vec4 halo=vec4(glow*leak*mix(.9,.55,uHue.a)*exp(-max(d,0.)/span)*(1.-smoothstep(span*2.2,span*3.,d))+(hash(gl_FragCoord.xy)-.5)/255.*leak,0.)*uDim*uAlpha;
 if(al<=0.){if(leak<=0.)discard;o=max(halo,0.);return;}
 frame();bool wrong=dot(gN,gV)>0.;gN=-gN;gX=-gX;vec2 l=vec2(-vL.x,vL.y),uv=vec2(l.x,-l.y)/uBox.xy*.5*uFit+.5;
 vec4 wd=textureLod(uWide,uv,0.);vec3 e=texture(uLine,uv).xyz*2.-1.,st=texture(uHair,uv).xyz*2.-1.;float pic=dot(textureLod(uSoft,uv,0.).rgb,vec3(.3,.6,.1));
 vec2 g=uv*uPitch,t=half2(wd.xy),b=vec2(-t.y,t.x);float px=length(vec2(length(dFdx(g)),length(dFdy(g)))),m=min(uBox.x,uBox.y),far=length(l)/length(uBox.xy);
 vec3 f=vec3(0.);float lit=0.;
 for(int j=0;j<4;j++){vec3 S=normalize(LAMP[j].xyz-vP)+gV;vec2 q=vec2(dot(S,gX),-dot(S,gY));
  float a=dot(q,t)+st.x*.012+st.y*.025,u=dot(q,b),w=LAMP[j].w*exp(-u*u/.405);
  f+=w*(1.+st.x*.7)*(mix(vec3(.3),grating(a),.6)*.75+exp(-a*a/.003)*.35);lit+=w*exp(-a*a/.12);}
 // 版画：亮处线粗，暗处线细；线太细看不清了就换成一样深浅的一片
 float k=clamp(.16+.6*pic,0.,1.),thr=cos(PI*k),aw=clamp(px*2.6,.05,2.),line=mix(smoothstep(thr-aw*.5,thr+aw*.5,e.x),k,smoothstep(.35,.8,px));
 // 内框和徽记周围留白
 float ins=m*.11,rr=max(uRound-ins*.6,m*.03),dF=round2(l,uBox.xy-ins,rr),Re=m*.27;vec2 p=l/Re;float r=length(p),fe=aa/Re;
 line*=clamp(.5-(dF+m*.045)/aa,0.,1.)*smoothstep(1.18,1.5,r);
 vec3 hue=uDeep/max(max(uDeep.r,max(uDeep.g,uDeep.b)),1e-3),gold=mix(vec3(.96,.79,.47),hue,.12),tint=mix(vec3(.95,.90,.80),hue,.3);
 vec3 c=uDeep*mix(1.45,.7,smoothstep(0.,1.,far))*(1.+.5*clamp(lit,0.,1.))+(hash(gl_FragCoord.xy)-.5)*.004;
 c+=line*(uDeep*.6+tint*(.03+dot(f,vec3(.33))*.5)+f*.2);
 // 细细一道金属内框，里面再套一道更细的
 float w1=max(m*.0065,uPx*.7),w2=max(m*.0025,uPx*.5),f1=clamp(.5-(abs(dF)-w1)/aa,0.,1.),f2=clamp(.5-(abs(dF+m*.03)-w2)/aa,0.,1.)*.7;
 vec2 G=grad2(l,uBox.xy-ins,rr);float sh=shine(normalize(vec3(G*clamp(dF/w1,-1.,1.)*.9,1.)),50.),mark=max(f1,f2);
 c=mix(c,gold*sh,f1);c=mix(c,gold*shine(vec3(0.,0.,1.),50.)*.8,f2*(1.-f1));
 // 徽记：罗盘星。两圈细环，一圈刻度，长短两颗四角星，每道芒劈成两个面，一明一暗，转动时明暗对调
 if(r<1.2){float an=atan(p.y,p.x),em=0.;vec3 ec=vec3(0.);
  float ring=max(clamp(.5-(abs(r-1.)-.017)/fe,0.,1.),.8*clamp(.5-(abs(r-.915)-.007)/fe,0.,1.));
  float tk=abs(fract(an/TAU*48.)-.5)*TAU/48.*r,tick=clamp(.5-(tk-.008)/fe,0.,1.)*clamp(.5-(abs(r-.958)-.02)/fe,0.,1.)*(1.-smoothstep(.5,1.2,fe/.016));
  ec=gold*shine(vec3(0.,0.,1.),50.)*.9;em=max(ring,tick*.8);
  for(int s=0;s<2;s++){float tip=s==0?.5:.84,pit=s==0?.15:.2,a0=s==0?PI/4.:0.,a4=mod(an-a0+PI/4.,PI/2.)-PI/4.,ax=an-a4;
   vec2 pf=r*vec2(cos(a4),abs(sin(a4))),ed=vec2(pit*.7071-tip,pit*.7071);float star=clamp(.5-dot(pf-vec2(tip,0.),normalize(vec2(ed.y,-ed.x)))/fe,0.,1.);
   float sd=a4<0.?-1.:1.,seam=clamp(abs(pf.y)/fe,0.,1.);vec3 nl=normalize(vec3(vec2(-sin(ax),cos(ax))*sd*.6+vec2(cos(ax),sin(ax))*.15,1.));
   float fs=shine(nl,24.);ec=mix(ec,gold*(.1+fs*fs*(s==0?.36:.5))*mix(.7,1.,seam),star);em=max(em,star);}
  float hub=clamp(.5-(r-.075)/fe,0.,1.);ec=mix(ec,uDeep*.6+gold*.25*shine(vec3(0.,0.,1.),30.),hub*clamp(.5-(.045-r)/fe,0.,1.));
  ec=mix(ec,gold*shine(normalize(vec3(p/.045*.7,1.)),40.),clamp(.5-(r-.045)/fe,0.,1.));em=max(em,hub);
  c=mix(c,ec,em);mark=max(mark,em);}
 // 亮线：纹路从中心一圈圈亮起来，到 1 全亮
 if(uRun>=0.){float k2=far*1.05-uRun*1.3,wave=exp(-k2*k2/.002)+(k2<0.?(.42+.3*cos(k2*52.)*exp(k2/.2)):0.),on=smoothstep(0.,.05,uRun);
  vec3 lamp=mix(spectral(fract(far*1.7-uRun*1.6)*.84+.08),uHue.rgb*1.2,uHue.a);
  c*=1.-max(uInk*.85,uHue.a*.5)*on*smoothstep(.1,-.25,k2); // 底子沉下去，光的颜色才正
  c+=wave*on*(line*(tint*.4*(1.-uHue.a*.75)+lamp*(.45+.5*uHue.a))+mark*mix(gold,lamp,uHue.a*.4)*.45)+lamp*on*.07*uHue.a*smoothstep(.1,-.3,k2)*(1.-mark)+glow*leak*.5*exp(d/(span*.45));}
 c+=uFlash*(tint*.4+.1);
 float hi=max(c.r,max(c.g,c.b));if(hi>.82)c*=(.82+(1.-exp(-(hi-.82)*2.2))*.18)/hi;
 if(wrong)c=uDeep;
 o=vec4(c*uDim*al,al)*uAlpha+max(halo,0.)*(1.-al);
}`,
  );

  /* 厚度：同样的形状往后错开再画两层，只露出侧面那一线。靠外的半边亮、靠里的半边暗，叠成一摞时一张是一道亮线；
     只画边的卡再在正面那一层补一圈，上面那张没盖严的地方露出来的是它 */
  const side = kit.prog(
    BODY,
    `${METAL}
uniform vec3 uTint;uniform float uBand,uLayer;
void main(){float d=round2(vL,uBox.xy,uRound),aa=fwidth(d),al=clamp(.5-d/aa,0.,1.);if(al<=0.||d<-uBand)discard;
 frame();vec2 G=grad2(vL,uBox.xy,uRound);vec3 n=uLayer>.5?gN*sign(dot(gN,gV)):normalize(gX*G.x+gY*G.y);float s=studio(reflect(-gV,n))+.5*pow(max(1.-abs(dot(n,gV)),0.),3.);
 o=vec4(uTint*(uLayer>.5?.25+.5*s:uLayer>-.25?.34+.9*s:.13+.3*s)*uDim*al,al)*uAlpha;}`,
  );
  const shade = kit.prog(
    BODY,
    `${METAL}
uniform float uBlur;
void main(){float s=clamp(.5-round2(vL,uBox.xy,uRound)/(2.*uBlur),0.,1.);o=vec4(0.,0.,0.,max(0.,s*s*(3.-2.*s)*uAlpha+(hash(gl_FragCoord.xy)-.5)/255.));}`,
  );
  const sizes = (C, h, edge) => {
    const [ih, iw] = [h / 2, (h * C.a) / 2];
    const m = Math.min(iw, ih);
    return { iw, ih, m, rim: m * 0.045 * edge, round: m * 0.1 * edge };
  };
  let cover0 = null;
  /** 画一张卡。place：{ x, y, z, h 画面部分的高, R 三根轴（列）, bend 弯多少 }；
      look：foil 箔有多强（0 就是画本身）、edge 边框、圆角和厚度（0 没有）、run 亮线跑到哪（-1 没有；正面从焦点顺着丝跑到 1 散尽，背面从中心一圈圈亮到 1 全亮）、
      flash、dim、alpha、deep 背面的颜色（不给就用 cover 定的）、tell 背面亮起来的光染上几成稀有度的颜色（run 过半，光还会从四边漏出一圈）、
      only 'edge' 只画侧面那一圈：压在一叠底下的卡，正反面都看不见 */
  const draw = (C, { x = 0, y = 0, z = 0, h, R, bend = 0 }, { foil = 1, edge = 1, run = -1, flash = 0, dim = 1, alpha = 1, deep = (cover0 || C.F).deep, tell = 0, only = '' } = {}) => {
    const T = PACK_TIER[C.tier];
    const { iw, ih, m, rim, round } = sizes(C, h, edge);
    const F = C.F;
    const px = (1 - z / D) / kit.H; // 这么远的地方一个像素多大
    const grow = edge > 0 ? 2 * px : 0;
    const see = R[6] * -x + R[7] * -y + R[8] * (D - z);
    const up = see < 0 ? -1 : 1;
    const thick = m * 0.014 * edge;
    const all = {
      uMesh: [iw + rim + grow, ih + rim + grow, (up * thick) / 2, 0], uBox: [iw + rim, ih + rim, 0, 0], uRound: round, uR: R, uC: [x, y, z], uView: [(2 * kit.H) / kit.W, 2], uD: D, uBend: bend,
      uDim: dim, uAlpha: alpha, uDeep: deep, uRun: run, uFlash: flash, uPx: px,
    }; // prettier-ignore
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(null);
    // 侧面露出来不到三分之一个像素就不画了
    const slip = thick * Math.sqrt(Math.max(0, 1 - (see * see) / (x * x + y * y + (D - z) * (D - z))));
    if (slip > 0.3 * px) {
      side.set({ ...all, uBand: thick * 1.5 + 3 * px, uTint: T.side });
      for (const lift of only === 'edge' ? [-0.5, 0, 0.5] : [-0.5, 0]) {
        side.set({ uMesh: [iw + rim + grow, ih + rim + grow, up * thick * lift, 0], uLayer: lift * 2 });
        gl.drawArrays(gl.TRIANGLES, 0, 24 * 6);
      }
    }
    if (only === 'edge') return;
    if (up < 0) {
      const B = cover0 || F;
      const [a, b] = [(iw + rim) / (ih + rim), B.w / B.h];
      const halo = run >= 0 ? m * 0.5 : 0;
      rear.set({ ...all, uMesh: [iw + rim + grow + halo, ih + rim + grow + halo, (up * thick) / 2, 0], uInk: T.skin[1], uWide: B.wide, uLine: B.line, uHair: B.hair, uSoft: B.soft, uPitch: [B.lines, (B.lines * B.h) / B.w], uFit: a > b ? [1, b / a] : [a / b, 1], uHue: [...T.hue, tell] });
    } else {
      // 画的那一块在卡面上哪里；超出去的是衬底，把画放大到盖得住
      const [cx, cy, cw, ch] = C.crop;
      const out = Math.max(Math.abs(cx - 0.5), Math.abs(cx + cw - 0.5), Math.abs(cy - 0.5), Math.abs(cy + ch - 0.5));
      const K = PACK_FINISH[C.kind];
      const U = {
        ...all, uIn: [iw, ih], uCrop: C.crop, uArt: F.art, uWide: F.wide, uLine: F.line, uHair: F.hair, uSoft: F.soft, uPitch: [F.lines, (F.lines * F.h) / F.w], uFocus: F.focus,
        uPic: out > 0.5 + 1e-6 ? [(((0.5 - cx) / cw) * 2 - 1) * iw, -(((0.5 - cy) / ch) * 2 - 1) * ih, iw / cw, ih / ch] : [0, 0, 1e3, 1e3], uZoom: Math.min(1, 0.46 / out),
        uFoil: foil, uSpan: F.span, uPunch: K.raw ? [0, 1, 1] : F.punch, ...K.set?.(C), uTint: T.tint, uHolo: T.holo, uSkin: T.skin, uInlay: T.inlay, uMark: T.mark, uRank: RANKS.indexOf(C.tier), uPlate: plate(C, { ih, rim }), uPlain: (1 - F.silk) * 0.8,
        uTone: Math.min(1, Math.max(foil, edge * 4, flash * 4, run >= 0 ? Math.min(run / 0.04, (1 - run) / 0.1) : 0)), // 只有画本身时一点都不压
      }; // prettier-ignore
      front(C.kind).set(U);
      gl.drawArrays(gl.TRIANGLES, 0, 24 * 6);
      return K.after?.(C, U, kit); // 浮在卡面前头的东西（流沙的亮粉）接着画
    }
    gl.drawArrays(gl.TRIANGLES, 0, 24 * 6);
  };
  const cooking = {};
  /** 提前把这几种工艺的着色器在后台编好，翻开的那一下才不顿 */
  const ready = (kinds) =>
    Promise.all(
      kinds.map(
        (kind) =>
          (cooking[kind] ||= kit.progSoon(...recipe(kind)).then((made) => {
            fronts[kind] ||= made;
            PACK_FINISH[kind].ready?.(kit);
          })),
      ),
    );
  /** 彩排：光编好还不算，显卡要到头一次真画才把活备齐。每张卡的正面、背面、影子、星芒都在一张谁也看不见的小图上画一遍；一次一张，中间让出去 */
  const rehearse = async (cards) => {
    const T = kit.target(16, 16);
    const facing = (way) => ({ h: 1, R: [way, 0, 0, 0, 1, 0, 0, 0, way] });
    for (const C of cards) {
      await cooking[C.kind];
      await breath();
      aside(() => {
        T.bind();
        shadow(C, facing(1));
        for (const way of [-1, 1]) draw(C, facing(way), { run: 0.5, flash: 0.1 });
        glints(C, facing(1), { run: 0.5, t: 1 });
      });
      gl.flush(); // 原画停着的时候没人催，命令会一直攒着
    }
    T.t.drop();
  };
  const halve = kit.prog(null, `out vec4 o;uniform sampler2D uSrc;void main(){o=texelFetch(uSrc,ivec2(gl_FragCoord.xy),1);}`);
  /** 看过、收起来的画：三张大贴图换成一半大小，显存省下四分之三。放大看时画再补清楚的 */
  const pare = (F) => {
    if (F.pared) return;
    F.pared = true;
    aside(() => {
      for (const k of ['art', 'line', 'hair']) {
        const T = kit.target(Math.max(1, F[k].w >> 1), Math.max(1, F[k].h >> 1), { filter: 'mip' });
        T.bind();
        halve.full({ uSrc: F[k] });
        F[k].drop();
        F[k] = crisp(T.t.mips());
      }
    });
  };
  /** 会动的工艺（流沙）走一步：dt 秒，g 是卡面里往哪边沉 [右, 上]，1 是立着时的重力。返回流得多快 */
  const step = (C, dt, g) => PACK_FINISH[C.kind].step?.(C, dt, g, kit);
  /** 所有卡共用的背面：拿封面那张画的走向当花纹。返回背面的底色 */
  const cover = (F) => (cover0 = F).deep;
  /** 卡片投下的软影子，画在它自己前面。place 同 draw；edge 同 draw 的 */
  const shadow = (C, { x = 0, y = 0, z = 0, h, R, bend = 0 }, { alpha = 0.5, blur = 0.05, dx = 0.01, dy = -0.02, edge = 1 } = {}) => {
    const { iw, ih, rim, round } = sizes(C, h, edge);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(null);
    shade.set({ uMesh: [iw + rim + blur, ih + rim + blur, 0, 0], uBox: [iw + rim, ih + rim, 0, 0], uRound: Math.min(iw, ih, round + blur * 0.5), uR: R, uC: [x + dx, y + dy, z], uView: [(2 * kit.H) / kit.W, 2], uD: D, uBend: bend, uBlur: blur, uAlpha: alpha });
    gl.drawArrays(gl.TRIANGLES, 0, 24 * 6);
  };

  /* 星芒：四个一串顺着丝排开，亮线到了才蹦出来 */
  const STARS = kit.low ? 96 : 160;
  const spark = kit.prog(
    `${PACK_GL}
uniform sampler2D uWide;uniform mat3 uR;uniform vec3 uC;uniform vec4 uCrop;uniform vec2 uView,uIn;uniform float uD,uBend,uRun,uT,uAmount,uAspect,uPx;out vec2 vQ;out vec4 vK;
void main(){int i=gl_VertexID/6,k=gl_VertexID%6;vec2 c=vec2(k==1||k==2||k==4?1.:-1.,k==2||k==4||k==5?1.:-1.);float fi=float(i),an=floor(fi/4.),nth=fi-an*4.;
 gl_Position=vec4(2.,2.,2.,1.);vQ=c;vK=vec4(0.);
 // 一串的头：三处里挑丝最清楚的
 vec2 u0=vec2(.5);float best=-1.;
 for(int s=0;s<3;s++){vec2 u=uCrop.xy+uCrop.zw*(.06+.88*vec2(hash(vec2(an*1.3+.7,float(s)*7.1+.5)),hash(vec2(float(s)*3.7+2.,an*2.1+.3))));float z=textureLod(uWide,u,0.).z+.2*hash(vec2(an,float(s)+5.));if(z>best){best=z;u0=u;}}
 float h1=hash(vec2(fi,5.3)),h2=hash(vec2(8.1,fi)),h3=hash(vec2(fi+.5,fi*.37));
 vec2 u=u0+half2(textureLod(uWide,u0,0.).xy)*vec2(1.,uAspect)*(nth-1.5+(h3-.5)*.6)*.03;vec4 wd=textureLod(uWide,u,0.);
 vec2 in01=(u-uCrop.xy)/uCrop.zw;if(h2>uAmount||min(in01.x,in01.y)<.02||max(in01.x,in01.y)>.98)return;
 // 亮线刚过就蹦出来，转瞬即灭；灭之前闪两下
 float ago=uRun*1.1-wd.w-h1*.03,life=ago<0.?0.:exp(-ago/.07)*(1.-exp(-ago/.006))*(.6+.4*sin(uT*(8.+h1*13.)+h2*TAU))*mix(.45,1.,wd.z)*smoothstep(0.,.04,uRun)*(1.-smoothstep(.9,1.,uRun));
 if(life<.01)return;
 vec2 p=(in01*2.-1.)*uIn*vec2(1.,-1.);float a=p.x*uBend;vec3 l=abs(uBend)<1e-3?vec3(p,0.):vec3(sin(a)/uBend,p.y,(1.-cos(a))/uBend),w=uC+uR*l;
 if(dot(uR*vec3(-sin(a),0.,cos(a)),vec3(0.,0.,uD)-w)<=0.)return;
 float size=uIn.y*mix(.05,.24,h1*h1)*(.6+.4*life);
 vK=vec4(life,h3,(h2-.5)*.5,uPx/size);gl_Position=vec4(w.xy*uView+c*size*uView,0.,1.-w.z/uD);}`,
    `${PACK_GL}
in vec2 vQ;in vec4 vK;out vec4 o;
vec3 bump3(vec3 x,vec3 y){vec3 z=1.-x*x;return clamp(z-y,0.,1.);}
vec3 spectral(float x){const vec3 c1=vec3(3.54585104,2.93225262,2.41593945),x1=vec3(.69549072,.49228336,.27699880),y1=vec3(.02312639,.15225084,.52607955),c2=vec3(3.90307140,3.21182957,3.96587128),x2=vec3(.11748627,.86755042,.66077860),y2=vec3(.84897130,.88445281,.73949448);
 return bump3(c1*(x-x1),y1)+bump3(c2*(x-x2),y2);}
void main(){float cs=cos(vK.z),sn=sin(vK.z);vec2 p=mat2(cs,sn,-sn,cs)*vQ,q=vec2(p.x+p.y,p.x-p.y)*.7071;float r=length(p);
 // 芒再细也不细过一个像素，细不下去的就淡一点
 float w=max(.022,vK.w*.7),k=.022/w,core=exp(-r*r/(.012+w*w))*min(1.,.012/(w*w)+.3);
 float beam=(exp(-abs(p.x)*4.5-p.y*p.y/(w*w))+exp(-abs(p.y)*4.5-p.x*p.x/(w*w)))*k,cross2=(exp(-abs(q.x)*11.-q.y*q.y/(w*w))+exp(-abs(q.y)*11.-q.x*q.x/(w*w)))*k*.45;
 vec3 c=vec3(core*1.3+beam*.85+cross2)+mix(vec3(1.),spectral(vK.y*.9+.05)*1.5,.6)*exp(-r*r*7.)*.16;
 o=vec4(c*vK.x*(1.-smoothstep(.7,1.,max(abs(vQ.x),abs(vQ.y)))),0.);}`,
  );
  /** 亮线经过的地方蹦出来的星芒，画在卡片后面。place、run 同 draw，t 是秒，amount 0..1 是多少 */
  const glints = (C, { x = 0, y = 0, z = 0, h, R, bend = 0 }, { run, t, amount = 1 }) => {
    if (!(run >= 0) || amount <= 0) return;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(null);
    spark.set({ uWide: C.F.wide, uR: R, uC: [x, y, z], uCrop: C.crop, uView: [(2 * kit.H) / kit.W, 2], uIn: [(h * C.a) / 2, h / 2], uD: D, uBend: bend, uRun: run, uT: t, uAmount: amount, uAspect: C.F.w / C.F.h, uPx: (1 - z / D) / kit.H });
    gl.drawArrays(gl.TRIANGLES, 0, STARS * 6);
  };
  return { face, card, cover, pare, draw, ready, rehearse, step, shadow, glints };
};
