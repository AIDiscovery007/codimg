/* 文成画。读到有颜色的词点一下：那个词，也只有那个词，碎成极细的尘埃，一股一股地往纸的上方涌，散成一场小小的沙暴，
   再一片一片落定成那张画；镜头同时从俯视纸面转成正对着画。回去时画从顶上先塌，像雪一样化成尘埃落到纸面，
   贴着纸淌回原来的位置，聚成那个词。尘埃怎么走在 dust.js；这里管文章、画、镜头、时间和手。
   纸面坐标：以「脚」（画正下方、词的上面一点）为原点，x 向右，y 顺着纸往上，z 离开纸面，单位是画布像素 */
codimgStage(async (kit) => {
  const { gl, spec, clamp, ease, mix } = kit;
  const P = kit.pics;

  /* ── 着色器 ── */
  const CAM = `
uniform vec2 uRes,uFoot,uYaw; uniform vec4 uCam; uniform vec3 uNear;
// 纸面坐标 → 屏幕。uCam：俯仰的正弦余弦、镜头多远；uNear：凑近几倍、以哪里为中心
vec4 spot(vec3 p){vec3 q=vec3(p.x,p.y*uCam.y+p.z*uCam.x,p.z*uCam.y-p.y*uCam.x);
 q.xz=vec2(q.x*uYaw.y+q.z*uYaw.x,q.z*uYaw.y-q.x*uYaw.x);
 float w=1.-q.z/uCam.z;vec2 s=(uFoot*w+vec2(q.x,-q.y))*uNear.x+uNear.yz*(1.-uNear.x)*w;
 return vec4((s/uRes*2.-w)*vec2(1.,-1.),0.,w);}`;
  const NOISE = `
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float haze(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.)),f.x),f.y);}`;

  const PAPER = kit.progSoon(
    null,
    `in vec2 v;out vec4 o;uniform vec2 uRes,uFoot,uYaw,uBase;uniform vec4 uCam,uShade;uniform vec3 uNear,uPaper,uHaze,uGlow;uniform float uDpr,uSolid;${NOISE}
float box(float x,float a,float b,float s){return smoothstep(a-s,a+s,x)*(1.-smoothstep(b-s,b+s,x));}
void main(){
 vec2 s=(v*uRes-uNear.yz*(1.-uNear.x))/uNear.x,d=vec2(s.x-uFoot.x,uFoot.y-s.y);float f=uCam.z;
 // 屏幕上这一点往纸上看过去，落在纸的哪里
 vec3 a=vec3(-f*uYaw.x,0.,f*uYaw.y),b=vec3(d.x*uYaw.y+f*uYaw.x,d.y,-f*uYaw.y+d.x*uYaw.x);
 float z=b.y*uCam.x+b.z*uCam.y,w=z<-1e-3*f?-(a.z*uCam.y)/z:1e4;w=min(w,1e4);
 vec3 q=a+b*w;vec2 r=vec2(q.x,q.y*uCam.y-q.z*uCam.x);
 float far=1.-exp(-max(0.,w-1.)*.85);
 vec2 g=(r*vec2(1.,-1.)+uBase)/uDpr;
 float fade=1./(1.+max(0.,w-1.)*6.);
 float tex=((haze(g*.9)-.5)*.5+(haze(g*vec2(.33,.05)+7.)-.5)*.6+(haze(g*.012+3.)-.5)*1.2)*fade;
 float light=dot((v-.5),vec2(-.35,-.65))*.022;
 vec3 c=uPaper*(1.+tex*.016+light);
 if(uShade.w>0.){float y=r.y/uShade.z,m=.05+.16*max(0.,y);
  c*=1.-uSolid*uShade.w*box(r.x/uShade.x,-1.,1.,m*1.6)*box(y,uShade.y,1.,m)*(1.-.45*smoothstep(0.,1.2,y));
  c=mix(c,uGlow,uShade.w*.32*exp(-dot(r/uShade.xx*vec2(.75,1.1),r/uShade.xx*vec2(.75,1.1))*1.6));}
 c=mix(c,uHaze,far);
 o=vec4(c+(hash(v*uRes+.5)-.5)/255.,1.);}`,
  );
  // 平躺在纸上的：整版的字、词底下的颜色、引文的竖线。碎掉的字按「第几份」从纸上消失，uInkOf 记着每一份还剩几成
  const FLAT = kit.progSoon(
    `layout(location=0) in vec4 aBox;layout(location=1) in vec4 aCol;layout(location=2) in vec4 aUV;${CAM}
uniform float uPush;out vec2 vR,vUV,vC;out vec4 vCol;flat out vec2 vHalf;
void main(){vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.,e=aCol.a<0.?vec2(0.):vec2(1.);vec4 B=aBox;if(aCol.a>=0.)B.yw=mix(B.yw,aUV.xy,aUV.z*uPush);
 vR=B.xy+c*(B.zw+e);vC=c*(B.zw+e);vHalf=B.zw;vCol=aCol;vUV=mix(aUV.xy,aUV.zw,vec2(c.x,-c.y)*.5+.5);gl_Position=spot(vec3(vR,0.));}`,
    `in vec2 vR,vUV,vC;in vec4 vCol;flat in vec2 vHalf;out vec4 o;uniform sampler2D uPage,uRank,uInkOf;uniform vec4 uGone;uniform float uDim;
void main(){float far=exp(-max(0.,1./gl_FragCoord.w-1.)*1.5);
 if(vCol.a<0.){
  o=texture(uPage,vUV)*far*uDim;
  vec2 q=(vR-uGone.xy)*uGone.zw;
  if(all(greaterThan(q,vec2(0.)))&&all(lessThan(q,vec2(1.)))){vec2 r=texture(uRank,vec2(q.x,1.-q.y)).rg;o*=mix(1.,texture(uInkOf,vec2(r.r,.5)).r/uDim,step(.5,r.g));}
 }else{vec2 q=abs(vC)-vHalf+2.;float d=length(max(q,0.))-2.;o=vec4(vCol.rgb,1.)*vCol.a*clamp(.5-d,0.,1.)*far;}}`,
  );
  /* 画。uDone 记着画的每一处露出来几成：尘埃落到哪里，哪里才露出来；化的时候反过来 */
  const DONE = kit.progSoon(
    null,
    `in vec2 v;out vec4 o;uniform int uGo;${codimgDust.TIMES}
void main(){vec2 u=vec2(v.x,1.-v.y);float t=uT;
 if(uGo==1){float l=landAt(u);o=vec4(smoothstep(l+.02,l+.55,t));}
 else{float m=meltAt(u);o=vec4(1.-smoothstep(m-.03,m+.16,t));}}`,
  );
  const ART = kit.progSoon(
    `${CAM}uniform vec4 uPic;uniform vec2 uLean;out vec2 v;
void main(){vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1);v=c;float y=uPic.y-c.y*uPic.w;gl_Position=spot(vec3(uPic.x+c.x*uPic.z,y*uLean.y,y*uLean.x));}`,
    `in vec2 v;out vec4 o;uniform sampler2D uArt,uDone;uniform vec2 uRes;uniform vec3 uLens;uniform float uUnit,uSharp,uGrain;uniform int uGo;${NOISE}${codimgDust.TIMES}
void main(){
 vec2 w=v;if(uGo==0)w.y-=sagAt(v,uT);
 vec4 p=w.y<0.?vec4(0.):texture(uArt,w);
 float b=texture(uDone,v).r;
 vec2 g=v*uGrain*vec2(1.,float(textureSize(uArt,0).y)/float(textureSize(uArt,0).x));
 float n=hash(floor(g))*.65+haze(g*.21)*.35;
 float l=uLens.z*smoothstep(1.,.38,length(gl_FragCoord.xy-uLens.xy)/uUnit+(n-.5)*.2);
 b*=1.-l;
 b=mix(smoothstep(n*.72,n*.72+.28,b),1.,uSharp*step(l,0.));
 o=vec4(p.rgb*p.a,p.a)*b;}`,
  );
  // 尘埃落在纸上的影子；和半空里那层看不清颗粒的灰，朝光的一面亮，背光的一面暗
  const SMOKE = kit.progSoon(
    null,
    `in vec2 v;out vec4 o;uniform sampler2D uSrc;uniform vec3 uInk;uniform float uGain,uLit;${codimgDust.LIT}
void main(){vec2 u=vec2(v.x,1.-v.y);vec4 s=texture(uSrc,u);
 if(uLit<.5){float a=1.-exp(-s.a*uGain);o=vec4(uInk*a,a);return;}
 o=vec4(lit(s.rgb/max(s.a,.001),s.a-texture(uSrc,u+vec2(-.035,.03)).a)*s.a,s.a)*uGain;}`,
  );

  /* ── 只要停着的原画 ── */
  const rgb = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
  const sheetCol = rgb(P[0].bg);
  const bright = sheetCol[0] * 0.3 + sheetCol[1] * 0.6 + sheetCol[2] * 0.1;
  const soot = bright > 0.5 ? [0.9, 0.15] : [0, 0.75]; // 灰背光的一面怎么暗，见 codimgDust.LIT
  const wash = sheetCol.map((v) => (bright > 0.5 ? mix(v, 1, 0.35) : v * 0.8));
  const PLAIN = kit.progSoon(
    null,
    `in vec2 v;out vec4 o;uniform sampler2D uArt;uniform vec4 uBox;uniform vec2 uRes;uniform vec3 uPaper;
void main(){vec2 u=(v*uRes-uBox.xy)/uBox.zw;vec4 p=any(lessThan(u,vec2(0.)))||any(greaterThan(u,vec2(1.)))?vec4(0.):textureLod(uArt,u,0.);o=vec4(mix(uPaper,p.rgb,p.a),1.);}`,
  );
  // 浏览器在后台编，文章照常滚
  const [paper, flat, doneAt, art, smoke, plain, dust] = await Promise.all([PAPER, FLAT, DONE, ART, SMOKE, PLAIN, codimgDust(kit, { CAM })]);
  const alone = (T, w = kit.view) => {
    kit.screen();
    gl.disable(gl.BLEND);
    plain.full({ uArt: T, uBox: [w.x, w.y, w.w, w.h], uRes: [kit.W, kit.H], uPaper: sheetCol });
  };
  if (kit.still) {
    document.body.classList.add('still');
    const T = await kit.sheet(0, kit.view.k);
    return { step() {}, paint: () => alone(T), rest() {}, demo: { seconds: 1, run() {} } };
  }

  /* ── 文章 ── */
  const page = codimgSheet; // 文章早就在了（paper.js），这里接着用
  const { root, words } = page;
  await page.ready;
  const ink = getComputedStyle(root).color.match(/[\d.]+/g).slice(0, 3).map((v) => v / 255); // prettier-ignore
  const press = codimgPress(kit, page);

  /* ── 画 ── */
  const GO = 5.7; // 去要几秒：尘埃全部落定，画全露出来
  const HOME = 5.4; // 回要几秒
  const TURN = [0.35, 2.3]; // 镜头什么时候开始转、转多久
  const LEAN = 1.08; // 镜头最后离俯视多少：62 度
  const arts = P.map(() => ({ T: null, k: 0, big: null }));
  let now = 0; // 眼前是第几张画
  const mine = () => {
    const h = kit.H / kit.dpr;
    const w = kit.W / kit.dpr;
    kit.pad = { mine: true, x: Math.max(20, w * 0.05), top: page.safe() + Math.max(16, h * 0.05), bottom: h * (w > h ? 0.27 : 0.31) };
  };
  mine();
  kit.look(0);
  /** 屏幕上差不多大就接着用，手机上地址栏一缩一伸不用重画 */
  const fits = (a, k) => a.T && Math.abs(a.k / k - 1) < (kit.touch ? 0.07 : 0.004);
  const box = (i) => {
    const v = kit.fit(P[i]);
    const a = arts[i];
    if (!a.T || a.T.w === v.w || !fits(a, v.k)) return v;
    return { ...v, x: Math.round(v.x + (v.w - a.T.w) / 2), y: Math.round(v.y + (v.h - a.T.h) / 2), w: a.T.w, h: a.T.h, k: a.k };
  };
  let busy = null;
  let first = -1; // 点名要的
  const urgent = () => {
    if (first >= 0 && !fits(arts[first], kit.fit(P[first]).k)) return first;
    // 先备离眼前近的词
    const mid = innerHeight / 2;
    const list = words.length ? words.map((w) => [w.i, Math.abs(w.el.getBoundingClientRect().top - mid)]).sort((a, b) => a[1] - b[1]).map(([i]) => i) : P.map((_, i) => i); // prettier-ignore
    if (spec.whole !== undefined) list.unshift(spec.whole);
    const keep = [...new Set(list)].slice(0, kit.low ? 5 : 12);
    for (const [i, a] of arts.entries()) if (a.T && !keep.includes(i) && i !== now) a.T = (a.T.drop(), null);
    return keep.find((i) => !fits(arts[i], kit.fit(P[i]).k)) ?? -1;
  };
  const load = () =>
    (busy ||= (async () => {
      for (let i; (i = urgent()) >= 0; ) {
        const { k } = kit.fit(P[i]);
        const a = arts[i];
        const T = await kit.sheet(i, k, { filter: 'mip' });
        a.T?.drop();
        Object.assign(a, { T, k });
        if (mode === 'read') await kit.shut(i);
      }
      busy = null;
      if (mode === 'see') zoom();
    })().catch((e) => {
      busy = null;
      console.error(e);
    }));
  /** 凑近看要更细的一份：看着画的时候才备，走了就扔 */
  let finer = null;
  const zoom = () =>
    (finer ||= (async () => {
      const i = now;
      const a = arts[i];
      const k = Math.min(a.k * 2, kit.maxTex / Math.max(P[i].w, P[i].h), Math.sqrt((kit.low ? 4e6 : 9e6) / P[i].w / P[i].h));
      if (a.big || k < a.k * 1.2) return;
      const big = await kit.sheet(i, k, { filter: 'mip' });
      if (mode === 'see' && now === i) a.big = big;
      else big.drop();
    })()
      .catch((e) => console.error(e))
      .finally(() => (finer = null)));

  /* ── 出发前排好队：哪一点墨是第几份，哪一股带着它去画的哪一块 ── */
  const lay = [0, 1, 2].map(() => kit.buffer(new Float32Array(4), gl.DYNAMIC_DRAW));
  const lays = kit.vao(lay.map((b, i) => [i, b, 4, { div: 1 }]));
  const fill = (b, d) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, d, gl.DYNAMIC_DRAW);
  };
  let flatN = 0;
  let foot = [0, 0]; // 出发时「脚」在屏幕哪里
  let tap = [0, 0]; // 点在哪里（纸面坐标）
  let em = 1; // 正文的字多大，画布像素
  let up = 0; // 文章滚了多少，画布像素
  const S = () => root.scrollTop * kit.dpr;
  const region = () => [up - kit.H * 0.9, up + kit.H * 1.15];
  /** 纸上平躺的东西：第一片是整版的字 */
  const flats = (y0, y1) => {
    const list = page.marks(y0 / kit.dpr, y1 / kit.dpr);
    flatN = list.length + 1;
    const [A, B, C] = [0, 1, 2].map(() => new Float32Array(flatN * 4));
    const put = (i, l, t, r, b, col, uv = [0, 0, 0, 0]) => {
      A.set([(l + r) / 2 - foot[0], foot[1] - ((t + b) / 2 - up), (r - l) / 2, (b - t) / 2], i * 4);
      B.set(col, i * 4);
      C.set(uv, i * 4);
    };
    list.forEach((m, i) => {
      const [l, t, r, b] = [m.x, m.y, m.x + m.w, m.y + m.h].map((v) => v * kit.dpr);
      const full = m.word === word && m.full.map((v) => v * kit.dpr); // 点中的那个词，底下的颜色会涨满
      put(i, l, t, r, b, m.ink ? [...ink, m.ink] : [...rgb(spec.hues[words[m.word].i]), bright > 0.5 ? 0.36 : 0.5], full ? [foot[1] - (full[0] + full[1] / 2 - up), full[1] / 2, 1, 0] : undefined);
    });
    put(list.length, press.x, y0, press.x + press.w, y1, [0, 0, 0, -1], [0, y0 / press.h, 1, y1 / press.h]);
    [A, B, C].forEach((d, i) => fill(lay[i], d));
  };
  const BINS = 256;
  const inkOf = kit.tex(BINS, 1, { format: 'r8', data: new Uint8Array(BINS).fill(255) });
  const inkNow = new Float32Array(BINS).fill(1); // 每一份墨还剩几成
  let rank = null; // 纸上每一处是第几份
  let gone = [0, 0, 1, 1];
  let homes = null;
  let cell = 1; // 一粒管画里多大一块，画布像素
  let few = 1;
  let thick = 1;
  const pad = document.createElement('canvas');
  const pen = pad.getContext('2d', { willReadFrequently: true });
  let crack = [0, 0, 0, 0];
  let puffs = [];
  const outAt = (r) => {
    const f = clamp(r, 0, 0.99999) * puffs.length;
    const p = puffs[Math.floor(f)];
    return p.at + p.long * (f % 1) ** 1.7;
  };
  const crackAt = (r) => Math.min(crack[0] + crack[1] * r, outAt(r) - 0.06);
  const backAt = (r) => crack[2] + crack[3] * r;
  const muster = (word, at) => {
    const D = kit.dpr;
    up = Math.round(S());
    const [y0, y1] = region();
    press.cover(y0, y1);
    const list = page.glyphs(up / D, (up + kit.H) / D);
    const sizes = list.map((g) => g.f.size).sort((p, q) => p - q);
    em = (sizes[sizes.length >> 1] || 18) * D;
    foot = [Math.round(kit.W / 2), Math.round(at[1] - em * 1.25)];
    tap = [at[0] - foot[0], foot[1] - at[1]];
    flats(y0, y1);
    const rnd = kit.rng(spec.seed * 131 + now * 17 + 5);

    const whole = word < 0;
    // 要碎的那些墨点。只照着这些字另画一份来数，旁边的字一点都不沾
    let mine = list.filter((g) => word < 0 || g.word === word);
    if (word === -2 || !mine.length) mine = list.slice(0, 6); // -2：只是悄悄试画一遍
    const box = mine.reduce((b, g) => [Math.min(b[0], g.x), Math.min(b[1], g.y), Math.max(b[2], g.x + g.w), Math.max(b[3], g.y + g.h)], [1e9, 1e9, -1e9, -1e9]);
    const [bx, by] = [Math.floor(box[0] * D) - 1, Math.max(Math.floor(box[1] * D) - 1, up - 8)];
    const [bw, bh] = [Math.ceil(box[2] * D) + 1 - bx, Math.min(Math.ceil(box[3] * D) + 1, up + kit.H + 8) - by];
    [pad.width, pad.height] = [bw, bh];
    page.print(pen, bx / D, by / D, bh / D, D, mine);
    const px = pen.getImageData(0, 0, bw, bh).data;
    // 先后：从点的地方往外，边界揉乱。整封信隔几个像素看一次就够
    const hop = Math.max(1, Math.round(Math.sqrt((bw * bh) / 50000)));
    const [cw, ch] = [Math.ceil(bw / hop), Math.ceil(bh / hop)];
    const wide = Math.max(em * 2, Math.hypot(bw, bh) * 0.5);
    const late = new Float32Array(cw * ch);
    const [sx, sy] = [at[0] - bx, at[1] + up - by];
    const [ox, oy] = [rnd(), rnd()];
    for (let j = 0; j < ch; j++)
      for (let i = 0; i < cw; i++) {
        const [x, y] = [i * hop - sx, j * hop - sy];
        late[j * cw + i] = Math.hypot(x, y) / wide + (dust.noise.look(ox + x / wide / 5, oy + y / wide / 5, 0) - 0.5) * (whole ? 0.7 : 1.5) + (dust.noise.look(oy + x / em / 7, ox + y / em / 7, 1) - 0.5) * (whole ? 0.22 : 0.7) + rnd() * (whole ? 0.04 : 0.12);
      }
    const [lo, hi] = late.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [1e9, -1e9]);
    const DEEP = 4096;
    const bin = (v) => Math.min(DEEP - 1, Math.floor(((v - lo) / (hi - lo + 1e-6)) * DEEP));
    const count = new Uint32Array(DEEP + 1);
    let total = 0;
    const from = (i) => bin(late[Math.floor(Math.floor(i / bw) / hop) * cw + Math.floor((i % bw) / hop)]);
    for (let i = 0; i < bw * bh; i++) if (px[i * 4 + 3] > 20 && px[i * 4 + 3] > rnd() * 230) count[from(i) + 1]++, total++;
    else px[i * 4 + 3] = 0;
    for (let i = 0; i < DEEP; i++) count[i + 1] += count[i];
    const map = new Uint8Array(cw * ch * 2);
    for (let i = 0; i < cw * ch; i++) map.set([total ? (count[bin(late[i])] / total) * 255 : 0, whole ? 255 : 0], i * 2);
    // 词断在两行时，框里还有别的字：只认自己站的那几格，别的字留在纸上
    if (!whole)
      for (const g of mine) {
        const [l, r] = [Math.floor((g.x * D - bx - 1) / hop), Math.ceil(((g.x + g.w) * D - bx + 1) / hop)];
        const [t, b] = [Math.floor((g.y * D - by - 1) / hop), Math.ceil(((g.y + g.h) * D - by + 1) / hop)];
        for (let j = Math.max(0, t); j < Math.min(ch, b); j++) for (let i = Math.max(0, l); i < Math.min(cw, r); i++) map[(j * cw + i) * 2 + 1] = 255;
      }
    rank?.drop();
    rank = kit.tex(cw, ch, { format: 'rg8', data: map });
    gone = [bx - foot[0], foot[1] - (by + ch * hop - up), 1 / (cw * hop), 1 / (ch * hop)];
    const tall = Math.max(1, Math.ceil(total / 1024));
    const spots = new Float32Array(1024 * tall * 2);
    const next = count.slice();
    for (let i = 0; i < bw * bh; i++) if (px[i * 4 + 3]) spots.set([bx + (i % bw) + 0.5 - foot[0], foot[1] - (by + Math.floor(i / bw) + 0.5 - up)], next[from(i)]++ * 2);
    homes?.drop();
    homes = kit.tex(1024, tall, { format: 'rg32f', filter: 'nearest', data: spots });

    // 一股一股地走：每一股带着画里的一块。间隔有长有短，劲头有大有小。
    // 单独一串随机数：上面用掉几个要看字印得多粗，手机和电脑不一样，混着用，同一个 seed 就走不出同一条路
    const luck = kit.rng(spec.seed * 131 + now * 17 + 6);
    const v = fit(now);
    const T = v.h / v.w;
    const K = Math.round(clamp(9 + luck() * 3, 6, codimgDust.MOST));
    const spot = [];
    for (let k = 0; k < K; k++) {
      let [best, far] = [null, -1];
      for (let n = 0; n < 14; n++) {
        const u = [0.06 + 0.88 * luck(), 0.06 + 0.88 * luck()];
        const d = Math.min(9, ...spot.map((s) => Math.hypot(s[0] - u[0], (s[1] - u[1]) * T)));
        if (d > far) [best, far] = [u, d];
      }
      spot.push(best);
    }
    const [ex, ey] = spec.focus[now];
    spot.sort((a, b) => Math.hypot(a[0] - ex, (a[1] - ey) * T) - Math.hypot(b[0] - ex, (b[1] - ey) * T) + (luck() - 0.5) * 0.5);
    let clock = 0.5;
    puffs = spot.map((u, k) => {
      const at = clock;
      clock += (k % 3 === 2 ? 0.34 : 0.1) + 0.16 * luck();
      return { u, at, long: 0.45 + 0.55 * luck(), power: 0.5 + luck() };
    });
    const end = puffs[K - 1].at;
    for (const p of puffs) p.at = 0.5 + ((p.at - 0.5) / (end - 0.5)) * 1.55;
    crack = whole ? [0.05, 1.2, 3.3, 1.7] : [0.04, 0.3, 3.85, 0.9];
    const W = v.w;
    const bend = puffs.flatMap((p, k) => {
      const side = (k % 2 ? 1 : -1) * (0.04 + 0.22 * luck());
      const out = 0.04 + 0.2 * luck(); // 离开纸面，朝人这边鼓出来
      const high = (p.power - 0.9) * 0.24 * v.h; // 有的冲过头再落回来，有的使不上劲
      return [side * W, high * Math.cos(LEAN), high * Math.sin(LEAN) + out * W, (luck() < 0.25 ? -1 : 1) * (1.2 + 1.6 * luck())];
    });
    const most = kit.low ? 240000 : 420000;
    const n0 = clamp((v.w * v.h) / 2.4, 90000, most) * (kit.q < 0.7 ? 0.6 : 1);
    const cols = Math.max(8, Math.round(Math.sqrt((n0 * v.w) / v.h)));
    const rows = Math.max(8, Math.round(n0 / cols));
    cell = Math.sqrt((v.w * v.h) / (cols * rows));
    few = Math.min(1, (total * 5) / (cols * rows)); // 还在字里的时候只露这么多，不然一笔一划都糊住
    thick = 1 - 0.1 ** (total / (cols * rows * few)); // 叠在一起正好是墨的浓淡
    dust.ready({
      count: cols * rows,
      cols,
      rows,
      pic: standing(v),
      lean: [Math.sin(LEAN), Math.cos(LEAN)],
      eye: spec.focus[now],
      em,
      tall: T,
      crack,
      homes: total,
      home: homes,
      art: arts[now].T,
      open: P[now].open,
      lod: lodOf(v),
      seed: spec.seed * 31 + now,
      puff: puffs.flatMap((p) => [...p.u, p.at, p.long]).concat(Array((codimgDust.MOST - K) * 4).fill(0)),
      bend: bend.concat(Array((codimgDust.MOST - K) * 4).fill(0)),
      k: K,
      whole,
    });
    inkNow.fill(1);
    clear = true;
  };

  /* ── 时间 ── */
  let mode = 'read'; // read 在读，go 去，see 看画，home 回
  let T = 0; // 去走到第几秒
  let U = 0; // 回走到第几秒
  let began = 0; // 哪一刻点的
  let word = -1;
  let turn = 0; // 镜头转了几成
  let clear = true; // 画的遮罩要从空的开始
  let late = false; // 遮罩还差最后一下
  let hand = 0; // 落回纸上以后，画布还陪着网页文字画几秒
  let lens = 0; // 凑近看
  let lensOn = false;
  let stir = 0; // 手指底下的尘埃转过去多少
  let eye = [0, 0];
  let calm = 1;
  let photo = null; // 存图时另画的一份
  let shade = null; // 怕晕的人：不飞，两样东西淡进淡出
  let by = false; // 用键盘点的，回来时焦点放回那个词上
  const smooth = (a, b, x) => ((t) => t * t * (3 - 2 * t))(clamp((x - a) / (b - a)));
  /** 网页文字露几成。画布接手时画着一样的字，两边叠着换过去：手机屏幕比画布细，直接换看得出一下变软 */
  const SWAP = 0.16;
  const bare = (v) => {
    root.style.opacity = v < 1 ? v : '';
    root.classList.toggle('off', v <= 0);
  };
  const fit = (i) => box(i);
  /** 一粒尘埃盖住画里多大一块：取颜色时看哪一层缩小图 */
  const lodOf = (v) => Math.max(0, Math.log2(cell / (v.w / (arts[now].T?.w || v.w))));
  /** 画的脚在屏幕哪里 */
  const end = (v) => [Math.round(kit.W / 2), Math.round(v.y + v.h + em * 0.95)];
  const standing = (v) => (([x, y]) => [v.x - x, y - v.y, v.w, v.h])(end(v));
  const ready = () => !!arts[now].T && fits(arts[now], kit.fit(P[now]).k);
  const wake = () => {
    kit.wake();
    kit.hint('');
  };
  /** 点了第 k 个词（-1：整封信），点在屏幕的 x y（css 像素） */
  const launch = (k, x, y) => {
    if (mode !== 'read') return;
    getSelection()?.removeAllRanges?.();
    word = k;
    now = first = k < 0 ? spec.whole : words[k].i;
    kit.look(now);
    if (k >= 0) {
      const rs = [...words[k].el.getClientRects()];
      const r = rs.find((r) => x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4) || rs[0];
      x ??= (r.left + r.right) / 2;
      y = (r.top + r.bottom) / 2;
      if (x < r.left || x > r.right) x = (r.left + r.right) / 2;
    }
    x ??= innerWidth / 2;
    y ??= innerHeight * 0.48;
    go = [x * kit.dpr, y * kit.dpr];
    load();
    begin();
  };
  let go = [0, 0];
  const begin = () => {
    kit.hint('');
    root.scrollTop = Math.round(root.scrollTop);
    muster(word, go);
    mode = 'go';
    [T, U, turn, hand, lens, calm, since] = [0, 0, 0, 0, 0, 1, 9];
    began = kit.time;
    cue();
    if (kit.calm) {
      T = GO;
      inkNow.fill(0);
      shade = { v: 0, to: 1 };
    }
  };
  /** 往回走，或者走到一半又反悔。尘埃不倒着放：从现在的地方往下落，或者重新被卷起来 */
  const back = () => {
    kit.main('');
    kit.hint('');
    lensOn = false;
    if (kit.calm) return void (shade = { v: shade?.v ?? 1, to: 0 });
    const was = posed();
    if (mode === 'see') [mode, U, clear] = ['home', 0, true]; // 画已经全露出来了：遮罩从满的开始，中间漏画几帧也不缺一块
    else if (mode === 'go') [mode, U] = ['home', mix(3.3, 0, smooth(0.5, 3.4, T))];
    else if (mode === 'home') [mode, T] = ['go', mix(2.7, 0.3, smooth(0.2, 3.6, U))];
    [glide, since] = [pose().map((v, i) => was[i] - v), 0];
    cue();
  };
  const arrive = () => {
    mode = 'see';
    first = -1;
    kit.main(kit.t('back'), () => (hands(), back()));
    if (!seen.has(now)) kit.sound.whole(now);
    if (!seen.size && kit.ui) {
      document.getElementById('hint').classList.add('low'); // 横着的手机上，画的下边紧挨着这句话，别盖住
      kit.hint(kit.t('see'), 5);
    }
    seen.add(now);
    if (spec.once) (solo = -1), kit.tell('done'); // 只放一遍的，停在画上
    load();
  };
  const seen = new Set();
  const landed = () => {
    mode = 'read';
    arts[now].big?.drop();
    arts[now].big = null;
    if (!finer) kit.shut(now);
    first = -1;
    hand = SWAP;
    inkNow.fill(1);
    kit.main('');
    if (by) (word < 0 ? page.sheet : words[word].el).focus({ preventScroll: true });
    by = false;
    load();
  };

  root.addEventListener('scroll', () => (kit.idle = 0), { passive: true });
  root.addEventListener('pointerdown', () => kit.wake());
  root.addEventListener('click', (e) => {
    const el = e.target.closest?.('a');
    if (el?.classList.contains('out')) return;
    const k = words.findIndex((w) => w.el === el);
    if (k < 0 && (spec.whole === undefined || String(getSelection() || ''))) return;
    wake();
    by = !e.detail;
    launch(k, e.detail ? e.clientX : undefined, e.detail ? e.clientY : undefined);
  });
  if (spec.whole !== undefined) {
    root.classList.add('whole');
    page.sheet.tabIndex = 0;
    page.sheet.setAttribute('aria-label', kit.t('whole'));
  }
  root.addEventListener('keydown', (e) => {
    const k = words.findIndex((w) => w.el === e.target);
    if ((k < 0 && e.target !== page.sheet) || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    e.stopPropagation();
    wake();
    by = true;
    launch(k);
  });

  /* ── 声音：只有沙和风，跟着空中有多少尘埃走；画自己的声音等它成形了再出来 ── */
  const tape = spec.sounds?.show || {};
  const beds = new Map(); // 各种底声这会儿多响。画自己也可能用了大风：取响的那个，不来回抢
  const bed = (ref, v) => ref && beds.set(ref[0], Math.max(beds.get(ref[0]) || 0, v * ref[1]));
  let cues = []; // 还没响的几声：[第几秒, 哪段录音, 怎么放]
  const cue = () => {
    const { dice } = kit.sound;
    const pan = clamp((go[0] / kit.W - 0.5) * 1.3, -0.7, 0.7);
    cues =
      mode === 'go'
        ? [
            [0.05, tape.pour, { gain: 0.95, rate: 1.25, pan, dur: 0.6 }],
            ...puffs.map((p) => [p.at - 0.05, tape.pour, { gain: 0.4 * p.power, rate: 0.85 + 0.5 * dice(), rise: 0.2, pan: (p.u[0] - 0.5) * 1.4, dur: 0.6 + p.long }]),
            ...puffs.filter((p) => p.power > 1.1).map((p) => [p.at, tape.gust, { gain: 0.3 * p.power, rate: 0.72 + 0.4 * dice(), low: 2400, pan: (p.u[0] - 0.5) * 1.3 }]),
          ]
        : [
            [0.3, tape.pour, { gain: 0.8, rate: 0.82, rise: 0.7, pan: -0.3 }],
            [1.35, tape.pour, { gain: 1.1, rate: 0.95, rise: 0.3, pan: 0.3 }],
          ];
    const t = mode === 'go' ? T : U;
    cues = cues.filter((c) => c[0] >= t).sort((p, q) => p[0] - q[0]);
  };
  const hear = () => {
    const [go_, home] = [mode === 'go', mode === 'home'];
    const t = go_ ? T : U;
    while ((go_ || home) && cues.length && cues[0][0] <= t) {
      const [, ref, o] = cues.shift();
      kit.sound.shot(ref, o);
    }
    // 去：一股股叠起来，搅成一团，再一点点落定。回：塌下来一阵，落在纸上，再细细地淌回去
    const gush = go_ ? puffs.reduce((s, p) => s + p.power * smooth(p.at - 0.1, p.at + 0.3, t) * (1 - smooth(p.at + p.long, p.at + p.long + 1.6, t)), 0) / puffs.length : 0;
    bed(tape.flow, go_ ? 2.4 * gush + 1.2 * smooth(1.6, 3, t) * (1 - smooth(3.4, 5.2, t)) : home ? 1.5 * smooth(0.25, 1.3, t) * (1 - smooth(1.9, 3.3, t)) + 0.7 * smooth(crack[2] - 0.7, crack[2] + 0.2, t) * (1 - smooth(crack[2] + crack[3] - 0.3, HOME - 0.05, t)) : 0.6 * ease(lens));
    bed(tape.storm, go_ ? 0.5 * smooth(0.6, 1.8, t) * (1 - smooth(2.6, 4.7, t)) : home ? 0.25 * smooth(0.3, 1.2, t) * (1 - smooth(1.6, 3, t)) : 0);
    for (const [i, p] of (spec.sounds?.pics || []).entries()) for (const b of p.bed) bed(b, i !== now ? 0 : mode === 'see' ? 1 : go_ ? ease((t - 4.2) / 2) : home ? 1 - ease(t / 1.8) : 0);
    for (const [id, v] of beds) kit.sound.bed('@' + id, v), beds.set(id, 0);
  };

  /* ── 画一帧 ── */
  const veil = kit.target(8, 8, { format: 'rgba8' });
  const done_ = kit.target(8, 8, { format: 'r8' });
  const none = kit.tex(1, 1, { data: new Uint8Array([0, 0, 0, 0]) });
  const solid = kit.tex(1, 1, { data: new Uint8Array([255, 255, 255, 255]) }); // 画还没描好时先顶替：尘埃要去的地方是透明的，就不露面
  /** 镜头这时候该是什么样：凑近几成、偏过去多少、画的影子几成 */
  const pose = () => {
    const [go_, home] = [mode === 'go', mode === 'home'];
    return [
      word < 0 ? 0 : go_ ? smooth(SWAP, 0.7, T) * (1 - smooth(0.75, 2.3, T)) : home ? smooth(3.2, 4.2, U) * (1 - smooth(4.55, HOME - 0.05, U)) : 0, // 刚碎的时候凑近那个词，聚回去的时候再凑近一次
      (home ? -0.07 : 0.11) * Math.sin(Math.PI * ease(turn)) * (tap[0] > 0 ? -1 : 1),
      ease(turn) * (go_ ? smooth(3.2, 5.4, T) : home ? 1 - smooth(0.2, 1.9, U) : 1),
    ];
  };
  let glide = [0, 0, 0]; // 半路掉头，两头接不上的那一点，慢慢匀掉
  let since = 9;
  const posed = () => pose().map((v, i) => v + glide[i] * (1 - smooth(0, 0.9, since)));
  const view = () => {
    const v = fit(now);
    const e = ease(turn);
    const [ex, ey] = end(v);
    const [fx, fy] = [mix(foot[0], ex, e), mix(foot[1], ey, e)];
    const th = LEAN * e;
    const [push, yaw, under] = posed();
    const z = (1 - 0.06 * Math.sin(Math.PI * e)) * (1 + 0.55 * push) * (1 + 0.9 * ease(lens));
    const near = lens > 0 ? eye : [fx + tap[0] * push, fy - tap[1] * Math.cos(th) * push];
    return { v, e, under, cam: { uRes: [kit.W, kit.H], uFoot: [fx, fy], uYaw: [Math.sin(yaw), Math.cos(yaw)], uCam: [Math.sin(th), Math.cos(th), kit.H * 1.5, 0], uNear: [z, ...near] } };
  };
  const lensR = () => Math.min(170 * kit.dpr, kit.W * 0.42);
  const paint = () => {
    if (!kit.pad.mine) return photo && alone(photo);
    const read = mode === 'read';
    const text = !read || hand > 0 || kit.filming; // 字由画布画
    const { v, e, under, cam } = view();
    const go_ = mode === 'go' || mode === 'see';
    const t = go_ ? (mode === 'see' ? GO : T) : U;
    const a = arts[now];
    const some = !read && a.T;
    const pic = { uPic: standing(v), uLean: [Math.sin(LEAN), Math.cos(LEAN)] };
    const dusty = !read && !kit.calm; // 画还没描好，字也照样先碎着等。怕晕的人：没有尘埃，只淡进淡出
    const flying = dusty && (mode !== 'see' || lens > 0);
    if (some && (mode !== 'see' || late || clear)) {
      late = mode !== 'see';
      const h = Math.min(640, Math.round((220 * v.h) / v.w));
      const same = done_.w === 220 && done_.h === h;
      done_.size(220, h).bind();
      if (clear || !same) {
        gl.clearColor(mode === 'home' ? 1 : 0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        clear = false;
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.blendEquation(go_ ? gl.MAX : gl.MIN);
      doneAt.full({ ...dust.times, uT: t, uGo: go_ ? 1 : 0 });
      gl.blendEquation(gl.FUNC_ADD);
    }
    const lod = lodOf(v);
    const look = { t, go: go_, art: a.T || solid, ink, lod, soot };
    let [soft, mist] = [null, null];
    if (flying) {
      const q = 4 * Math.max(1, kit.dpr * 0.75);
      const [w, h] = [Math.ceil(kit.W / q), Math.ceil(kit.H / q)];
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.clearColor(0, 0, 0, 0);
      veil.size(w, h).bind();
      gl.clear(gl.COLOR_BUFFER_BIT);
      dust.shade(cam, { ...look, part: 5, dot: 3, weight: 0.05 });
      soft = kit.soften(veil, w, h, 2, 'shadow');
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      veil.bind();
      gl.clear(gl.COLOR_BUFFER_BIT);
      dust.shade(cam, { ...look, part: 3, dot: 3, weight: 0.07, air: true });
      mist = kit.soften(veil, w, h, 2, 'mist');
    }
    kit.screen();
    gl.disable(gl.BLEND);
    paper.full({
      ...cam,
      uBase: foot,
      uDpr: kit.dpr,
      uPaper: sheetCol,
      uHaze: wash,
      uGlow: rgb(spec.hues[now]).map((c, i) => mix(c, sheetCol[i], 0.35)),
      uShade: [v.w / 2, 0.03, v.h * 0.82, read ? 0 : under * 0.2],
      uSolid: P[now].open ? 0 : 1, // 透明底的画，影子不是方的
    });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (text && flatN && press.T) {
      for (let i = 0; i < BINS; i++) inkRow[i] = inkNow[i] * 255;
      inkOf.put(inkRow, 0, 0, BINS, 1);
      const push = read ? 0 : mode === 'home' ? 1 - smooth(HOME - 0.6, HOME, U) : ease((T - SWAP) / 0.32);
      flat.set({ ...cam, uPage: press.T, uRank: rank || none, uInkOf: inkOf, uGone: read ? [0, 0, 0, 0] : gone, uPush: push, uDim: mix(1, 0.62, e) });
      gl.bindVertexArray(lays);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, flatN);
      gl.bindVertexArray(null);
    }
    if (soft) smoke.full({ uSrc: soft, uInk: sheetCol.map((c) => c * 0.25), uGain: 0.5, uLit: 0 });
    if (mist) smoke.full({ uSrc: mist, uInk: ink, uGain: 0.55, uLit: 1, uSoot: soot }); // 灰垫在画后面：蒙在前头，没化的地方会比边上的尘埃淡一块
    if (some) {
      art.set({ ...cam, ...dust.times, ...pic, uT: t, uGo: go_ ? 1 : 0, uArt: lens > 0 && a.big ? a.big : a.T, uDone: done_, uLens: [eye[0], kit.H - eye[1], ease(lens)], uUnit: lensR(), uSharp: mode === 'see' ? 1 : 0, uGrain: v.w / Math.max(1, cell) });
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    if (dusty) {
      dust.draw(cam, { ...look, tint: rgb(spec.hues[now]), cell, few, thick, mist: mist || none, shut: 0.011, hold: [eye[0], kit.H - eye[1], ease(lens), stir], unit: lensR(), idle: !flying });
    }
    gl.disable(gl.BLEND);
  };
  const inkRow = new Uint8Array(BINS);
  /** 尘埃和墨往前走一小步 */
  const drift = (dt) => {
    const go_ = mode === 'go';
    if (mode === 'see') return dust.step({ go: true, t: GO, dt, few: true });
    dust.step({ go: go_, t: go_ ? T : U, dt });
    for (let i = 0; i < BINS; i++) {
      const r = (i + 0.5) / BINS;
      if (go_ && T >= crackAt(r)) inkNow[i] = Math.max(0, inkNow[i] - dt / 0.12);
      if (!go_ && U >= backAt(r)) inkNow[i] = Math.min(1, inkNow[i] + dt / 0.22);
    }
  };

  /** 窗口一变，字和画都挪了地方：重新排一遍队，再快进到刚才那一刻 */
  const replay = () => {
    muster(word, go);
    if (kit.calm) return void inkNow.fill(0);
    const run = (go_, to, n) => {
      for (let i = 1; i <= n; i++) dust.step({ go: go_, t: (to * i) / n, dt: to / n });
    };
    if (mode === 'go') run(true, T, Math.ceil(T * 9));
    else {
      dust.step({ go: true, t: GO, dt: 0 });
      dust.step({ go: true, t: GO, dt: 0 });
      if (mode === 'home') run(false, U, Math.ceil(U * 9));
    }
    for (let i = 0; i < BINS; i++) {
      const r = (i + 0.5) / BINS;
      inkNow[i] = mode === 'go' ? +(T < crackAt(r)) : mode === 'home' ? +(U >= backAt(r)) : 0;
    }
  };

  /** 显卡头一次画一样东西要停一下，正好会赶上字刚碎开那一刻。趁人还在读，悄悄把飞到半路的一帧画一遍，马上盖回原样 */
  let warm = false;
  const rehearse = () => {
    const i = arts.findIndex((a) => a.T);
    if (i < 0) return;
    warm = true;
    const was = [now, foot, tap];
    now = i;
    muster(-2, [kit.W / 2, kit.H / 2]);
    [mode, T, turn] = ['go', 2.5, 0.8];
    drift(0.02);
    paint();
    [mode, T, turn] = ['read', 0, 0];
    [now, foot, tap] = was;
    paint();
  };

  /* ── 自动演示：读，滚到词，点，看画，凑近，回来；最多三张 ── */
  const stops = [];
  for (const [k, w] of words.entries()) if (stops.length < 3 && !stops.some((s) => words[s].i === w.i)) stops.push(k);
  if (!stops.length) stops.push(-1);
  const pace = spec.pace;
  const script = [];
  let clock = 1;
  for (const [n, k] of stops.entries()) {
    const s = { k, roll: clock, tap: clock + (k < 0 ? 0.6 : 1.7) };
    s.look = s.tap + GO / pace + 1.3;
    s.back = s.look + (n ? 0.6 : 2.9);
    clock = s.back + HOME / pace + 0.7;
    script.push(s);
  }
  /** 演到第 t 秒该做什么。close：要不要按住凑近看一眼 */
  const act = (t, close) => {
    for (const s of script) {
      if (t < s.roll || s.done) continue;
      if (s.k >= 0 && t < s.tap) {
        if (s.from === undefined) {
          s.from = root.scrollTop;
          const r = words[s.k].el.getBoundingClientRect();
          s.to = clamp(s.from + r.top - innerHeight * 0.6, 0, root.scrollHeight - innerHeight);
        }
        root.scrollTop = mix(s.from, s.to, ease((t - s.roll) / 1.35));
      } else if (!s.went) {
        s.went = true;
        launch(s.k);
      } else if (close && t >= s.look && t < s.back) {
        const [ex, ey] = spec.focus[now];
        if (s === script[0] && t < s.back - 0.6) {
          const q = ease((t - s.look) / 2.2);
          kit.fake((ex + (q - 0.5) * 0.16) * P[now].w, (ey + 0.05 * Math.sin(q * 3)) * P[now].h, true);
        } else if (kit.at.down) kit.fake(kit.at.x, kit.at.y, false);
      } else if (t >= s.back) {
        s.done = true;
        if (kit.at.down) kit.fake(kit.at.x, kit.at.y, false);
        back();
      }
      break;
    }
  };
  const fresh = () => {
    for (const s of script) (s.done = s.went = false), (s.from = undefined);
  };
  const demo = {
    seconds: Math.round(clock * 10) / 10,
    look: [script[0].tap + 1.9 / pace, script[0].tap + 3.5 / pace, script[0].tap + GO / pace + 0.2],
    run: (t) => act(t, true),
  };

  /** 手机一转，行全变了：正在读的那一段、点中的那个词，还留在眼前 */
  let spot = null;
  const hold = () => {
    const el = words[word]?.el && mode !== 'read' ? words[word].el : document.elementFromPoint(innerWidth / 2, innerHeight * 0.4)?.closest('#read article>*');
    if (!el) return;
    const r = el.getBoundingClientRect();
    spot = { el, k: clamp((innerHeight * 0.4 - r.top) / r.height) };
  };
  const keep = () => {
    if (mode !== 'read' && word >= 0) spot = { el: words[word].el, k: 0 };
    if (!spot) return;
    const r = spot.el.getBoundingClientRect();
    root.scrollTop = Math.round(root.scrollTop + r.top + r.height * spot.k - innerHeight * (mode === 'read' ? 0.4 : 0.6));
    if (mode === 'read') return;
    const q = spot.el.getBoundingClientRect();
    go = word < 0 ? [kit.W / 2, kit.H * 0.48] : [((q.left + q.right) / 2) * kit.dpr, ((q.top + q.bottom) / 2) * kit.dpr];
  };
  page.reflow();
  press.size();
  load(); // 不等画备好：先读着，点早了，字就先碎着等
  const AUTO = spec.auto || (spec.ui === false ? 5 : 0); // 大屏上没人点，自己演
  let solo = -1; // 自己演到第几秒
  const hands = () => (solo = -1); // 有人动手了，后面不再替他点、替他回
  for (const e of ['pointerdown', 'wheel', 'touchstart', 'keydown']) root.addEventListener(e, hands, { passive: true });
  let begun = false;
  let soon = 0;
  let roll = 0; // 用滚轮、手指往下滑：想接着读
  let from = null;

  return {
    demo,
    rest() {
      mode = 'read';
      [T, U, turn, lens, hand, shade] = [0, 0, 0, 0, 0, null];
      lensOn = false;
      kit.at.down = false;
      bare(1);
      kit.cv.style.opacity = '';
      if (begun) root.scrollTop = 0; // 刚打开时别动：等画的工夫，人可能已经往下读了
      begun = true;
      kit.main('');
      fresh();
      solo = -1;
      seen.clear();
      kit.hint(kit.t(spec.whole === undefined ? 'hint' : 'whole'), 7);
    },
    step(dt) {
      if (solo >= 0) {
        act((solo += dt), false);
        if (solo > demo.seconds) (solo = -1), (kit.idle = 0);
      }
      // 一格一格出片的时候，网页自己的动画也跟着这只钟走
      if (kit.manual) for (const a of root.getAnimations({ subtree: true })) a.pause(), (a.currentTime = a.transitionProperty ? 1e4 : kit.time * 1000);
      if (shade) {
        shade.v = clamp(shade.v + (shade.to ? 1 : -1) * dt * 2.6);
        bare(1 - ease(shade.v));
        kit.cv.style.opacity = ease(shade.v);
        kit.sound.scene(ease(shade.v), now);
        root.style.pointerEvents = shade.to ? 'none' : '';
        if (shade.to && shade.v >= 1 && mode === 'go' && arts[now].T) arrive();
        if (!shade.to && shade.v <= 0) {
          shade = null;
          kit.cv.style.opacity = '';
          T = 0;
          landed();
        }
        return;
      }
      if (mode === 'read') {
        hand = Math.max(0, hand - dt);
        bare(1 - hand / SWAP);
        // 趁人在读，把附近的字和画备好；录像只录得到画布，这时候字一直由画布画
        const all = kit.manual || kit.filming;
        if (kit.idle > 0.12 || all || hand) {
          up = Math.round(S());
          const [y0, y1] = region();
          const rest = press.cover(y0, y1, all ? 99 : 1);
          if (kit.filming || hand) (word = -1), (foot = [Math.round(kit.W / 2), Math.round(kit.H * 0.6)]), flats(y0, y1);
          if (!rest) {
            if (kit.time > soon) (soon = kit.time + 0.4), hold();
            if (!warm && !kit.manual && !hand && kit.idle > 0.5) rehearse();
          }
        }
        // 只放一遍的也等人停下来：他可能正读着
        if (AUTO && solo < 0 && kit.due(AUTO, AUTO) && kit.idle > AUTO) (solo = 0), fresh();
        return;
      }
      const d = dt * pace;
      since += dt;
      // 镜头：去的时候跟着尘埃抬起来，回的时候等尘埃落了再低头
      const lift = mode === 'go' ? (T > TURN[0] ? 1 : 0) : mode === 'home' ? (U > 1.7 ? -1 : 0) : 0;
      turn = clamp(turn + (lift * d) / (lift > 0 ? TURN[1] : 2.6));
      if (mode === 'go') {
        // 画还没备好：字先碎着等
        if (T < 0.44 || arts[now].T) T += d;
        drift(d);
        if (T >= GO) (T = GO), arrive();
      } else if (mode === 'home') {
        U += d;
        drift(d);
        if (U >= HOME) (U = HOME), landed();
      }
      if (mode !== 'read') bare(mode === 'go' && turn === 0 ? 1 - T / SWAP : 0);
      if (mode === 'see') {
        drift(dt * calm);
        lens = clamp(lens + (lensOn ? dt / 0.7 : -dt / 0.55));
        stir = lensOn ? stir + dt * 1.1 : stir * Math.exp(-dt * 5);
        calm = mix(calm, kit.idle > 24 ? 0 : 1, 1 - Math.exp(-dt * 1.2));
        if (AUTO && !spec.once && solo < 0 && kit.idle > 8) back();
      } else lens = Math.max(0, lens - dt / 0.4);
      hear();
    },
    paint,
    press(p) {
      hands();
      from = [p.px, p.py];
    },
    move(p) {
      if (mode !== 'see') return;
      if (p.down && p.held > 0.22) lensOn = true;
      if (lensOn || lens > 0) eye = lens > 0.02 ? [mix(eye[0], p.px, 0.35), mix(eye[1], p.py, 0.35)] : [p.px, p.py];
      else if (p.down && from && Math.abs(p.py - from[1]) > 46 * kit.dpr) (from = null), back();
    },
    release() {
      const held = lensOn;
      lensOn = false;
      from = null;
      if (!held && !(mode === 'go' && kit.time - began < 0.5)) back(); // 连点两下的，第二下不算
    },
    wheel(d) {
      hands();
      roll = kit.idle > 0.4 ? 0 : roll + d;
      if (mode === 'see' && Math.abs(roll) > 60) (roll = 0), back();
    },
    key(k) {
      if (k !== 'Escape' && k !== 'ArrowLeft' && k !== 'Backspace') return false;
      if (mode === 'read') return false;
      hands();
      if (mode !== 'home') back(); // 已经在往回走的，不掉头
      return true;
    },
    async size(last) {
      if (!kit.pad.mine) {
        // 存图：只要画，按要存的大小另画一份，存完就扔
        if (last) photo = await kit.sheet(now, kit.view.k);
        return;
      }
      photo?.drop();
      photo = null;
      mine();
      kit.look(now);
      page.reflow();
      keep();
      if (!last) return;
      press.size();
      const l = load();
      if (mode !== 'read') replay();
      await l;
    },
    quiet: () => !shade && ((mode === 'read' && !hand && !kit.filming) || (mode === 'see' && lens <= 0 && !lensOn && calm < 0.01)),
    waiting: () => busy,
    shown: () => P[now],
    state: () => ({ mode, T, U, turn, now, dust: dust.n, ready: ready(), hand }),
  };
});
