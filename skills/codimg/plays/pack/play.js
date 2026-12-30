/* 开卡。整场戏只有几个数：走到哪一步 mode、这一步走了多久 since、撕到哪 tear、翻到第几张 top、谁在前面 held。
   包上盖着封面（盲盒，默认）：一打开就是没拆的包，从包、台面到卡背，没有一处取自里面的画；包上印着画（cover 写了 "画"）：一打开是第一张画，它自己裹成包。
   每张卡是一组弹簧（位置、远近、三个角度、明暗），每一步只给它们定目标，所以半路换目标、连点、改窗口都接得上。
   画多了分成几包：P 是手上这包，cards、N、L 是它的卡、张数、摆放；别的包躺在拆包台上，拿起哪包就换成哪包。
   一帧：垫子 → 台上的包和看过的卡 → 手上的包和卡，都画到离屏图上，亮处柔化后加回来。
   卡怎么闪在 foil.js，包怎么裹在 wrap.js，红包怎么折、怎么掀在 envelope.js，垫子和影子在 mat.js，声音在 voice.js；世界单位和镜头的约定写在 foil.js 开头 */
codimgStage(async (kit) => {
  const { gl, spec, clamp, mix, ease, at } = kit;
  const D = 2.6;
  const NEAR = 0.585; // 拿到面前的卡离人多近：看着大三成
  const RUN = 1.7; // 星卡翻开后，亮线跑遍全身要几秒
  const foil = packFoil(kit, { D });
  const wrap = packWrap(kit, { D, seed: spec.seed });
  const envelope = spec.packs.some((p) => p.cover?.kind === 'envelope') && packEnvelope(kit, { D, seed: spec.seed, sky: wrap.sky });
  /** 这一包是锡纸的还是红包 */
  const shell = (p) => (p.cover?.kind === 'envelope' ? envelope : wrap);
  const mat = packMat(kit, { D, shade: foil.shadow });
  const cover = packCover(kit);
  const hear = packVoice(kit);
  const M = spec.packs.length;
  const many = kit.pics.length > 1;
  const blind = !!spec.packs[0].cover && !kit.still; // 盲盒：看不出里面是什么
  const live = kit.calm ? 0 : 1; // 用户要求减少动画：不自己晃，不甩
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const page = rgb(kit.pics[0].bg);
  /** 每一级怎么亮相：翻开前憋几秒、看几秒、亮相那一下多亮、亮线跑几秒、背面透出来的光染上几成这一级的颜色。越稀有越隆重，星卡另算 */
  const RITE = {
    N: { hold: 0.09, see: 0.7, flash: 0.12, run: 0, tell: 0 },
    R: { hold: 0.22, see: 0.95, flash: 0.35, run: 0, tell: 0.9 },
    SR: { hold: 0.5, see: 1.15, flash: 0.5, run: 0.9, tell: 0.95 },
    SSR: { hold: 0.8, see: 1.5, flash: 0.7, run: 1.2, tell: 0.95 },
    UR: { hold: 1, see: 1.5, flash: 0.9, run: 1.4, tell: 0.25 },
    SP: { hold: 1.1, see: 1.7, flash: 1, run: 1.5, tell: 1 },
  };
  const rite = (c) => (c.star ? { hold: 1.2, see: 0, flash: 1, run: RUN, tell: RITE[c.tier].tell } : RITE[c.tier]);
  /** 弹簧从 0 弹到 1：起步慢，冲过一点再收回。w 多快，z 多稳 */
  const bounce = (t, w, z) => {
    if (t <= 0) return 0;
    const d = w * Math.sqrt(1 - z * z);
    return 1 - Math.exp(-z * w * t) * (Math.cos(d * t) + ((z * w) / d) * Math.sin(d * t));
  };
  /** 一个数追着目标走。s：{ v 现在的值, d 速度 } */
  const spring = (s, to, w, z, dt) => {
    const n = Math.max(1, Math.ceil(dt * w * 4));
    for (let i = 0, h = dt / n; i < n; i++) {
      s.d += (w * w * (to - s.v) - 2 * z * w * s.d) * h;
      s.v += s.d * h;
    }
  };
  /** 三根轴（按列）：先绕自己转 roll，再左右 yaw，再上下 pitch */
  const turn = (yaw, pitch, roll) => {
    const [a, b, c, d, e, f] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch), Math.cos(roll), Math.sin(roll)];
    const m = ([x, y, z]) => {
      const [x1, y1] = [x * e - y * f, x * f + y * e];
      const [x2, z2] = [x1 * a + z * b, -x1 * b + z * a];
      return [x2, y1 * c - z2 * d, y1 * d + z2 * c];
    };
    return [...m([1, 0, 0]), ...m([0, 1, 0]), ...m([0, 0, 1])];
  };
  /** 世界坐标 → 看上去在哪（z = 0 那个平面上） */
  const flat = ([x, y, z]) => [x / (1 - z / D), y / (1 - z / D)];

  /* ── 着色器：原画、浮尘、箔屑、光点、泛光 ── */
  const PAGE = kit.prog(
    null,
    `in vec2 v;out vec4 o;uniform sampler2D uArt;uniform vec3 uPage;uniform vec4 uBox;uniform vec2 uRes;uniform int uExact;
void main(){vec2 p=floor(v*uRes)-uBox.xy;vec4 c=uExact==1?texelFetch(uArt,ivec2(p),0):texture(uArt,(p+.5)/uBox.zw);
 o=vec4(p.x>=0.&&p.y>=0.&&p.x<uBox.z&&p.y<uBox.w?mix(uPage,c.rgb,c.a):uPage,1.);}`,
  );
  const DUST = kit.prog(
    `uniform float uT,uWide,uPx;out vec2 q;out float a;
float h1(float n){return fract(sin(n*91.345)*47453.5);}
void main(){int k=gl_VertexID;vec2 c=vec2(k==1||k==2||k==4?1.:-1.,k==2||k==4||k==5?1.:-1.);float id=float(gl_InstanceID);
 vec2 p=vec2((h1(id)-.5)*uWide+.025*sin(uT*.31+id*1.7),fract(h1(id+7.1)+uT*(.006+.016*h1(id+.3)))-.5);
 a=(.2+.8*h1(id+5.))*(.55+.45*sin(uT*(.4+h1(id+9.))+id*3.))*smoothstep(.5,.38,abs(p.y));q=c;
 gl_Position=vec4((p+c*(1.5+4.*h1(id+2.2))*uPx)*vec2(2./uWide,2.),0.,1.);}`,
    `in vec2 q;in float a;out vec4 o;uniform vec4 uCol;void main(){float r=dot(q,q);o=vec4(uCol.rgb*uCol.a*a*exp(-r*3.5)*max(0.,1.-r),0.);}`,
  );
  // 撕开时掉下来的箔屑：一片片翻着跟头，正对着灯的那一下闪一闪。红包飘出来的是金箔，背着光也是金的，uLow 是最暗有多亮
  const BITS = envelope ? 48 : 30;
  const BIT = kit.prog(
    `uniform vec4 uAt[${BITS}],uTurn[${BITS}];uniform vec2 uView;uniform float uD,uLow;out vec2 q;out float vLit,vAl;
void main(){int k=gl_VertexID;vec2 c=vec2(k==1||k==2||k==4?1.:-1.,k==2||k==4||k==5?1.:-1.);vec4 a=uAt[gl_InstanceID],r=uTurn[gl_InstanceID];q=c;vAl=r.w;
 float s=sin(r.x),t=cos(r.x),u=sin(r.y),v=cos(r.y);vec3 X=vec3(v,u*s,-u*t),Y=vec3(0.,t,s),n=cross(X,Y);vLit=uLow+1.6*pow(abs(dot(n,normalize(vec3(-.3,.6,.75)))),9.);
 vec3 w=a.xyz+(X*c.x+Y*c.y*r.z)*a.w;gl_Position=vec4(w.xy*uView,0.,1.-w.z/uD);}`,
    `in vec2 q;in float vLit,vAl;out vec4 o;uniform vec3 uCol;void main(){vec2 d=abs(q)+vec2(.18*q.y,.0);float al=clamp((1.-max(d.x,d.y))/max(fwidth(q.x),1e-3),0.,1.)*vAl;o=vec4(uCol*vLit*al,al);}`,
  );
  const GLOW = kit.prog(
    `uniform vec3 uC;uniform vec2 uSize,uView;uniform float uD;out vec2 q;
void main(){int k=gl_VertexID;vec2 c=vec2(k==1||k==2||k==4?1.:-1.,k==2||k==4||k==5?1.:-1.);q=c;vec3 w=uC+vec3(c*uSize,0.);gl_Position=vec4(w.xy*uView,0.,1.-w.z/uD);}`,
    `in vec2 q;out vec4 o;uniform vec4 uCol;uniform float uRay;
void main(){float r=length(q),a=exp(-r*r*5.)*(1.-smoothstep(.6,1.,r));a+=uRay*exp(-abs(q.y)*30.)*exp(-q.x*q.x*5.)*(1.-smoothstep(.6,1.,abs(q.x)));o=vec4(uCol.rgb*uCol.a*a,0.);}`,
  );
  const FLAT = kit.prog(null, `out vec4 o;uniform sampler2D uArt;uniform vec3 uPage;void main(){vec4 c=texelFetch(uArt,ivec2(gl_FragCoord.xy),0);o=vec4(mix(uPage,c.rgb,c.a),1.);}`);
  const BRIGHT = kit.prog(null, `in vec2 v;out vec4 o;uniform sampler2D uSrc;void main(){vec3 c=texture(uSrc,vec2(v.x,1.-v.y)).rgb;o=vec4(c*smoothstep(.66,1.,max(c.r,max(c.g,c.b))),1.);}`);
  const MIXED = kit.prog(
    null,
    `in vec2 v;out vec4 o;uniform sampler2D uScene,uBloom;uniform float uAmt;
void main(){vec2 u=vec2(v.x,1.-v.y);vec3 c=texture(uScene,u).rgb;if(uAmt>0.)c+=texture(uBloom,u).rgb*uAmt;o=vec4(c,1.);}`,
  );
  const scene = kit.target(2, 2, { depth: true });
  const lit = kit.target(2, 2);

  /* ── 包和卡 ── */
  // 每张翻的方向、快慢、落点差一点点
  const dice = kit.rng(spec.seed + 3);
  const nudge = () => dice() * 2 - 1;
  const zero = () => ({ v: 0, d: 0 });
  const packs = spec.packs.map((p, k) => {
    const n = p.cards.length;
    const cards = p.cards.map((o, i) => ({ ...o, i, star: i === n - 1, C: null, v: {}, d: {}, side: dice() < 0.5 ? -1 : 1, jx: nudge(), jr: nudge(), quick: 0.92 + dice() * 0.22 }));
    const lead = cards[n - 1].pic;
    const name = p.name || (M > 1 ? kit.t('nth', k + 1) : p.cover ? '' : kit.pics[lead].name || document.title);
    return { k, a: p.a, n, name, cards, lead, cover: p.cover, L: {}, art: null, coat: null, crop: [0, 0, 1, 1], ink: null, lum: p.cover?.lum ?? 0.4, open: false, t: 9, from: null, hot: zero(), off: zero(), jr: nudge(), jx: nudge(), X: 0, Y: 0, s: 1 };
  });
  let P = packs[0]; // 手上这包
  let { cards, n: N, L } = P;
  /** 换一包拿在手上 */
  const take = (p) => {
    P = p;
    ({ cards, n: N, L } = p);
  };
  for (const p of packs) {
    p.logo = p.cover?.logo && cover.emblem(p.cover.logo);
    const rows = spec.ranks.map(([code, kinds]) => [code, kit.t('rank' + code), kinds.map((k) => kit.t(k)).join(' · ')]);
    p.ink = wrap.ink({ name: p.cover ? spec.packs[p.k].name : p.name, mark: p.logo || cover.OWN.word, count: p.n, label: kit.t('packed', p.name, p.n), rows, foot: p.cover ? '' : kit.t('foot'), pen: p.cover && (PACK_COVER[p.cover.kind]?.pen || p.cover.ink[4]), plain: !!shell(p).up });
  }

  /* ── 摆放：一切尺寸跟着原画在窗口里的位置走，所以窗口什么形状都对 ── */
  const measure = () => {
    const half = kit.W / kit.H / 2;
    // 摆东西用得上的地方：上面留一点，下面让开按钮
    const [top, low] = [Math.max(0.04, (kit.pad.top * kit.dpr) / kit.H), Math.max(0.05, (kit.pad.bottom * kit.dpr) / kit.H)];
    for (const p of packs) {
      const v = p.k ? kit.fit({ w: p.a * 1000, h: 1000 }) : kit.view;
      const L = Object.assign(p.L, { h0: v.h / kit.H, w0: v.w / kit.H, a: v.w / v.h, half, mid: (low - top) / 2, room: 1 - top - low });
      L.cx = (v.x + v.w / 2 - kit.W / 2) / kit.H;
      L.cy = (kit.H / 2 - v.y - v.h / 2) / kit.H;
      L.s = mix(0.9, 0.74, clamp((L.h0 - 0.5) / 0.3)); // 画缩到几成变成包；横画在手机竖屏上本来就小，少缩一点
      L.pack = L.s * L.h0; // 包身多高
      L.u = (L.pack * Math.min(1, L.a)) / 2; // 包身短边的一半：厚薄都按它折算
      L.leaf = 0.0155 * L.u; // 一张卡多厚
      L.card = 0.84 * L.pack; // 卡面多高：连边框正好撑满包里
      for (const c of p.cards) {
        c.a = c.lie ? 1 / L.a : L.a;
        c.h = c.lie ? L.card * L.a : L.card;
        c.rim = 0.045 * Math.min(1, c.a); // 边框占卡高的几成
        const [w, h] = [c.a + c.rim, 1 + c.rim].map((x) => (x * c.h) / (1 - NEAR / D));
        c.fit = Math.min(1, (half * 1.88) / w, (L.room - 2 * Math.abs(L.cy - L.mid)) / h); // 拿到面前、转正了，别超出窗口
      }
      strew(p);
    }
    if (M > 1) board();
  };
  /** 拆包台上每包放哪：一行放几包都试一遍，挑摆得最大的那种，一行行居中，每包底下印一行字。包离得远近不同，看着大小就不同，所以要投到屏幕上量 */
  const board = () => {
    const { half, mid, room } = L;
    const seen = (Y) => flat(mat.onto(0, Y))[1];
    const [wide, tall] = [packs.map((p) => p.L.pack * p.a + 0.2 * p.L.u), packs.map((p) => p.L.pack + 0.42 * p.L.u)]; // 连封口（上下各 0.14）和空隙占多大
    const type = (s) => Math.max(0.12 * L.u * s, (17 * kit.dpr) / kit.H); // 字多高：窗口小也得看得清
    let best = { s: 0 };
    for (let cols = 1; cols <= M; cols++) {
      const rows = Array.from({ length: Math.ceil(M / cols) }, (_, i) => [...packs.keys()].slice(i * cols, i * cols + cols));
      const w = Math.max(...rows.map((row) => row.reduce((sum, k) => sum + wide[k], 0)));
      const h = rows.map((row) => Math.max(...row.map((k) => tall[k])));
      const all = (s) => h.reduce((sum, x) => sum + x * s + 2.2 * type(s), 0);
      let [lo, hi, at] = [0.02, 0.86, 0];
      for (let i = 0; i < 18; i++) {
        const s = (lo + hi) / 2;
        const [X, Y] = [(w * s) / 2, all(s) / 2];
        at = 0;
        for (let j = 0; j < 4; j++) at += (mid - (seen(at + Y) + seen(at - Y)) / 2) / 0.75; // 整块摆在正中
        seen(at + Y) < mid + room * 0.47 && seen(at - Y) > mid - room * 0.47 && X / (1 - mat.onto(0, at - Y)[2] / D) < half * 0.94 ? (lo = s) : (hi = s);
      }
      if (lo > best.s * 1.02) best = { s: lo, rows, h, top: at + all(lo) / 2 };
    }
    const { s, rows, h } = best;
    let y = best.top;
    rows.forEach((row, r) => {
      let x = (-row.reduce((sum, k) => sum + wide[k], 0) * s) / 2;
      for (const k of row) {
        Object.assign(packs[k], { s, x0: x + (wide[k] * s) / 2, y0: y - (h[r] * s) / 2, type: type(s), room: wide[k] * s });
        x += wide[k] * s;
      }
      y -= h[r] * s + 2.2 * type(s);
    });
    // 字印在自己那格底下，太长就缩小，小到看不清就不印
    for (const p of packs) {
      const [X, Y] = [p.x0, p.y0 - (0.5 * p.L.pack + 0.21 * p.L.u) * s - 0.8 * p.type];
      const scale = kit.H / (1 - mat.onto(X, Y)[2] / D);
      let px = Math.round(p.type * scale * 0.8);
      const wide = p.ink.sign(px).w / scale;
      if (wide > p.room) px = Math.floor((px * p.room) / wide);
      const text = p.ink.sign(px);
      p.sign = px >= 8 * kit.dpr && { at: [X, Y, text.w / scale / 2, text.h / scale / 2], text: () => p.ink.sign(px) };
    }
    away(P || packs[0]);
  };
  /** 手上拿着 q 的时候，别的让到窗外哪边：和它同一行的往两头让，不从它的位置上过 */
  const away = (q) => {
    for (const p of packs) {
      const x = Math.abs(p.y0 - q.y0) < 0.01 ? p.x0 - q.x0 : p.x0;
      if (p.off.v < 0.05) p.aside = (x < -0.01 || (x < 0.01 && p.k % 2) ? -1 : 1) * (L.half * 1.7 + p.L.pack * p.a * p.s);
    }
  };
  /** 看过的卡摊在垫子上的哪儿：窗口宽就左右分着放，窄就在远处排一排，都露在面前那张卡的外面。空包扔在左下角，只露出一个角；窄的窗口就扔到外面去 */
  const strew = (p) => {
    const { L, cards } = p;
    const m = p.n - 1;
    const far = 1 - mat.onto(0, 0)[2] / D;
    const [w, h] = [(L.card * L.a * 1.04) / far, (L.card * 0.95) / far]; // 躺在垫子上看着多大
    const front = Math.max(...cards.map((c) => (c.h * c.a * c.fit) / (1 - NEAR / D))) / 2; // 面前那张的半宽
    const free = L.half - Math.abs(L.cx) - front;
    const wide = free > 0.6 * w;
    p.spots = cards.slice(0, m).map((c, j) => {
      let [x, y, roll] = [0, 0, c.jr * 0.1];
      if (wide) {
        const [side, i] = [j % 2 ? 1 : -1, j >> 1];
        const each = Math.ceil((m - (j % 2)) / 2);
        const rows = m > 4 && L.room > 2.1 * h ? 2 : 1;
        const cols = Math.ceil(each / rows);
        const [row, col] = [Math.floor(i / cols), i % cols];
        const out = L.half - w * 0.56 - 0.01;
        const near = Math.min(out, front + w * 0.24);
        x = side * (cols > 1 ? mix(out, near, col / (cols - 1)) : mix(out, near, 0.3)) + c.jx * 0.012;
        y = L.mid + (rows > 1 ? (row ? -0.25 : 0.25) * L.room : 0.02) + c.jr * 0.012;
      } else {
        const X = Math.max(0, L.half - w * 0.55 - 0.012);
        const tall = (c.h * 0.95) / far;
        x = m > 1 ? mix(-X, X, j / (m - 1)) : -0.5 * X;
        y = Math.min(L.mid + L.room / 2 - tall * 0.47, L.cy + (cards[m].h * cards[m].fit) / (1 - NEAR / D) / 2 + tall * 0.14) - 0.25 * x * x + c.jr * 0.004;
        roll = -x * 0.5 + c.jr * 0.03;
      }
      return [...mat.under(x, y), roll];
    });
    p.trash = [...mat.under(wide ? 0.06 - L.half : -0.1, wide ? -0.46 : -0.95), 0.55];
  };
  /** 合影时每张站哪。who 是前面那张和身后的，不给就是刚凑到一起时的样子。横竖混在一包里，换了谁在前面就得重排 */
  const lineup = (who = [N - 1, ...Array(N - 1).keys()]) => {
    const list = who.map((i) => cards[i]);
    const key = [L.half, L.room, L.a, list.map((c) => c.lie)].join();
    if (L.key === key) return;
    L.key = key;
    L.spots = packGroup(list.map((c) => ({ a: (c.a + c.rim) / (1 + c.rim), t: (c.h * (1 + c.rim)) / L.card })), L.half * 1.9, L.room);
  };
  measure();
  lineup(); // 张数多时要算几十毫秒，趁现在算好，合影那一下才不顿

  /* ── 准备：第一眼的原画不等卡；卡一张张在后台印 ── */
  /** 透明底的画垫上它的页面底色：印在包上、卡上的都是不透明的 */
  const solid = (t, pic, filter) => {
    if (!t.open) return t;
    const T = kit.target(t.w, t.h, { filter });
    T.bind();
    gl.disable(gl.BLEND);
    FLAT.full({ uArt: t, uPage: rgb(kit.pics[pic].bg) });
    kit.screen();
    if (filter === 'mip') T.t.mips();
    t.drop();
    return Object.assign(T, { drop: () => T.t.drop() });
  };
  /** 第一张画，正好是屏幕上的大小。盲盒里它最后才露面：排在卡的后面画，也不先摆到网页上 */
  let art = null;
  let sized = 0;
  const original = async () => {
    const id = ++sized;
    const k = kit.view.k;
    const fresh = solid(await (blind ? lend(0, () => kit.sheet(0, k)) : kit.first()), 0);
    if (id !== sized) return fresh.drop();
    art?.drop();
    packs[0].art = art = fresh;
    const c = packs[0].cards[packs[0].n - 1];
    if (c.home) c.home = homely(c);
    if (k !== kit.view.k) return original(); // 画的时候窗口变了
  };
  /** 盖着封面的包，照手上那么大印好封面；窗口变得不多就不重印 */
  const dressUp = async () => {
    for (const p of packs) {
      const px = Math.min(p.L.u * kit.H * 1.15, kit.low ? 560 : 1000);
      if (!p.cover || (p.coat && Math.abs(Math.log(px / p.coat.px)) < 0.3)) continue;
      const old = p.coat;
      p.coat = shell(p).up ? envelope.coat(p.cover, { px, mark: p.logo }) : await cover.make(p.cover, { B: [(p.L.pack * p.a) / 2 / p.L.u, p.L.pack / 2 / p.L.u], px, logo: p.logo });
      old?.drop();
    }
  };
  await (blind ? dressUp() : original());
  if (!blind) await dressUp();
  const faces = kit.pics.map(() => null);
  let deep = [0.05, 0.07, 0.12];
  const tone = { cloth: packs[0].cover?.cloth || [0.09, 0.1, 0.13], glow: packs[0].cover?.glow || [1, 0.95, 0.85] };
  let glare = packs[0].lum; // 眼前的东西本身有多亮：亮的泛光少加，不然白卡糊成一团光
  const fail = (e) => {
    console.error(e);
    kit.say(e.message || String(e));
  };
  /** 画的哪一块印在卡上：差得不多就裁一点铺满（护住焦点），差得多就整张放进去，四周是衬底 */
  const cropOf = (way, r, [fx, fy] = [0.5, 0.5]) => {
    if (way === 'full') return [0, 0, 1, 1];
    if (way === 'pad') return r > 1 ? [0, (1 - r) / 2, 1, r] : [(1 - 1 / r) / 2, 0, 1 / r, 1];
    return r > 1 ? [clamp(fx - 0.5 / r, 0, 1 - 1 / r), 0, 1 / r, 1] : [0, clamp(fy - r / 2, 0, 1 - r), 1, r];
  };
  const frame = (p, c) => (c.lie ? 1 / p.a : p.a); // 卡面自己的宽高比
  let printed = 0; // 按多高印的
  const lent = {};
  /** 用第 i 张画的后台线程做件事，没人用了就关：几十张画一起开着吃不消 */
  const lend = async (i, job) => {
    lent[i] = (lent[i] || 0) + 1;
    try {
      return await job();
    } finally {
      if (!--lent[i] && (i || blind) && kit.pics.length > 2) kit.shut(i);
    }
  };
  let warm = false;
  /** 趁人还在看包，把等会儿要用的都彩排一遍：先是撕开时露面的，再是一种种卡面，照翻的先后。编过一次浏览器就记住了，只有头一回打开慢 */
  const warmup = async (F) => {
    const covers = new Map(packs.filter((p) => p.coat).map((p) => [p.coat.kind, p]));
    for (const p of covers.values()) await shell(p).ready(outfit(p, packAt(p)));
    const kinds = new Map(packs.flatMap((p) => p.cards.map((c) => [c.kind, foil.card(F, { kind: c.kind, tier: c.tier, a: frame(p, c) })])));
    await foil.rehearse([...kinds.values()]);
  };
  const inked = new Set(); // 正在印的是哪几张画
  /** 印第 i 张画的卡面，px 是最宽显示成多少像素。先画好底稿，返回后半截怎么印：前一张刻纹路的时候，后一张可以先画起来 */
  const press = async (i, px) => {
    inked.add(i);
    const etch = await lend(i, () => foil.face(i, { px: Math.round(px), focus: spec.focus[i] || undefined }));
    return async () => {
      await finish(i, await etch());
      inked.delete(i);
    };
  };
  /** 印好了：用它的卡都换上 */
  const finish = async (i, F) => {
    F.art = solid(F.art, i, 'mip');
    faces[i] = F;
    if (!i && !blind) {
      deep = foil.cover(F) || deep;
      for (const p of packs) for (const c of p.cards) c.blank = foil.card(F, { kind: c.kind, tier: c.tier, a: frame(p, c) }); // 还没印好的卡先顶着：反正只看得见背面
    }
    const fresh = new Map();
    for (const p of packs)
      for (const c of p.cards)
        if (c.pic === i) {
          c.crop = cropOf(c.way, F.w / F.h / frame(p, c), F.focus);
          fresh.set(c, foil.card(F, { kind: c.kind, tier: c.tier, a: frame(p, c), crop: c.crop }));
        }
    // 彩排过才算印好。头一张印好时，别的工艺也先拿它顶着排一遍：趁人还在看原画、看包，要用的就都备齐了
    const kinds = new Map(warm ? [] : packs.flatMap((p) => p.cards.map((c) => [c.kind, foil.card(F, { kind: c.kind, tier: c.tier, a: frame(p, c) })])));
    for (const C of fresh.values()) kinds.delete(C.kind);
    warm = true;
    await foil.rehearse([...fresh.values(), ...kinds.values()]);
    for (const [c, C] of fresh) c.C = C;
  };
  /** 这包里第 i 张画的卡最大会显示成多少像素宽；张数多、手机上省一点 */
  const wideOf = (p, i) => Math.max(...p.cards.filter((c) => c.pic === i).map((c) => (c.h * c.a * c.fit) / (1 - NEAR / D))) * kit.H * (p.n > 8 ? 0.72 : kit.low || p.n > 5 ? 0.85 : 1);
  const mine = () => (mode === 'pic' || mode === 'puff' || mode === 'table' ? (mode === 'table' && packs.find((p) => !p.open && p.hot.v > 0.3)) || packs.find((p) => !p.open) || P : P);
  /** 接着该印什么：第一张画（它定卡背和垫子；盲盒不用）→ 每包的包装 → 手上这包（还没拿就是第一包）照翻的顺序一张张来 → 最后要变回的原画。没有了就是 null */
  const todo = () => {
    if (!blind && !faces[0]) return inked.has(0) ? null : () => press(0, wideOf(packs[0], 0));
    const bare = packs.find((p) => !p.art && !p.coat);
    if (bare)
      return () =>
        lend(bare.lead, async () => {
          const pic = kit.pics[bare.lead];
          const wide = Math.max(bare.L.pack * bare.a, (bare.L.pack * pic.w) / pic.h) * kit.H;
          const k = Math.min(1.1 * wide, (kit.low ? 1200 : 2400) * Math.min(1, pic.w / pic.h)) / pic.w;
          bare.lum = (await taste(bare.lead)).lum;
          bare.crop = cropOf('crop', pic.w / pic.h / bare.a, spec.focus[bare.lead] || undefined);
          bare.art = solid(await kit.sheet(bare.lead, k, { filter: 'mip' }), bare.lead, 'mip');
        });
    const p = mine();
    const c = p.cards.find((c) => !c.C && !inked.has(c.pic));
    if (c) return () => press(c.pic, wideOf(p, c.pic));
    if (!art) return original;
    // 手上这包都印好了，接着印下一包的头几张：拿起来就能翻，边翻边印后面的
    const next = mode !== 'pic' && packs.find((q) => !q.open && q !== p);
    const d = next && next.cards.slice(0, 3).find((c) => !c.C && !inked.has(c.pic));
    return d ? () => press(d.pic, wideOf(next, d.pic)) : null;
  };
  let printing = null; // 正在等的这一步
  let printer = null; // 这一轮，印完就空
  let broken = false;
  const round = async () => {
    const wait = (p) => (printing = p); // 每次等，都让 waiting 看得见在等谁
    printed ||= packs[0].L.card * kit.H;
    inked.clear();
    if (blind) {
      await wait(new Promise((ok) => setTimeout(ok))); // 让包先露面
      const rose = cover.back();
      foil.cover(rose);
      for (const p of packs) for (const c of p.cards) c.blank ||= foil.card(rose, { kind: c.kind, tier: c.tier, a: frame(p, c) }); // 还没印好的卡先顶着：反正只看得见背面
      if (!warm) (warm = true), warmup(foil.dummy(rose)).catch(fail);
    }
    try {
      // 两张叠着印：这一张画底稿，上一张刻纹路
      for (let rest = null, job; (job = todo()) || rest; ) {
        const more = job && (await wait(job()));
        await wait(rest);
        rest = more ? more() : null;
        rest?.catch(() => {}); // 出了错，等它的时候再说
      }
    } catch (e) {
      broken = true;
      fail(e);
    }
  };
  const print = () => (printer ||= round().finally(() => (printer = null)));
  /** 窗口变了很多，原来印的卡太糊或太费：停在原画上的时候重印 */
  const reprint = () => {
    const q = (packs[0].L.card * kit.H) / printed;
    if ((q > 0.5 && q < 1.6) || printer) return;
    printed = 0;
    faces.forEach((F, i) => F && (F.drop(), (faces[i] = null)));
    for (const p of packs) {
      if (p.k && !p.coat) p.art?.drop(), (p.art = null);
      for (const c of p.cards) c.C = blind ? null : (c.blank = null);
    }
    print();
  };
  /** 尝一尝第 i 张画的颜色：平均是什么色、最艳的是什么色、多亮 */
  const taste = async (i) => {
    const pic = kit.pics[i];
    const back = rgb(pic.bg);
    const [w, h] = [24, Math.max(1, Math.round((24 * pic.h) / pic.w))];
    const [sum, vivid] = [[0, 0, 0, 0], [0, 0, 0, 0]]; // prettier-ignore
    await (await kit.open(i)).raster(w / pic.w, 0, 0, w, h, (im) => {
      for (let n = 0; n < im.data.length; n += 4) {
        const c = [0, 1, 2].map((k) => (im.data[n + k] / 255) * (im.data[n + 3] / 255) + back[k] * (1 - im.data[n + 3] / 255));
        const q = (Math.max(...c) - Math.min(...c)) * Math.max(...c);
        c.forEach((x, k) => ((sum[k] += x), (vivid[k] += x * q)));
        sum[3]++;
        vivid[3] += q;
      }
    });
    const mean = sum.slice(0, 3).map((x) => x / sum[3]);
    return { hue: vivid[3] > sum[3] * 0.02 ? vivid.slice(0, 3).map((x, k) => mix(mean[k], x / vivid[3], 0.6)) : mean, lum: mean[0] * 0.3 + mean[1] * 0.6 + mean[2] * 0.1 };
  };
  /** 垫子的色调、口子里漏出的光，跟着第一张画 */
  const match = async () => {
    const { hue, lum } = await taste(0);
    const y = hue[0] * 0.3 + hue[1] * 0.6 + hue[2] * 0.1;
    tone.cloth = hue.map((x, k) => (mix(x, y, 0.35) / (y + 0.06)) * 0.165 * [0.94, 0.97, 1.1][k]);
    tone.glow = hue.map((x) => 0.72 + (0.28 * x) / Math.max(...hue, 0.01));
    glare = packs[0].lum = lum;
  };

  /* ── 状态 ── */
  let mode = 'pic'; // pic 原画 → puff 裹成包 → (table 拆包台 → ) pack 拿在手上、撕 → rise 卡升起来 → deck 一张张翻 → star 星卡 → show 合影 → (stow 放回台上 → table …) → back 收回画里
  let since = 0; // 这一步走了多久
  let clock = 0; // 从开包算起的时间：自己晃的节拍都用它，重放才一样
  let rate = 1; // 等不及的人点了：这一步加快
  let want = false; // 点了，卡还没印好
  let eager = false; // 还在裹就点了：裹好自己撕
  let stage = 0; // 垫子露出来几成
  let spot = 1; // 灯
  let far = 0; // 眼睛盯着近处几成：垫子跟着糊
  let tear = 0; // 撕到哪了
  let tearTo = 0; // 手指拉到哪了
  let tearGoal = 0; // 一顿一顿地跟
  let way = 0; // 往哪边撕：1 从左往右
  let snag = 0.02;
  let ripped = 0;
  let ripAt = 0;
  let grip = null; // 手指捏着封口
  let puller = null; // 没人拉，自己撕
  let twist = null; // 手指拖着包身在转
  let spin = zero(); // 包转过去多少
  let spinTo = 0;
  let drag = null; // 用手翻那张卡
  let moved = 0;
  let top = 0; // 翻到第几张
  let held = -1; // 面前是哪张
  let taps = 0; // 点了还没兑现的
  let fan = []; // 看过的有谁，照看的先后；合影时是身后那些
  let close = false; // 合影时把前面那张拿近了看
  let trade = null; // 前后两张正在翻个身对调
  let leaving = false; // 换回星卡就收
  let flipped = 0; // 上一张是什么时候翻的
  let rung = 0;
  let staged = false; // 演示在替人动
  let pose = null; // 检查图在摆样子：哪些卡
  let shim = 0;
  let sandy = 0;
  let cheered = false;
  let dark = false;
  let shut = false; // 盲盒刚打开，还没人动过
  let late = false; // 该收回画里了，原画还没画好
  let husk = null; // 扔在垫子上的空包
  let roll = kit.rng(spec.seed + 5);
  const bits = []; // 撕下来的箔屑
  const pull = zero();
  const push = zero(); // 凑近了多少：星卡憋着的时候慢慢凑上去，亮相那一下弹回来
  const lean = { x: zero(), y: zero(), r: zero() };
  const tilt = { x: 0, y: 0 };
  const hand = { x: 0, y: 0 };
  const cam = { z: 1, x: 0, y: 0, still: 0 };
  const goal = { z: 1, x: 0, y: 0 };
  const dusk = zero(); // 摊在垫子上的卡一起有多亮
  const told = {};
  const move = {}; // 上一次指针在哪（画布像素）
  let pack = null;
  if (!kit.still) {
    if (!blind) match().catch(fail);
    foil.ready([...new Set(packs.flatMap((p) => p.cards.map((c) => c.kind)))]).catch(fail);
    print();
  }
  const ready = () => (blind ? !!art : !!faces[0]);
  const done = () => packs.every((p) => p.open);
  /** 眼前翻开的那张 */
  const front = () => (mode === 'deck' || mode === 'star' || mode === 'show') && cards[held]?.seen && cards[held];
  /** 画里的主角叫一声：声音表里写了才有 */
  const call = (c, wait = 0) => kit.sound.shot(kit.spec.sounds.pics[c.pic].arrive, { wait });
  const pan = (x) => clamp((x - L.cx) / Math.max(L.half, 0.1), -0.8, 0.8);
  const tip = (key, hold = 6) => {
    if (told[key] || !kit.ui) return;
    told[key] = true;
    kit.hint(kit.t(key), hold);
  };
  const label = () => {
    if (mode === 'puff') return M > 1 ? 'deal' : shell(P).up ? 'unseal' : 'tear';
    if (mode === 'table') return done() ? 'back' : 'pick';
    if (mode === 'deck') return held < 0 ? 'flip' : 'next';
    if (mode === 'star') return !cards[N - 1].seen ? 'flip' : N > 1 ? 'group' : M > 1 ? 'stow' : 'back';
    if (mode === 'show') return M > 1 ? 'stow' : 'back';
    return { pic: 'open', pack: shell(P).up ? 'unseal' : 'tear', rise: 'flip', stow: 'stow', back: 'back' }[mode];
  };
  const main = () => kit.main(kit.t(label()), advance);

  /** 指针在哪（世界单位，z = 0 的平面上） */
  const where = () => [(at.px - kit.W / 2) / kit.H, (kit.H / 2 - at.py) / kit.H];
  /** 手指在封口线的哪儿：0 左头，1 右头。红包往上掀，看的是高低：舌尖在底下是 0，翻到顶上去是 1 */
  const along = () => {
    const k = shell(P).up ? 1 : 0;
    const [a, b] = [0, 1].map((t) => flat(shell(P).seam(t))[k]);
    return (where()[k] - a) / (b - a || 1);
  };
  /** 自己撕：拉到一半顿一下，再一口气扯断 */
  const haul = (u) => (u < 0.42 ? 0.46 * ease(u / 0.42) : u < 0.6 ? 0.46 : 0.46 + 0.57 * clamp((u - 0.6) / 0.4) ** 1.7);
  const STICK = 0.13; // 红包掀到这里，火漆才脱开（同 envelope.js）
  const TIP = 0.62; // 封舌过了这里，自己翻过去
  const LIFT = 1.5; // 手指往上走一点，封舌多掀几成：不用拉到顶
  /** 自己掀：纸先拱起来，火漆绷住一下，脱开以后一气翻过去 */
  const peel = (u) => (u < 0.36 ? 0.115 * ease(u / 0.36) : u < 0.48 ? 0.115 + 0.02 * ((u - 0.36) / 0.12) : 0.135 + 0.9 * ease((u - 0.48) / 0.52));

  /* ── 包 ── */
  const POSE = ['x', 'y', 'z', 's', 'yaw', 'pitch', 'roll'];
  const FAINT = 0.62; // 扔在一边的空包暗一点，不抢眼
  /** 躺在垫子上 (X, Y)，转 roll，离垫子 up */
  const lying = (p, X, Y, roll, { up = 0, s = p.s, full = 1 } = {}) => {
    const [x, y, z] = mat.onto(X, Y, (shell(p).thick(p.n) * p.L.u * s * full) / 2 + up);
    return { x, y, z, s, yaw: 0, pitch: -mat.tilt, roll };
  };
  /** 躺在台上自己的位置；指着它就抬起来一点、朝人歪过来 */
  const onTable = (p) => {
    const [hot, h] = [p.hot.v, p.L.pack * p.s];
    const q = lying(p, p.x0 + p.jx * 0.02 * h + p.off.v * p.aside, p.y0 + p.jr * 0.015 * h, p.jr * 0.06 * (1 - 0.5 * hot) + p.off.v * 0.5 * Math.sign(p.aside || 1), { up: 0.05 * hot });
    q.yaw = hot * tilt.x * 0.22;
    q.pitch += 0.35 * mat.tilt * hot - hot * tilt.y * 0.12;
    return q;
  };
  /** 空包扔在哪 */
  const dumped = (p) => lying(p, ...p.trash, { s: 1, full: 0.2 });
  /** 拿在手上 */
  const inHand = () => {
    const puff = mode === 'puff';
    const on = puff ? ease(since / 1.5) : 1;
    // 缩小的同时裹起来，微微过头再收回
    const s = puff ? 1 - (1 - L.s) * bounce(since, 4.6, 0.74) : L.s;
    // 刚裹好、刚拿起来：转一下，看见侧面有多厚
    const show = live * (puff ? ease((since - 0.5) / 0.6) : 1) * Math.exp(-Math.max(0, clock - turned) * 1.1) * 0.55;
    const p = {
      x: L.cx,
      y: L.cy + 0.012 * L.h0 * Math.sin(clock * 1.6) * on * live,
      z: 0,
      s: s / L.s,
      yaw: (0.15 * Math.sin(clock * 0.85 + 0.5) + show * Math.sin((clock - turned) * 2.6)) * on * live + lean.x.v + spin.v,
      pitch: 0.045 * Math.sin(clock * 1.15) * on * live + lean.y.v,
      roll: lean.r.v,
      wrap: puff ? ease((since - 0.2) / 0.95) : 1,
      seal: puff ? ease((since - 0.3) / 1.1) : 1,
      open: 0,
      light: 0,
      gone: 0,
      full: 1,
    };
    // 红包一边掀，口子一边张开，里头的光一边漏出来；翻卡的时候接着往上走
    const [ajar, warm] = shell(P).up ? [0.35 * ease((tear - 0.35) / 0.6), 0.8 * ease((tear - 0.25) / 0.6)] : [0, 0];
    if (mode === 'pack') [p.open, p.light] = [ajar, warm];
    const sink = shell(P).up ? 0.24 * L.h0 * ease((tear - 0.2) / 0.8) : 0; // 红包往下让一点：封舌翻上去才不出窗口
    p.y -= sink;
    const calm = { ...p }; // 卡跟的是掉下去之前的包
    if (mode === 'rise') {
      // 口子张开，光漏出来；卡出去以后，包瘪了，往后一仰拿开
      const f = Math.max(0, since - 0.72);
      p.open = mix(ajar, 1, ease(since / 0.35));
      p.light = mix(warm, 1, ease(since / 0.25)) * (1 - ease((since - (warm ? 1.05 : 0.8)) / 0.5));
      p.gone = clamp(since / 1.15);
      p.full = 1 - ease((since - 0.45) / 0.5);
      p.y = calm.y -= ((shell(P).up ? 0.32 : 0.27) * L.h0 - sink) * ease((since - 0.15) / 0.7); // 卡往上出，包往下让：卡才不会顶出窗口
      // 往下一抽，卡就出来了，随手扔到一边
      const to = dumped(P);
      const e = ease(f / 0.68);
      p.y -= 1.5 * f * f * (1 - e);
      for (const k of POSE) p[k] = mix(p[k], to[k], e);
      p.z += 0.22 * Math.sin(Math.PI * e);
      p.dim = mix(1, FAINT, e);
      p.open = mix(p.open, 0.25, e);
    }
    p.calm = { ...calm, R: turn(calm.yaw, calm.pitch, calm.roll) };
    return p;
  };
  let turned = 0; // 什么时候拿到手上的
  /** 这一包现在在哪。刚拿起来、放下去、发过来的路上，从 from 走到该去的地方，中间抬起来一点 */
  const packAt = (p) => {
    const to = p === P && (mode === 'puff' || mode === 'pack' || mode === 'rise') ? inHand() : onTable(p);
    if (p.from) {
      const u = clamp(p.t / p.from.dur);
      const e = p.from.dealt ? 1 - (1 - u) ** 3 : ease(u);
      for (const k of POSE) to[k] = mix(p.from[k], to[k], e);
      if (!p.from.dealt) to.z += 0.12 * Math.sin(Math.PI * u);
    }
    to.h = p.L.pack * to.s;
    to.w = to.h * p.a;
    to.R = turn(to.yaw, to.pitch, to.roll);
    return to;
  };
  const outfit = (p, q, more) => ({ art: p.art, cover: p.coat, seal: q.seal ?? 1, time: clock, crop: p.crop, ink: p.ink, cards: p.n, flip: p.k % 2 === 1, x: q.x, y: q.y, z: q.z, R: q.R, w: q.w, h: q.h, wrap: q.wrap ?? 1, glow: tone.glow, ...more });
  const dress = (p, ...look) => shell(p).set(outfit(p, ...look));
  const dressed = () => dress(P, pack, { tear, dir: way || 1, pull: pull.v, gone: pack.gone, open: pack.open, light: pack.light, full: pack.full ?? 1, after: mode === 'rise' ? since : 0, sweep: hinting(), dim: (pack.dim ?? 1) * (1 - 0.14 * P.lum * (pack.wrap ?? 1)) });
  /** 等人动手的时候，封口上隔一会儿走过一道亮光：从这儿撕。没有就是 null，有就是走到几成 */
  const hinting = () => {
    const g = mode === 'pack' && !tear && !twist && Math.abs(spin.v) < 0.2 && !P.from ? (since % 2.8) / 0.8 : 2;
    return g < 1 ? ease(g) : null;
  };
  const lay = () => {
    if (mode !== 'puff' && mode !== 'pack' && mode !== 'rise') return (pack = null);
    pack = packAt(P);
    dressed();
    return pack;
  };
  /** 从现在的样子出发，花 dur 秒走到新的地方 */
  const leave = (p, dur, dealt = false) => {
    const q = packAt(p);
    p.from = Object.fromEntries(POSE.map((k) => [k, q[k]]));
    Object.assign(p.from, { dur, dealt, yaw: Math.atan2(Math.sin(q.yaw), Math.cos(q.yaw)) });
    p.t = 0;
  };
  /** 自己撕完。包背朝人就先转过来 */
  const rip = () => {
    if (puller || tear >= 0.9) return;
    way ||= 1;
    spinTo = 0;
    puller = { t: 0, from: tear };
    shut = false;
    kit.hint('');
  };
  /** 从撕口上崩出来几片箔屑。from 给一个 0..1 的数，说从哪儿出来：写了就是红包口子里跟着光飘起来的金箔，轻，落得慢 */
  const shed = (n, from) => {
    for (let i = 0; i < n * live; i++) {
      if (bits.length >= BITS) bits.shift();
      const [x, y, z] = from ? from((i + roll()) / n) : shell(P).seam(way > 0 ? tear : 1 - tear);
      const [a, b, c, d] = [roll(), roll(), roll(), roll()];
      bits.push({ x, y, z: z + 0.01, vx: (a - 0.5) * 0.5 + way * 0.12, vy: 0.12 + 0.4 * b, vz: 0.1 + 0.45 * c, rx: 6 * a, ry: 6 * b, wx: 16 * (c - 0.5), wy: 18 * (d - 0.5), long: 0.25 + 0.75 * c, size: L.u * (0.006 + 0.014 * d * d), t: 0, down: false });
      if (from) Object.assign(bits.at(-1), { light: true, vx: 2.6 * (a - 0.5), vy: 0.5 + 2.3 * b * b, vz: 0.05 + 0.6 * c, size: L.u * (0.007 + 0.03 * d * d) });
    }
  };

  /* ── 卡该去哪。x、y 是看上去在哪（z = 0 那个平面上），z 是离人多近 ── */
  const KEYS = ['x', 'y', 'z', 'h', 'yaw', 'pitch', 'roll', 'dim'];
  const onMat = (X, Y, up) => {
    const p = mat.onto(X, Y, up);
    const [x, y] = flat(p);
    return { x, y, z: p[2] };
  };
  /** 还在包里：跟着包，从口子里升上去 */
  const inside = (c) => {
    const p = pack.calm || pack;
    const lift = ((mode === 'rise' ? bounce(since - 0.2, 6, 0.8) : 0) * 0.54 - 0.02) * pack.h;
    const [z, R] = [p.z + (p.R[5] * lift + (((N - 1) / 2 - c.i) * L.leaf * p.R[8])), p.R];
    const k = 1 - z / D;
    return { x: (p.x + R[3] * lift + c.jx * 0.004 * L.h0) / k, y: (p.y + R[4] * lift + c.jr * 0.003 * L.h0) / k, z, h: c.h, yaw: p.yaw + Math.PI * c.side, pitch: p.pitch, roll: c.lie * (Math.PI / 2) + c.jr * 0.02, dim: 1 };
  };
  /** 看完的一包摞在台上自己的位置，星卡在最上面，画朝上 */
  const stacked = (p, c) => {
    const up = (c.i + 0.5) * p.L.leaf * p.s + 0.045 * p.hot.v * (0.4 + (0.6 * (c.i + 1)) / p.n);
    return { ...onMat(p.x0 + p.off.v * p.aside + c.jx * 0.006 * p.L.card * p.s, p.y0 + c.jr * 0.006 * p.L.card * p.s, up), h: c.h * p.s, yaw: 0, pitch: -mat.tilt, roll: p.jr * 0.06 + c.jr * 0.03 + (c.lie ? Math.PI / 2 : 0), dim: 1, w: 13, zeta: 0.9 };
  };
  const aim = (c) => {
    const { cx, cy, h0 } = L;
    const lie = c.lie ? Math.PI / 2 : 0;
    if (c.role === 'stack') return stacked(P, c);
    if (mode === 'show' && !close && N > 1) {
      const j = c.role === 'held' ? 0 : 1 + fan.indexOf(c.i);
      const s = L.spots[j];
      const z = j ? -0.4 + (0.4 * j) / Math.max(8, N) : 0.2;
      const bob = j ? live * Math.sin(clock * 1.2 + c.i * 2.1) : 0;
      return { x: s.x, y: L.mid + s.y + 0.003 * bob, z, h: (s.h / (1 + c.rim)) * (1 - z / D), yaw: tilt.x * (j ? 0.16 : 0.28) + 0.03 * bob, pitch: -tilt.y * (j ? 0.1 : 0.17), roll: s.roll, dim: 1, w: 8 * c.quick, zeta: 0.66 };
    }
    if (c.role === 'pile') {
      const k = c.i - top; // 上面还压着几张。整叠朝后仰一点，看得见底下那一摞边
      return { x: cx + c.jx * 0.004 * h0, y: cy - 0.03 * h0 - k * L.leaf * 0.5 + c.jr * 0.002 * h0, z: -0.05 - 1.3 * L.leaf * k, h: c.h, yaw: Math.PI * c.side, pitch: -0.2, roll: lie + c.jr * 0.012, dim: mode === 'star' ? 0.5 : 1, w: 9 * c.quick, zeta: 0.55 };
    }
    if (c.role === 'held') {
      const { hold } = rite(c);
      if (!(c.seen || c.hand != null || c.age > hold)) {
        // 先抬起来。越稀有憋得越久：背面的纹路亮起来，微微发颤
        const u = hold > 0.3 ? clamp((c.age - 0.15) / (hold - 0.15)) : 0;
        const shake = live * 0.011 * u * (c.star || c.tier === 'SP' ? 1 : 0.6);
        return { x: cx, y: cy + 0.015 * h0, z: hold > 0.3 ? 0.2 + 0.22 * u : 0.3, h: c.h, yaw: Math.PI * c.side, pitch: 0.05, roll: lie + shake * Math.sin(c.age * 41), dim: 1, w: 11 * c.pace, zeta: 0.7 };
      }
      const f = c.hand ?? 1; // 用手翻到几成
      const slow = c.star && !c.seen && c.hand == null && rate === 1;
      const off = c.star || mode === 'show' ? 0 : 1; // 每张落定的地方差一点点
      return { x: cx + off * c.jx * 0.006 * h0, y: cy, z: NEAR * (0.5 + 0.5 * f), h: c.h * mix(1, c.fit, f), yaw: Math.PI * c.side * (1 - f) + tilt.x * 0.28 * f, pitch: -tilt.y * 0.17 * f, roll: lie * (1 - f) + off * c.jr * 0.012 * f, dim: 1, w: 11 * c.pace, wy: c.hand != null ? 24 : slow ? 4.3 : 10.5 * c.pace * c.quick, zeta: slow ? 0.72 : 0.6 };
    }
    if (c.role === 'laid') {
      // 躺在垫子上。后放的压着先放的。星卡亮相、拿近了看的时候暗下去
      const [X, Y, r] = P.spots[c.i];
      const j = fan.indexOf(c.i);
      return { ...onMat(X, Y, L.leaf * (0.6 + j)), h: c.h, yaw: 0, pitch: -mat.tilt, roll: r, dim: mode === 'star' ? 0.42 : 0.82 * spot, w: 8.5 * c.quick, zeta: 0.86 };
    }
    // 收回：星卡转正、放大成原画；别的合拢，退到它背后
    if (c.star) return { x: cx, y: cy, z: 0, h: h0, yaw: 0, pitch: 0, roll: 0, dim: 1, w: 6.5, zeta: 1 };
    if (M > 1) return stacked(P, c);
    return { x: cx, y: cy, z: -0.4, h: c.h * c.fit * 0.9, yaw: 0, pitch: 0, roll: 0, dim: 0.7, w: 7, zeta: 0.9 };
  };
  const chase = (c, to, dt) => {
    const s = zero();
    for (const k of KEYS) {
      [s.v, s.d] = [c.v[k], c.d[k]];
      spring(s, to[k], ((k === 'yaw' || k === 'roll') && to.wy) || to.w, to.zeta, dt);
      [c.v[k], c.d[k]] = [s.v, s.d];
    }
  };
  const put = (c, to) => {
    for (const k of KEYS) [c.v[k], c.d[k]] = [to[k], 0];
    c.set = true;
  };
  /** 亮出正面的那一下 */
  const reveal = (c) => {
    c.seen = true;
    c.ran = 0;
    c.flash = rite(c).flash;
    if (c.flash > 0.6) push.d -= 0.5 * c.flash * live;
    flipped = clock;
    c.star ? hear.star() : hear.chime({ step: c.i, tier: c.tier });
    if (c.star || many) call(c, c.star ? 0.7 : 0.35);
    if (kit.ui) kit.hint(kit.t('card', [kit.pics[c.pic].name, c.tier + ' ' + kit.t(c.kind)].filter(Boolean).join(' · '), c.i + 1, N), 2.8);
    main();
  };
  const unzoom = () => {
    Object.assign(goal, { z: 1, x: 0, y: 0 });
  };
  const flipNext = () => {
    if (held >= 0) {
      const h = cards[held];
      Object.assign(h, { role: 'laid', down: false });
      fan.push(h.i);
      hear.deal({ pan: pan(h.v.x) });
    }
    const c = cards[top++];
    held = c.i;
    Object.assign(c, { role: 'held', age: 0, seen: false, pace: taps > 0 ? 2.4 : 1, hand: null });
    unzoom();
    rung = 0;
    flipped = clock;
    if (c.star) {
      [mode, since, taps] = ['star', 0, 0];
      kit.hint('');
    } else if (rite(c).hold > 0.3) hear.charge({ tier: c.tier, dur: rite(c).hold / c.pace });
    else hear.flip({ land: (rite(c).hold + 0.3) / c.pace, pan: 0.15 * c.side });
    main();
  };
  /** 合影时把身后的一张换到前面：两张一起翻身，侧过来只剩一条线的时候对调，谁也不用从谁身上穿过去 */
  const swap = (i) => {
    if (trade) turnover();
    trade = { t: 0, i };
    hear.flip({ land: 0.3 });
  };
  const turnover = () => {
    if (trade.done) return;
    trade.done = true;
    const pair = [cards[held], cards[trade.i]];
    fan[fan.indexOf(trade.i)] = held;
    [pair[0].role, pair[1].role, held] = ['fan', 'held', trade.i];
    pair[1].age = 9;
    lineup([held, ...fan]);
    for (const c of pair) {
      put(c, aim(c));
      [c.v.yaw, c.d.yaw] = [-Math.PI / 2, 9];
    }
    if (many && !leaving) call(pair[1], 0.15);
  };
  /** 一块板子在屏幕上盖住了这一点没有。v 是看上去的位置和三个角度，w、h 是它多大 */
  const covers = ([x, y], v, w, h) => {
    const [dx, dy] = [x - v.x, y - v.y];
    const [co, si] = [Math.cos(v.roll), Math.sin(v.roll)];
    const k = 1 / (1 - v.z / D);
    return Math.abs(dx * co + dy * si) < (w * k * Math.abs(Math.cos(v.yaw))) / 2 + 0.01 && Math.abs(dy * co - dx * si) < (h * k * Math.cos(v.pitch)) / 2 + 0.01;
  };
  const hit = (c, p) => covers(p, c.v, c.v.h * c.a, c.v.h);
  /** 合影时指着哪张，从前往后找 */
  const touching = (p = where()) => [held, ...[...fan].reverse()].find((i) => hit(cards[i], p));
  /** 台上指着哪一包 */
  const pointing = (p = where()) =>
    packs.find((q) => {
      const v = onTable(q);
      const [x, y] = flat([v.x, v.y, v.z]);
      return q.off.v < 0.2 && covers(p, { ...v, x, y }, q.L.pack * q.s * q.a, q.L.pack * q.s * 1.06);
    });
  // 按下去会捏住什么：包的上半截（撕，红包是掀）、下半截（转着看），或者牌堆最上面那张（用手翻）
  const grabs = (x, y) => {
    if (mode === 'pack' && pack && !puller) {
      const [dx, dy] = [Math.abs(x - pack.x), y - pack.y];
      const front = Math.cos(spin.v) > 0.6;
      const low = shell(P).up ? 0.1 * pack.h - 0.18 * Math.min(pack.w, pack.h) : 0.22 * pack.h; // 红包：整片封舌连着火漆
      if (front && dx < pack.w * 0.62 && dy > low && dy < pack.h * 0.64) return 'seam';
      return !tear && dx < pack.w * 0.55 && Math.abs(dy) < pack.h * 0.6 ? 'body' : null;
    }
    return mode === 'deck' && held < 0 && !taps && cards[top].C && hit(cards[top], [x, y]) ? 'card' : null;
  };

  /** 松开手里翻着的卡：过半了自己翻过去，没过半弹回来。返回刚才有没有在翻 */
  const letGo = () => {
    const c = cards[top];
    drag = null;
    if (c?.hand == null) return false;
    if (c.hand > 0.5) {
      [held, c.hand] = [c.i, null];
      top++;
      flipped = clock;
      if (c.star) [mode, since, c.age, rung] = ['star', 0, 2, 2];
      else c.age = 9;
      hear.flip({ land: 0.2, pan: 0.15 * c.side });
      main();
    } else Object.assign(c, { role: 'pile', hand: null });
    return true;
  };

  /* ── 走一步 ── */
  /** 手上这包从头来：没撕、没翻 */
  const renew = () => {
    [since, rate, tear, tearTo, tearGoal, way, ripped, ripAt, top, held, taps, flipped, rung, shim, spinTo] = [0, 1, 0, 0, 0, 0, 0, 0, 0, -1, 0, clock, 0, 0, 0];
    [grip, puller, twist, drag, eager, trade] = [null, null, null, null, false, null];
    [close, leaving] = [false, false];
    fan = [];
    snag = 0.02;
    husk = null;
    bits.length = 0;
    for (const s of [pull, push, spin, lean.x, lean.y, lean.r]) Object.assign(s, zero());
    Object.assign(cam, { z: 1, x: 0, y: 0, still: 0 });
    unzoom();
    for (const c of cards) {
      c.fine?.tex.drop();
      Object.assign(c, { role: 'in', age: 0, seen: false, flash: 0, ran: 0, pace: 1, hand: null, set: false, down: true, fine: null, home: null });
    }
    hear.heavy(N, shell(P).up);
  };
  const reset = () => {
    take(packs[0]);
    [clock, want, turned, far, cheered] = [0, false, 0, 0, false];
    roll = kit.rng(spec.seed + 5);
    Object.assign(tilt, { x: 0, y: 0 });
    Object.assign(hand, { x: 0, y: 0 });
    for (const p of packs) Object.assign(p, { open: false, t: p.k ? -99 : 9, from: null, hot: zero(), off: zero(), landed: true });
    for (const p of packs) take(p), renew();
    take(packs[0]);
    renew();
  };
  const begin = () => {
    if (mode !== 'pic') return;
    if (!ready()) {
      want = true;
      if (kit.ui) kit.hint(kit.t('busy'));
      return;
    }
    reset();
    [mode, stage, spot] = ['puff', 0, 1];
    turned = 0.55;
    kit.hint('');
    hear.puff();
    main();
  };
  const stagger = Math.min(0.14, 1.4 / M); // 隔多久摆一包
  /** 摆上拆包台：手上这包放下去，别的一包包滑进来 */
  const deal = () => {
    leave(P, 0.75);
    packs.forEach((p, i) => {
      if (i) Object.assign(p, { t: -0.35 - stagger * i, from: null, landed: false });
      else p.landed = false;
    });
    [mode, since, rate] = ['table', 0, 1];
    main();
  };
  /** 拿起一包：没拆的拿到手上，拆过的摊开再看一遍 */
  const pick = (p) => {
    if (mode !== 'table' || p.t < 0) return;
    shut = false;
    away(p);
    if (p.open) {
      take(p);
      Object.assign(p, { open: false, again: true });
      p.hot.v = 0;
      top = N;
      fan = cards.slice(0, -1).map((c) => c.i);
      held = N - 1;
      [close, leaving, trade] = [false, false, null];
      for (const c of cards) Object.assign(c, { role: c.star ? 'held' : 'fan', age: 9, seen: true });
      hear.pickup({ pan: pan(p.x0), paper: shell(p).up });
      hear.heavy(N, shell(P).up);
      return together();
    }
    leave(p, 0.7);
    take(p);
    renew();
    [mode, since] = ['pack', 0];
    turned = clock + 0.35;
    hear.pickup({ pan: pan(p.x0), paper: shell(p).up });
    kit.hint(kit.t('packed', p.name, N), 2.4);
    lineup();
    print();
    main();
  };
  /** 还没撕就放回去，换一包 */
  const unpick = () => {
    leave(P, 0.6);
    P.landed = false;
    [mode, since, rate, eager] = ['table', 0, 1, false];
    hear.pinch({ pan: 0 });
    main();
  };
  /** 看完了：摞好，放回台上 */
  const stow = () => {
    if (mode !== 'show' && mode !== 'star') return;
    if (starFirst(stow)) return;
    [mode, since, rate, rung, close, trade] = ['stow', 0, 1, 0, false, null];
    for (const c of cards) c.role = 'stack';
    kit.hint('');
    hear.gather();
    main();
  };
  /** 前面的不是星卡：先换回来，换好了再接着做 next */
  const starFirst = (next) => {
    unzoom();
    if (held === N - 1) return (leaving = false);
    [leaving, close] = [next, false];
    if (trade?.i !== N - 1) swap(N - 1);
    return true;
  };
  const homely = (c) => foil.card({ ...c.C.F, art }, { kind: c.kind, tier: c.tier, a: art.w / art.h, crop: c.crop, like: c.C });
  /** 收回画里：星卡铺平，变回原画 */
  const revert = () => {
    if (!art) {
      // 盲盒里原画排在最后画，还没好就等一等
      late = true;
      if (kit.ui) kit.hint(kit.t('busy'), 2);
      return void print();
    }
    late = false;
    if (mode === 'table') {
      if (!packs[0].open) return;
      take(packs[0]);
      away(P);
      held = N - 1;
    } else {
      if (mode === 'star' && N === 1) together(); // 只有一张：不用合影
      if (mode !== 'show' || starFirst(revert)) return;
    }
    [mode, since, rate, close, trade] = ['back', 0, 1, false, null];
    const c = cards[N - 1];
    // 最后要和原画一个像素都不差：换成正好是屏幕大小的那张贴图
    c.home = homely(c);
    for (const o of cards) o.role = 'home';
    kit.hint('');
    hear.settle();
    main();
  };
  function advance() {
    if (mode === 'pic') begin();
    else if (mode === 'table') {
      if (done()) return revert();
      const p = packs.find((p) => !p.open && p.t >= 0);
      if (p) pick(p);
    } else if (mode === 'puff' || mode === 'pack' || mode === 'rise') {
      // 第一下是撕；等不及又点的，每一下记一张卡，眼前这一步加快
      if (mode === 'puff' && M > 1) return void (rate = 1.8);
      if (mode === 'rise' || eager || puller) [taps, rate] = [taps + 1, 2.2];
      else if (mode === 'pack') rip();
      eager = true;
    } else if (mode === 'deck') taps++;
    else if (mode === 'star' && !cards[held].seen) rate = 3;
    else if (mode === 'star') {
      if (N > 1) together();
      else M > 1 ? stow() : revert();
    } else if (mode === 'show') M > 1 ? stow() : revert();
  }
  const together = () => {
    [mode, since, rate] = ['show', 0, 1];
    if (N > 1) {
      for (const c of cards) if (c.role === 'laid') c.role = 'fan';
      lineup([held, ...fan]);
      hear.gather();
      tip('swap', 6);
    }
    main();
  };
  // 没人管时每张看多久：张数多就都看快一点
  for (const p of packs) {
    const sum = p.cards.slice(0, -1).reduce((s, c) => s + rite(c).hold + 0.35 + rite(c).see, 0);
    p.haste = clamp(11 / Math.max(sum, 1), 0.62, 1);
  }
  const linger = (c) => rite(c).see * P.haste;

  const step = (dt) => {
    const acting = staged;
    staged = false;
    // 没人碰就自己演，一路演到收回；再等这么久重来。还没人碰过的时候少等一半
    const wait = kit.acted || blind ? spec.auto : spec.auto * 0.45; // 盲盒留给人自己拆，不早等
    const idle = !!spec.auto && !acting && !!live && !at.down && kit.idle > wait;
    // 画里的环境声：装进包里就听不见了，翻开哪张，隐约听见哪张里的
    front() ? kit.sound.scene(0.45, front().pic) : kit.sound.scene(1 - stage);
    if (mode === 'pic') {
      since += dt;
      reprint();
      if (want ? ready() : !acting && kit.due(wait)) begin();
      return;
    }
    /** 该自己往下演了：盲盒刚打开、没人动过，和停在原画上一样算；别的时候，这一步停了 rest 秒 */
    const due = (rest) => (shut ? !acting && kit.due(wait, 2.4) : idle && since > rest);
    clock += dt;
    since += dt * rate;
    const [wx, wy] = where();
    const seen = !acting && at.seen && (kit.idle < 4 || at.down);

    // 手往哪偏，卡和包就朝哪歪
    const was = [tilt.x, tilt.y];
    if (acting) [tilt.x, tilt.y] = [hand.x, hand.y];
    else if (seen) [tilt.x, tilt.y] = [clamp((wx - L.cx) / 0.42, -1, 1), clamp((wy - L.cy) / 0.42, -1, 1)];
    else [tilt.x, tilt.y] = [0.6 * live * Math.sin(clock * 0.9), 0.35 * live * Math.sin(clock * 0.63 + 1)];
    if (cam.z > 1.05) [tilt.x, tilt.y] = [tilt.x * 0.5, tilt.y * 0.5];

    /* 台上的包：一包包滑进来停住；手上拿着一包时，别的让到窗外 */
    const clear = !(mode === 'puff' || mode === 'table' || (mode === 'stow' && since > 0.2));
    const over1 = mode === 'table' && (seen || acting) ? pointing() : null;
    for (const p of packs) {
      if (p.t < 0 && p.t + dt * rate >= 0) {
        if (!p.art && !p.coat) p.t = -dt * rate - 1e-3; // 包装还没印好，等等它
        else {
          p.t = 0;
          const near = mat.under(0, -0.5)[1] - 0.75 * p.L.pack * p.s;
          p.from = { ...lying(p, 0.7 * p.x0 + 0.1 * p.jx, near, 0.9 * p.jr), dur: 0.62, dealt: true };
        }
      }
      p.t += dt * rate;
      if (!p.landed && p.from && p.t > p.from.dur * (p.from.dealt ? 0.5 : 0.8)) {
        p.landed = true;
        hear.dealt({ pan: pan(p.x0), n: p.n, paper: shell(p).up });
      }
      if (p.from && p.t >= p.from.dur) p.from = null;
      spring(p.off, clear && p !== P ? 1 : 0, 6.5, 0.95, dt);
      spring(p.hot, over1 === p ? 1 : 0, 10, 0.75, dt);
      if (p !== P && p.open) for (const c of p.cards) chase(c, stacked(p, c), dt);
    }

    if (mode === 'puff') {
      stage = ease(since / 1.2);
      if (since >= 1.5) {
        if (M > 1) deal();
        else {
          [mode, since, rate] = ['pack', 0, 1];
          tip(shell(P).up ? 'lift' : 'pull', 7);
          if (eager) rip();
        }
      }
    } else if (mode === 'table') {
      const landed = packs.every((p) => p.t > 0.6);
      if (landed && since > 0.5 && !done()) tip('choose', 7);
      if (landed && due(done() ? 3 : 1.6)) advance();
    } else if (mode === 'stow') {
      if (rung < 1 && since >= 0.5) (rung = 1), hear.putdown({ pan: pan(P.x0) });
      if (since >= 0.95) {
        P.open = true;
        [mode, since, rate] = ['table', 0, 1];
        if (P.k) for (const c of cards) foil.pare(c.C.F); // 收小了省显存；第一张画的花纹背面要用，不收
        if (done() && !cheered) {
          cheered = true;
          hear.cheer();
          if (kit.ui) kit.hint(kit.t('done'), 7);
        }
        main();
        print();
      }
    }

    if (mode === 'puff' || mode === 'pack') {
      const soft = mode === 'puff' ? ease(since / 1.5) : 1;
      const lifting = shell(P).up && tear > 0;
      const tug = !shell(P).up && (grip?.way || puller);
      const free = twist || Math.abs(spin.v) > 0.3 ? 0.3 : 1;
      spring(lean.x, (seen || acting ? tilt.x * 0.31 * free : 0) * soft * (live || 0.3) + (tug ? way * 0.1 * (tear - 0.5) : 0), 7, 0.36, dt);
      spring(lean.y, (seen || acting ? -tilt.y * 0.12 : 0) * soft * (live || 0.3) * (lifting ? 0.3 : 1) + (lifting ? (tear < STICK ? 0.5 * tear : 0.17 * ease(tear / 0.7)) : 0), 7, 0.4, dt); // 掀封舌：上边朝人带过来，看得见口子里头
      spring(lean.r, tug ? -way * 0.035 * (1 - tear) : 0, 9, 0.4, dt);
    }
    if (mode === 'pack') {
      const up = shell(P).up;
      // 转着看：拖着的时候跟手，松手停到离得近的那一面
      spring(spin, twist ? twist.to : spinTo, twist ? 26 : 8, twist ? 1 : 0.62, dt);
      if (puller && Math.abs(spin.v - spinTo) < 0.4 && !P.from) {
        puller.t += dt * rate;
        const u = clamp(puller.t / (up ? 1.3 : 1.15));
        tearTo = Math.max(tearTo, up ? (puller.from > STICK ? mix(puller.from, 1.03, ease(1.6 * u)) : peel(u)) : puller.from + (1.03 - puller.from) * haul(u));
      }
      // 涩：攒够一小段才撕开一截，每一截包都跟着一抖。红包的纸是顺的
      if (up) tearGoal = tearTo;
      else if (tearTo - tearGoal > snag) {
        tearGoal = tearTo - snag * 0.2;
        snag = 0.006 + 0.03 * roll();
        lean.x.d += way * 0.22 * live;
        lean.r.d -= way * 0.12 * live;
      }
      const past = tear >= (up ? TIP : 0.9);
      if (past) tearGoal = 1.03; // 过了九成，自己断开
      const from = tear;
      tear = clamp(tear + (tearGoal - tear) * (1 - Math.exp(-dt * (up ? (past ? 9 : 18) : past ? 26 : 20))), 0, 1);
      ripped += tear - from;
      if (up) {
        if (from < STICK && tear >= STICK) {
          // 火漆脱开的那一下：啪一声，溅出几点金屑，包跟着一弹
          lay();
          hear.unseal();
          shed(9);
          lean.y.d -= 1.1 * live;
        } else if (from < TIP && tear >= TIP) hear.turn(), shed(10, shell(P).mouth);
      } else if (ripped > 0.014 && clock - ripAt > 0.034) {
        lay();
        hear.rip({ speed: clamp(ripped / (clock - ripAt) / 1.5), pan: ((way > 0 ? tear : 1 - tear) * 2 - 1) * 0.5 });
        shed(1 + (roll() < 0.35 ? 1 : 0));
        [ripped, ripAt] = [0, clock];
      }
      spring(pull, grip?.way || puller ? 1 : 0, grip?.way || puller ? 14 : 6, 0.5, dt);
      if (tear >= 0.998) {
        lay();
        up ? shed(18, shell(P).mouth) : shed(6);
        [mode, since, tear, grip, puller, rung] = ['rise', 0, 1, null, null, 0];
        rate = taps ? 2.2 : 1;
        kit.hint('');
        up || hear.pop({ pan: way * 0.4 });
        main();
      } else if (!grip && !twist && !puller && due(1.4)) rip();
      if (shut && since > 0.9) tip(up ? 'lift' : 'pull', 7);
    }
    lay();
    if (mode === 'rise') {
      spring(pull, 0, 6, 0.5, dt);
      for (const k of [lean.x, lean.y, lean.r, spin]) spring(k, k === spin ? spinTo : 0, 6, 0.6, dt);
      if (shell(P).up && since < 0.7 && roll() < dt * 28) shed(1, shell(P).mouth); // 卡带着金箔出来
      if (rung < 1 && since >= 0.2) (rung = 1), hear.slide({ dur: 0.75 });
      if (rung < 2 && since >= 1.36) (rung = 2), hear.toss({ pan: -0.5 });
      if (since >= 1.5) {
        husk = { p: P, t: 0, at: Object.fromEntries(POSE.map((k) => [k, pack[k]])) };
        [mode, since, rate, flipped] = ['deck', 0, 1, clock];
        pack = null;
        tip('tap', 6);
        main();
      }
    }

    /* 翻卡：点一下兑现一张；正在翻的先催它翻完 */
    if (mode === 'deck') {
      const h = cards[held];
      if (idle && !taps && !drag && (!h || h.seen) && clock - flipped > (h ? linger(h) : 0.5)) taps = 1;
      if (taps > 0 && !drag) {
        if (h && !h.seen) h.pace = 2.6;
        else if (h && clock - flipped < 0.12) h.pace = 2.6;
        else if (cards[top].C) {
          taps--;
          flipNext();
        } else if (kit.ui) kit.hint(kit.t('busy'), 1);
      }
      // 憋住的那几级：憋完了才翻
      const c = cards[held];
      if (mode === 'deck' && c && !c.seen && c.hand == null && rung < 2 && rite(c).hold > 0.3 && c.age >= rite(c).hold) (rung = 2), hear.flip({ land: 0.3 / c.pace, pan: 0.15 * c.side });
    }
    const star = cards[N - 1];
    if (mode === 'star') {
      if (rung < 1 && star.age >= 0.3) (rung = 1), hear.swell({ dur: 0.9 / rate });
      if (rung < 2 && star.age >= 1.2) (rung = 2), hear.flip({ land: 0.62 / rate });
      if (star.seen && star.ran > 2.25 && (N > 1 || idle)) together();
    }
    if (mode === 'show' && idle && since > 4 && cam.z === 1 && !leaving) advance();
    if (late && art) revert();
    if (trade) {
      trade.t += dt;
      if (trade.t >= 0.15) turnover();
      if (trade.t >= 0.5) {
        trade = null;
        if (leaving) leaving();
      }
    }
    // 要亮相了：灯暗下去，人慢慢凑近；越稀有越暗、越近
    const c1 = mode === 'deck' || mode === 'star' ? cards[held] : null;
    const brew = c1 && !c1.seen && c1.hand == null ? clamp((rite(c1).hold - 0.3) / 0.9) : 0;
    spot += ((mode === 'show' && !close ? 0.8 : 1 - 0.5 * brew) - spot) * (1 - Math.exp(-dt * 4));
    spring(push, 0.07 * live * brew * clamp((c1?.age || 0) / 1.6), brew ? 3 : 7, 0.45, dt);
    far += ((mode === 'table' || mode === 'stow' || mode === 'back' ? 0 : mode === 'puff' ? 0.5 * ease(since / 1.5) : mode === 'show' ? 0.85 : 0.7) - far) * (1 - Math.exp(-dt * 5));

    const bright = front() ? front().C.F.lum : mode === 'table' || mode === 'stow' ? packs.reduce((sum, p) => sum + p.lum, 0) / M : P.lum;
    glare += (bright - glare) * (1 - Math.exp(-dt * 4));

    let sands = 0;
    spring(dusk, mode === 'star' ? 0.42 : 0.82 * spot, 8.5, 0.86, dt);
    for (const c of cards) {
      c.age += dt * rate * c.pace;
      c.flash *= Math.exp(-dt * (c.star ? 3.4 : 5));
      if (c.seen) {
        c.ran += dt * rate;
        // 流沙往哪沉：垫子朝哪边是下，卡歪过去哪边就低
        const [R, w] = [turn(c.v.yaw, c.v.pitch, c.v.roll), [0, -Math.sin(mat.tilt), -Math.cos(mat.tilt)]];
        const dot = (i) => R[i] * w[0] + R[i + 1] * w[1] + R[i + 2] * w[2];
        c.flow = c.C && mode !== 'table' && !c.flat ? foil.step(c.C, dt, [1.6 * dot(0), 1.6 * dot(3)]) || 0 : 0;
        sands = Math.max(sands, c.flow);
      }
      if (mode === 'rise' && c.role === 'in' && since >= 0.88 + 0.03 * c.i) c.role = 'pile'; // 一张张离开包，落到正中磕齐
      if (c.role === 'in') {
        if (!pack || (mode !== 'rise' && mode !== 'pack')) continue;
        const to = inside(c);
        for (const k of KEYS) [c.d[k], c.v[k]] = [c.set ? (to[k] - c.v[k]) / dt : 0, to[k]];
        c.set = true;
        continue;
      }
      const to = aim(c);
      if (rate > 1) [to.w, to.wy] = [to.w * 1.7, (to.wy || to.w) * 1.7];
      if (trade && !trade.done && (c.i === held || c.i === trade.i)) {
        c.v.yaw = (Math.PI / 2) * clamp(trade.t / 0.15) ** 1.5; // 侧过来
        c.d.yaw = 9;
        continue;
      }
      chase(c, to, dt);
      // 摊在垫子上停稳了：钉住，明暗跟着大家一起变，几张就能并成一层画（见 flatten）
      const calm = (k) => k === 'dim' || (Math.abs(c.v[k] - to[k]) < 3e-4 && Math.abs(c.d[k]) < 3e-3);
      c.flat = c.role === 'laid' && c.down && !(c.flow > 0.004) && KEYS.every(calm) && (c.flat || Math.abs(c.v.dim - dusk.v) < 0.004);
      if (c.flat) put(c, { ...to, dim: dusk.v });
      if (c.role === 'held' && !c.seen && Math.abs(c.v.yaw) < Math.PI / 2 && c.hand == null) reveal(c);
      if (c.role === 'laid' && !c.down && mat.height(c.v.y * (1 - c.v.z / D), c.v.z) < 0.05) (c.down = true), hear.lay({ pan: pan(c.v.x) });
    }
    if (mode === 'deck' && cards[held]?.seen && clock - flipped > 2.8 && !acting) tip('tilt', 5);

    // 空包和撕下来的箔屑：飘着翻着落到垫子上；星卡要亮相了，都扫走
    if (husk && (mode === 'deck' ? 0 : (husk.t += dt)) > 0.7) husk = null;
    for (const b of bits) {
      b.t += dt;
      if (b.down) continue;
      const f = Math.exp(-dt * 4.5);
      [b.vx, b.vy, b.vz] = b.light ? [b.vx * f + 0.9 * Math.sin(b.rx * 0.5) * dt, (b.vy - 1.15 * dt) * f, (b.vz - 0.5 * dt) * f] : [b.vx * f + 0.35 * Math.sin(b.rx) * dt, (b.vy - 5.2 * dt) * f, (b.vz - 1.2 * dt) * f];
      [b.x, b.y, b.z] = [b.x + b.vx * dt, b.y + b.vy * dt, b.z + b.vz * dt];
      [b.rx, b.ry] = [b.rx + b.wx * dt, b.ry + b.wy * dt];
      const up = mat.height(b.y, b.z);
      if (up < 0.004) Object.assign(b, { down: true, y: b.y - up * Math.sin(mat.tilt), z: b.z - up * Math.cos(mat.tilt), rx: -mat.tilt + 0.25 * b.vx, ry: 0.4 * b.vx });
    }

    if (mode === 'back') {
      stage = 1 - ease((since - 0.35) / 0.95);
      if (since >= 1.6) {
        [mode, since, stage, husk] = ['pic', 0, 0, null];
        bits.length = 0;
        if (spec.once) kit.tell('done');
        main();
      }
    }

    // 凑近看：停稳了补一张更细的画面
    const f = 1 - Math.exp(-dt * 12);
    cam.x += (goal.x - cam.x) * f;
    cam.y += (goal.y - cam.y) * f;
    cam.z = Math.abs(goal.z - cam.z) < 1e-3 ? goal.z : cam.z + (goal.z - cam.z) * f;
    cam.still = cam.z === goal.z ? cam.still + dt : 0;
    const hero = front();
    const fuzzy = () => cards[held] === hero && (goal.z > 1.25 || (hero.C?.F.pared && mode === 'show'));
    if (hero && cam.still > 0.25 && !hero.fine && !hero.fining && fuzzy()) refine(hero, fuzzy);
    for (const c of cards) {
      if (c.fine && (c !== hero || (cam.z < 1.02 && !c.C.F.pared))) {
        c.fine.tex.drop();
        c.fine = null;
      }
    }

    // 箔面晃得快，细细地响一点；流沙流着，沙沙地响
    const speed = hero ? Math.hypot(tilt.x - was[0], tilt.y - was[1]) / Math.max(dt, 1e-3) : 0;
    const level = clamp(speed * 0.06, 0, 0.1);
    if (Math.abs(level - shim) > 0.012 || (!level && shim)) kit.sound.bed('shimmer', (shim = level));
    const flow = mode === 'back' || mode === 'stow' ? 0 : clamp(sands * 4 - 0.15);
    if (Math.abs(flow - sandy) > 0.05 || (!flow && sandy)) hear.wind((sandy = flow));
    const night = stage > 0.5;
    if (night !== dark) kit.tone((dark = night) ? false : undefined);
  };
  /** 凑近了、存大图时画要清楚：按现在的大小再画一张，手机上不超过 400 万像素。wanted：画好时还要不要 */
  const refine = async (c, wanted) => {
    const pic = kit.pics[c.pic];
    const F = c.C.F;
    const shown = ((c.h * c.fit * c.a) / (1 - NEAR / D)) * goal.z * kit.H; // 卡面现在有多少像素宽
    const k = Math.min(shown / c.crop[2] / pic.w, Math.sqrt((kit.low ? 4e6 : 12e6) / (pic.w * pic.h)), kit.maxTex / Math.max(pic.w, pic.h));
    if (c.fine || k * pic.w < F.art.w * 1.2) return;
    c.fining = true;
    try {
      const tex = solid(await lend(c.pic, () => kit.sheet(c.pic, k, { filter: 'mip' })), c.pic, 'mip');
      if (wanted() && !c.fine) c.fine = { tex, C: foil.card({ ...F, art: tex }, { kind: c.kind, tier: c.tier, a: c.C.a, crop: c.crop, like: c.C }) };
      else tex.drop();
    } catch (e) {
      fail(e);
    }
    c.fining = false;
  };

  /* ── 画 ── */
  let heap = []; // 这一帧要画的，从下往上一样一层
  /** 往上添一层。solid：只写远近的那一遍怎么画，不透明的东西才给 */
  const layer = (draw, solid) => heap.push({ draw, solid });
  /** 一层层画出来。先把不透明的那几样的里面写进深度，远近就是排第几层；再从下往上画，被上面盖住的像素，显卡不等算颜色就丢了 */
  const flush = () => {
    const list = heap;
    heap = [];
    const pass = (key) =>
      list.forEach((l, i) => {
        if (!l[key]) return;
        const at = 1 - (i + 1) / (list.length + 1);
        gl.depthRange(at, at);
        l[key]();
      });
    scene.bind();
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.colorMask(false, false, false, false);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    pass('solid');
    gl.colorMask(true, true, true, true);
    gl.depthMask(false);
    pass('draw');
    gl.disable(gl.DEPTH_TEST);
    gl.depthRange(0, 1);
    gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
  };
  const view2 = () => [(2 * kit.H) / kit.W, 2];
  const glow = (p, size, col, ray = 0) => GLOW.set({ uC: p, uSize: size, uView: view2(), uD: D, uCol: col, uRay: ray }) && gl.drawArrays(gl.TRIANGLES, 0, 6);
  const burst = (c) => c.flash * clamp(c.ran / 0.07); // 亮相那一下现在多亮：跟着卡面转过来亮起，不是啪地一闪
  /** 这张卡现在摆在哪、怎么转 */
  const placeOf = (c, u = 0) => {
    const v = c.v;
    const to = u ? aim(c) : v;
    const m = (key) => mix(v[key], to[key], u);
    const k = 1 - m('z') / D;
    const near = c.role === 'laid' ? 1 : cam.z * (1 + push.v * (1 - u));
    return { x: ((m('x') - L.cx) * near + L.cx + cam.x) * k, y: ((m('y') - L.cy) * near + L.cy + cam.y) * k, z: m('z'), h: m('h') * near, R: turn(m('yaw'), m('pitch'), m('roll')), bend: (live * (1 - u) * clamp(c.d.yaw / 13, -1, 1) * 0.21) / (c.h * c.a) };
  };
  /** 这包的卡背是什么底色 */
  const under = (p) => p.cover?.deep || deep;
  /** 一张卡从下到上：影子、光晕、卡、星芒 */
  const card = (c, dim = c.v.dim) => {
    const C = (mode === 'back' && c.home) || c.fine?.C || c.C || c.blank;
    if (!C) return;
    const home = mode === 'back' && c.star;
    // 收回的最后一段：不等弹簧慢慢靠拢，直接落到原画的位置上
    const u = home ? ease((since - 0.9) / 0.6) : 0;
    const e = home ? 1 - ease((since - 0.2) / 0.9) : 1;
    const place = placeOf(c, u);
    const { hold, run: long, tell } = rite(c);
    const hot = c.role === 'held' && mode !== 'show';
    const from = c.star ? 0.3 : 0.15;
    const run = !hot ? -1 : !c.seen ? (hold > 0.3 && c.hand == null && c.age > from ? clamp((c.age - from) / (hold - from)) : -1) : c.ran < long ? c.ran / long : -1;
    const alpha = mode === 'back' && !c.star ? 1 - ease((since - 0.25) / 0.45) : 1;
    if (alpha <= 0) return;
    const hue = PACK_TIER[c.tier].hue;
    // 挨着它后面那张卡的一小圈影子
    if (mat.height(place.y, place.z) > 0.08) layer(() => foil.shadow(C, place, { alpha: 0.42 * alpha * e * stage, blur: 0.02 + 0.05 * clamp(c.v.z + 0.6), dx: 0.012, dy: -0.024 }));
    if (hot && burst(c) > 0.02) layer(() => glow([place.x, place.y, place.z - 0.02], [c.h * 1.5, c.h * 1.5], [...tone.glow.map((x, k) => mix(x, hue[k], c.star ? 0.3 : 0.75)), burst(c) * 0.3]));
    panel(C, place, { foil: e, edge: home ? 1 - ease((since - 0.45) / 0.85) : 1, run, tell, flash: burst(c) * (c.star ? 0.24 : 0.3), dim, alpha, deep: under(P) });
    if (hot && c.seen && long && c.ran < long) layer(() => foil.glints(C, place, { run: c.ran / long, t: c.ran, amount: c.star ? 1 : { SR: 0.3, SSR: 0.55, UR: 0.8, SP: 0.9 }[c.tier] || 0 }));
  };
  /** 一张卡添两层：侧面，朝着人的那一面 */
  const panel = (C, place, look) => {
    layer(() => foil.draw(C, place, { ...look, only: 'side' }));
    layer(() => foil.draw(C, place, { ...look, only: 'face' }), !(look.alpha < 1) && (() => foil.solid(C, place, look)));
  };
  /** 卡落在垫子上的影子 */
  const ground = (c) => {
    const [p, home] = [placeOf(c), mode === 'back'];
    layer(() => mat.cast(c.a, p, 0.62 * stage * (home ? 1 - ease(since / (c.star ? 1.1 : 0.6)) : 1), 0.008));
  };
  /* 摊在垫子上、停稳了的卡：画一次存成一层，以后每帧只贴上去。灯一直在变，所以存最亮时的样子，贴的时候再乘明暗 */
  const MURAL = kit.prog(
    `uniform vec4 uAt;void main(){gl_Position=vec4(mix(uAt.xy,uAt.zw,vec2(gl_VertexID&1,gl_VertexID>>1)),0.,1.);}`,
    `out vec4 o;uniform sampler2D uArt;uniform ivec2 uOff;uniform float uDim;void main(){vec4 c=texelFetch(uArt,ivec2(gl_FragCoord.xy)-uOff,0);if(c.a<=0.)discard;o=vec4(c.rgb*uDim,c.a);}`,
  );
  const mural = { T: null, key: [], x: 0, y: 0 };
  /** low 是垫子上的卡，从下往上。停稳的并成一层添上，返回还得一张张画的 */
  const flatten = (low) => {
    const n = low.findIndex((c) => !c.flat || c.flash > 0.01);
    const list = cam.x || cam.y ? [] : n < 0 ? low : low.slice(0, n);
    if (!low.length && mural.T) mural.T.drop(), Object.assign(mural, { T: null, key: [] });
    if (!list.length) return low;
    const key = [scene.w, scene.h, stage, ...list.flatMap((c) => [c.C, c.v.x, c.v.y, c.v.h])];
    if (key.length !== mural.key.length || key.some((v, i) => v !== mural.key[i])) {
      // 只存这几张占着的那一块
      let [x0, y0, x1, y1] = [scene.w, scene.h, 0, 0];
      for (const c of list) {
        const { x, y, z, h, R } = placeOf(c);
        const [w, t] = [(h * (c.a + c.rim)) / 2 + 0.04, (h * (1 + c.rim)) / 2 + 0.04]; // 影子比卡大一圈
        for (const [i, j] of [[-w, -t], [w, -t], [-w, t], [w, t]]) {
          const [X, Y] = flat([x + R[0] * i + R[3] * j, y + R[1] * i + R[4] * j, z + R[2] * i + R[5] * j]).map((v, k) => (v * kit.H + [kit.W, kit.H][k] / 2) * (scene.h / kit.H));
          [x0, y0, x1, y1] = [Math.min(x0, X), Math.min(y0, Y), Math.max(x1, X), Math.max(y1, Y)];
        }
      } // prettier-ignore
      [x0, y0] = [x0, y0].map((v) => Math.max(0, Math.floor(v)));
      const [w, h] = [Math.max(1, Math.min(scene.w, Math.ceil(x1)) - x0), Math.max(1, Math.min(scene.h, Math.ceil(y1)) - y0)];
      // 这一帧还没开始画：先画在正式的那张图上，再拷出来。另开一张画，显卡又要重备一遍活，会顿一下
      const rest = heap;
      heap = [];
      for (const c of list) ground(c), card(c, 1);
      scene.bind();
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      for (const l of heap) l.draw();
      heap = rest;
      if (mural.T?.w !== w || mural.T.h !== h) mural.T?.drop(), (mural.T = kit.tex(w, h));
      gl.bindTexture(gl.TEXTURE_2D, mural.T.tex);
      gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, x0, y0, w, h);
      Object.assign(mural, { key, x: x0, y: y0 });
    }
    layer(() => {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(null);
      const { T, x, y } = mural;
      MURAL.set({ uArt: T, uOff: [x, y], uDim: dusk.v, uAt: [x / scene.w, y / scene.h, (x + T.w) / scene.w, (y + T.h) / scene.h].map((v) => v * 2 - 1) });
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    });
    return low.slice(list.length);
  };
  /** 一叠卡：最上面一张画全，底下的只露一圈边 */
  const pile = (p) => {
    const last = p.cards[p.n - 1];
    const at = (c) => ({ x: c.v.x * (1 - c.v.z / D), y: c.v.y * (1 - c.v.z / D), z: c.v.z, h: c.v.h, R: turn(c.v.yaw, c.v.pitch, c.v.roll) });
    const alpha = mode === 'back' ? 1 - ease((since - 0.25) / 0.45) : 1;
    if (alpha <= 0) return;
    layer(() => mat.cast(last.C.a, at(last), 0.6 * alpha * stage, 0.012));
    for (const c of p.cards) {
      const look = { deep: under(p), alpha, dim: c.v.dim };
      if (c === last) panel(c.C, at(c), look);
      else if (c.C) layer(() => foil.draw(c.C, at(c), { ...look, only: 'edge' }));
    }
  };
  /** 台上的一包，或者拆完的一叠 */
  const tabled = (p) => {
    if (p.t < 0 || p.off.v > 0.97) return;
    if (p.open) return pile(p);
    if (!p.art && !p.coat) return;
    const q = packAt(p);
    layer(() => mat.cast(p.a, q, 0.62 * stage, 0.01));
    const small = !p.k && !p.coat && faces[0] && q.s < 0.8; // 第一包的画是屏幕大小的，缩小了看要用能缩的那张
    layer(() => {
      dress(p, q, { far: q.s < 0.6, dim: 1 - 0.14 * p.lum, ...(small && { art: faces[0].art }) });
      shell(p).whole();
    });
  };
  const crumbs = (down) => {
    if (!bits.length) return;
    const fade = mode === 'star' ? 1 - ease(since / 0.8) : mode === 'pack' || mode === 'rise' || mode === 'deck' ? 1 : 0;
    const [uAt, uTurn] = [new Float32Array(BITS * 4), new Float32Array(BITS * 4)];
    bits.forEach((b, i) => {
      uAt.set([b.x, b.y, b.z, b.size], i * 4);
      uTurn.set([b.rx, b.ry, b.long, b.down === down ? fade * clamp(b.t / 0.05) : 0], i * 4);
    });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(null);
    BIT.set({ uAt, uTurn, uView: view2(), uD: D, uLow: shell(P).up ? 0.7 : 0.25, uCol: (P.cover?.gold || tone.glow).map((x) => x * (down ? 0.8 : 1)) });
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, BITS);
  };
  /** 谁先画：放在垫子上的照放的先后，一叠里照叠的先后，别的照远近 */
  const depth = (c) => (c.role === 'laid' && c.down ? -5 + 0.01 * fan.indexOf(c.i) : c.role === 'pile' || c.role === 'in' ? -1 - 0.01 * c.i : c.v.z);
  const spread = () => {
    const slots = M > 1 ? packs.map((p) => [p.x0, p.y0, (p.L.pack * p.a + 0.13 * p.L.u) * p.s * 0.5, (p.L.pack + 0.35 * p.L.u) * p.s * 0.5]) : [];
    mat.spread({ face: blind ? null : faces[0], tone: tone.cloth, thread: tone.glow, slots, signs: packs.flatMap((p) => p.sign || []) });
  };
  const paint = () => {
    const v = kit.view;
    if (mode === 'pic' && !pose) {
      if (blind || ready()) spread(); // 趁还没开始先铺好
      kit.screen();
      gl.disable(gl.BLEND);
      PAGE.full({ uArt: art, uPage: page, uBox: [v.x, v.y, v.w, v.h], uRes: [kit.W, kit.H], uExact: art.w === v.w && art.h === v.h ? 1 : 0 });
      return;
    }
    const dim = pose ? 1 : stage;
    const flash = pose ? 0 : Math.max(0, ...cards.map(burst)); // 亮相的那一下，垫子和泛光都跟着亮一亮
    const hue = PACK_TIER[(cards[held] || cards[N - 1]).tier].hue;
    spread();
    scene.size(kit.W * kit.q, kit.H * kit.q);
    layer(() => {
      mat.draw({ page, stage: dim, spot: pose ? 0.7 : spot * (1 + 0.25 * flash), far: pose ? 1 : far, glow: hue.map((x) => x * flash * 0.9), at: [L.cx, L.cy] });
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(null);
    });
    if (pose) for (const c of pose) c.C && panel(c.C, c.at, { deep });
    else {
      const inhand = mode === 'puff' || mode === 'pack' || mode === 'rise';
      if (M > 1) for (const p of [...packs].sort((a, b) => b.y0 - a.y0 || a.k - b.k)) if (p !== P || (!inhand && !p.open && mode === 'table')) tabled(p);
      if (husk) {
        const [q, e] = [{ ...husk.at }, ease(husk.t / 0.7)];
        Object.assign(q, { x: q.x - 0.9 * e, y: q.y - 0.7 * e, h: husk.p.L.pack * q.s, w: husk.p.L.pack * q.s * husk.p.a, R: turn(q.yaw, q.pitch, q.roll) });
        const { p } = husk;
        layer(() => {
          mat.cast(p.a, q, 0.5 * stage, 0.012);
          dress(p, q, { tear: 1, dir: way || 1, gone: 1, full: 0, open: 0.25, dim: FAINT });
          shell(p).back();
          shell(p).front();
        });
      }
      layer(() => crumbs(true));
      const order = cards.filter((c) => c.set && (c.role !== 'in' || mode === 'rise')).sort((a, b) => depth(a) - depth(b) || b.i - a.i);
      // 压在一叠底下的只看得见边：和上面那张错开了才画全
      const buried = (c) => {
        const o = cards[c.i - 1];
        return (c.role === 'pile' || c.role === 'in') && c.i > top && o.role !== 'held' && Math.hypot(c.v.x - o.v.x, c.v.y - o.v.y) + Math.abs(c.v.h - o.v.h) < 0.012 * L.h0;
      };
      const draw = (c) => {
        if (!buried(c)) return card(c);
        const [C, place] = [c.C || c.blank, placeOf(c)];
        if (C) layer(() => foil.draw(C, place, { deep: under(P), dim: c.v.dim, only: 'edge' }));
      };
      if (mode === 'table' && P.open) pile(P);
      else if (!inhand) {
        // 放在垫子上的先画；别的，影子都落在垫子上，所以先画影子
        const [low, high] = [order.filter((c) => c.role === 'laid' && c.down), order.filter((c) => !(c.role === 'laid' && c.down))];
        for (const c of flatten(low)) ground(c), card(c);
        for (const c of high) buried(c) || ground(c);
        high.forEach(draw);
      }
      else if (lay()) {
        layer(() => {
          mat.cast(P.a, pack, 0.55 * stage * (1 - (mode === 'puff' ? 1 - ease(since / 0.8) : 0)), 0.01);
          dressed();
          if (tear > 0) shell(P).back();
          else shell(P).whole();
        });
        if (tear > 0) {
          if (mode === 'rise') order.forEach(draw);
          layer(() => {
            dressed();
            shell(P).front();
            shell(P).strip();
          });
        }
        const g = shell(P).up ? null : hinting(); // 红包的亮光在金线和火漆上走，自己画
        if (g !== null) {
          const [x, y, z] = shell(P).seam(g);
          layer(() => {
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            glow([x, y, z + 0.01], [0.085 * L.h0, 0.05 * L.h0], [...tone.glow, 0.55 * Math.sin((Math.PI * (since % 2.8)) / 0.8)], 1.6);
          });
        }
      }
      layer(() => {
        crumbs(false);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindVertexArray(null);
        DUST.set({ uT: clock, uWide: kit.W / kit.H, uPx: (1 / kit.H) * kit.dpr, uCol: [...tone.glow, 0.13 * dim * spot] });
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, kit.low ? 14 : 26);
      });
    }
    flush();

    // 泛光：亮处柔化后加回来，量跟着灯走
    const amt = dim * (0.3 + 0.45 * flash) * (1 - 0.75 * glare);
    let soft = scene;
    if (amt > 0.003) {
      lit.size(scene.w / 2, scene.h / 2).bind();
      gl.disable(gl.BLEND);
      BRIGHT.full({ uSrc: scene });
      soft = kit.soften(lit, lit.w, lit.h, kit.q < 1 ? 2 : 3, 'pack');
    }
    kit.screen();
    gl.disable(gl.BLEND);
    MIXED.full({ uScene: scene, uBloom: soft, uAmt: amt > 0.003 ? amt : 0 });
  };

  const rest = () => {
    reset();
    [mode, stage, spot, pack, late, shut] = ['pic', 0, 1, null, false, blind];
    if (blind) {
      // 一打开就是没拆的包：拿在手上，或者几包都摆在台上
      [mode, stage, far] = [M > 1 ? 'table' : 'pack', 1, M > 1 ? 0 : 0.7];
      for (const p of packs) p.t = 9;
      lay();
    }
    if (blind !== dark) kit.tone((dark = blind) ? false : undefined);
    main();
  };
  const size = async (settled, frozen) => {
    measure();
    if (mode === 'show') lineup([held, ...fan]);
    if (husk) Object.assign(husk.at, dumped(husk.p));
    for (const p of packs) if (p.open) for (const c of p.cards) put(c, stacked(p, c));
    if (frozen && mode !== 'pic') {
      // 存图时时钟停着，弹簧不会走：直接摆到新的位置，歪着的角度不动；眼前这张按新的大小画细
      lay();
      for (const c of cards) {
        const to = c.set && (c.role !== 'in' ? aim(c) : pack && inside(c));
        if (to) for (const k of ['x', 'y', 'z', 'h', 'roll']) [c.v[k], c.d[k]] = [to[k], 0];
      }
      if (front()) await refine(front(), () => true);
    }
    if (!settled) return;
    if (mode !== 'show') lineup();
    await Promise.all([art && original(), dressUp()]);
  };

  /* ── 演示：开包（盲盒一上来就是包）→（摆台、挑一包）→ 转过来看厚薄 → 撕 → 一张张翻 → 星卡 → 合影 →（放回去）→ 收回 ── */
  const T = { open: 0.8, held: blind ? 1.1 : 2.4 };
  if (M > 1) {
    T.look = blind ? 0.7 : T.held + 0.75 + M * stagger;
    T.pick = T.look + 1.9;
    T.held = T.pick + 0.8;
  }
  T.turn = T.held + 0.25;
  T.tear = T.turn + 1.7;
  T.torn = T.tear + (shell(packs[0]).up ? 1.7 : 1.25);
  T.deck = T.torn + 1.9;
  T.star = T.deck;
  T.flips = packs[0].cards.slice(0, -1).map((c) => {
    const at = T.star;
    T.star += rite(c).hold + 0.35 + rite(c).see * packs[0].haste;
    return at;
  });
  T.show = T.star + 4.1;
  T.back = T.show + 2.2;
  if (M > 1) {
    T.stow = T.back;
    T.back = T.stow + 2.9;
  }
  T.end = T.back + 1.6 + 0.8;
  let cue = -1;
  let from = null; // 演示掀红包：手指从多高开始
  /** 演示时手指放到世界坐标的这一点 */
  const point = (x, y, down) => kit.fake(((x + kit.W / kit.H / 2) * kit.H - kit.view.x) / kit.view.k, ((0.5 - y) * kit.H - kit.view.y) / kit.view.k, down);
  /** 松开封口。红包：火漆脱开了就自己翻过去，还粘着就弹回去 */
  const drop = () => {
    const lifted = grip?.way && shell(P).up;
    grip = null;
    if (lifted && mode === 'pack') tear > STICK ? rip() : (tearTo = tearGoal = 0);
  };
  /** 松开转着的包：停到离得近的那一面，甩得快就多转半圈 */
  const settleSpin = () => {
    if (!twist) return;
    spinTo = Math.PI * Math.round((spin.v + clamp(spin.d * 0.1, -1.2, 1.2)) / Math.PI);
    twist = null;
  };
  /** 接着要用的卡、包装还没印好 */
  const lack = () =>
    !broken &&
    (blind
      ? mode === 'pic' || mode === 'show' || (mode === 'table' && done()) ? !art : mode !== 'pack' && mode !== 'table' && !cards[Math.min(top, N - 1)].C
      : !faces[0] || ((mode === 'puff' || mode === 'table') && packs.some((p) => !p.art && !p.coat)) || (mode !== 'pic' && !cards[Math.min(top, N - 1)].C)); // prettier-ignore
  return {
    step,
    paint,
    rest,
    size,
    quiet: () => mode === 'pic' && !want,
    waiting: () =>
      lack() &&
      (async () => {
        while (lack() && (printer || todo())) await (print(), printing);
      })(),
    move(at) {
      const d = [at.px - (move.x ?? at.px), at.py - (move.y ?? at.py)];
      moved += Math.hypot(...d);
      [move.x, move.y] = [at.px, at.py];
      if (!at.down) return void (kit.cv.style.cursor = grabs(...where()) ? 'grab' : (mode === 'show' && touching() !== undefined) || (mode === 'table' && pointing()) ? 'pointer' : '');
      if (grip && mode === 'pack') {
        const [t, up] = [along(), shell(P).up];
        if (!grip.way && (up ? grip.py - at.py : Math.abs(at.px - grip.px)) > 6 * kit.dpr) {
          // 往哪边拉就从哪头撕；撕过的只能接着撕。红包只能往上掀
          grip.way = way ||= up ? 1 : Math.sign(at.px - grip.px);
          grip.from = tear;
          grip.at = way > 0 ? grip.t : 1 - grip.t;
          shut = false;
          kit.hint('');
        }
        if (grip.way && up) tearTo = clamp(grip.from + LIFT * (t - grip.at), 0, 1.03); // 跟着手，往回放也跟着落
        else if (grip.way) {
          const p = way > 0 ? t : 1 - t;
          // 捏在没撕到的地方：按拉了多远算，拉到头正好撕完
          tearTo = Math.max(tearTo, Math.min(1.03, grip.at > grip.from ? grip.from + ((p - grip.at) / Math.max(0.25, 1 - grip.at)) * (1 - grip.from) : p));
        }
      } else if (twist && mode === 'pack') {
        // 横着拖过一个包宽，正好翻到背面
        twist.to = twist.from + (((at.px - twist.px) / kit.H) * Math.PI) / (1.1 * pack.w);
      } else if (drag) {
        // 用手翻：角度跟着手指
        const c = cards[top];
        const dx = (at.px - drag.px) / kit.H;
        if (c.hand == null && Math.abs(dx) > 0.012) {
          Object.assign(c, { role: 'held', age: 0, seen: false, pace: 1, side: -Math.sign(dx) });
          c.v.yaw = Math.PI * c.side;
          kit.hint('');
        }
        if (c.role === 'held') c.hand = clamp(Math.abs(dx) / (c.h * c.a * 1.25));
      } else if (cam.z > 1.02 && cards[held]) {
        // 放大以后拖着看别处
        const c = cards[held];
        const far = ((cam.z - 1) * c.h * c.fit) / (1 - NEAR / D) / 2;
        goal.x = clamp(goal.x + d[0] / kit.H, -far * c.a, far * c.a);
        goal.y = clamp(goal.y - d[1] / kit.H, -far, far);
      }
    },
    press(at) {
      moved = 0;
      [move.x, move.y] = [at.px, at.py];
      const [x, y] = where();
      letGo();
      const on = grabs(x, y);
      kit.cv.style.cursor = on ? 'grabbing' : '';
      if (on === 'seam') grip = { px: at.px, py: at.py, t: along() };
      else if (on === 'body') twist = { px: at.px, from: spin.v, to: spin.v };
      else if (on === 'card') drag = { px: at.px };
      if (on === 'seam' || on === 'body') hear.pinch({ pan: pan(x) });
    },
    release() {
      kit.cv.style.cursor = '';
      const tore = grip?.way;
      const on = twist || grip;
      drop();
      settleSpin();
      if (letGo()) return;
      if (tore || moved > 8 * kit.dpr) return;
      if (mode === 'table') {
        const p = pointing();
        return p && pick(p);
      }
      if (mode === 'pack' && !puller) {
        if (P.from) return;
        // 背朝人的时候点一下，转回正面；没撕就点空处，放回台上
        if (Math.cos(spin.v) < 0) return void (spinTo = 2 * Math.PI * Math.round(spin.v / (2 * Math.PI)));
        if (M > 1 && !tear && !on) return unpick();
      }
      if (mode === 'show') {
        if (cam.z > 1.02) return unzoom();
        const i = touching();
        if (N > 1 && (close || i === held)) {
          close = !close;
          return hear.deal({ pan: 0 });
        }
        return i === undefined ? advance() : i !== held && swap(i);
      }
      advance();
    },
    leave() {
      drop();
      settleSpin();
      letGo();
      kit.cv.style.cursor = '';
    },
    wheel(d) {
      const c = front();
      if (!c) return;
      // 合影时先拿近，再放大；缩回到头就放回去
      if (mode === 'show' && N > 1 && !close) return void (close = d < 0);
      const z = clamp(goal.z * Math.exp(-clamp(d, -240, 240) * 0.0024), 1, 4);
      if (z < 1.004) {
        if (goal.z === 1) close = false;
        return unzoom();
      }
      // 指着的那一点别动
      const [x, y] = where();
      const far = ((z - 1) * c.h * c.fit) / (1 - NEAR / D) / 2;
      goal.x = clamp(x - L.cx - ((x - L.cx - goal.x) / goal.z) * z, -far * c.a, far * c.a);
      goal.y = clamp(y - L.cy - ((y - L.cy - goal.y) / goal.z) * z, -far, far);
      goal.z = z;
    },
    /** 网页上这一点是第几张卡（合影时）、第几包（台上），测试用 */
    who: (x, y) => {
      const p = [(x * kit.dpr - kit.W / 2) / kit.H, (kit.H / 2 - y * kit.dpr) / kit.H];
      return mode === 'table' ? pointing(p)?.k : touching(p);
    },
    state() {
      const css = ([x, y]) => [(x * kit.H + kit.W / 2) / kit.dpr, (kit.H / 2 - y * kit.H) / kit.dpr].map(Math.round);
      return {
        mode, close, since: +since.toFixed(2), tear: +tear.toFixed(3), way, top, held, n: N, fan: fan.join(), taps, zoom: +cam.z.toFixed(2), stage: +stage.toFixed(3), spin: +spin.v.toFixed(2),
        ready: faces.filter(Boolean).length, printing: !!printer, fine: !!cards[held]?.fine, seam: pack && [0, 1].map((t) => css(flat(shell(P).seam(t)))), pack: P.k, box: pack && [...css([pack.x, pack.y]), Math.round((pack.w * kit.H) / kit.dpr), Math.round((pack.h * kit.H) / kit.dpr)],
        packs: packs.map((p) => ({ n: p.n, open: p.open, down: p.t > 0.6, at: M > 1 ? css(flat(mat.onto(p.x0, p.y0))) : null })),
      }; // prettier-ignore
    },
    demo: {
      seconds: T.end,
      look: M > 1 ? [T.look + 0.6, T.show + 1.5] : [T.show + 1.5],
      run(t, dt) {
        staged = true;
        kit.idle = 0;
        if (t < dt) {
          cue = -1;
          from = null;
          if (kit.at.down) (moved = 1e9), kit.fake(kit.at.x, kit.at.y, false); // 上一遍停在手指还按着的时候
        }
        const on = (k, when) => t >= when && cue < k && ((cue = k), true);
        const { w, h } = kit.pics[0];
        if (!blind && on(0, T.open)) {
          kit.fake(w / 2, h / 2, true);
          kit.fake(w / 2, h / 2, false);
        }
        // 台上：先指指最后一包，再拿第一包
        if (M > 1 && mode === 'table' && t >= T.look && t < T.pick + 0.2 && cue < 2) {
          const [a, b] = [packs[M - 1], packs[0]].map((p) => flat(mat.onto(p.x0, p.y0)));
          const e = ease((t - T.look - 0.8) / 0.7);
          point(mix(a[0], b[0], e), mix(a[1], b[1], e), on(1, T.pick) ? true : undefined);
          if (cue === 1) point(...b, false), (cue = 2);
        }
        // 拿在手上转过去一点，看看有多厚
        if (mode === 'pack' && pack && t >= T.turn && t < T.tear) {
          const u = (t - T.turn) / 1.05;
          if (u < 1) point(pack.x + 0.36 * pack.w * Math.sin(Math.PI * Math.min(1, u * 0.72)), pack.y - 0.12 * pack.h, on(3, T.turn) ? true : undefined);
          else if (on(4, T.turn + 1.05)) kit.fake(kit.at.x, kit.at.y, false);
        }
        // 手指捏住左上角，沿封口拉到右上：中途顿一下
        if (mode === 'pack' && pack && t >= T.tear) {
          const u = clamp((t - T.tear) / (T.torn - T.tear));
          const [a, b] = [0, 1].map((k) => flat(shell(P).seam(k)));
          const [x, y] = shell(P).up ? [a[0], mix(from ??= a[1], b[1], (1.04 * peel(u)) / LIFT)] : flat(shell(P).seam(clamp(haul(u) * 1.06 - 0.02, -0.02, 1.04)));
          point(x, y - 0.012, on(5, T.tear) ? true : undefined);
        } else if (cue === 5 && mode !== 'pack') {
          cue = 6;
          kit.fake(kit.at.x, kit.at.y, false);
        }
        T.flips.forEach((when, k) => on(10 + k, when) && advance());
        if (on(60, T.star)) advance();
        if (M > 1 && on(61, T.stow)) stow();
        if (on(62, T.back)) revert();
        // 手的偏向：每张翻开后从左晃到右，让光扫过；星卡慢慢晃一遍
        const c = cards[held];
        const s = t - T.star;
        if (t < T.deck || t >= (T.stow || T.back)) [hand.x, hand.y] = [0, 0];
        else if (t < T.star) [hand.x, hand.y] = c?.seen ? [mix(-0.8, 0.8, ease((c.ran - 0.05) / (rite(c).see * P.haste + 0.2))), 0.3 * Math.sin(c.ran * 2.3)] : [0, 0];
        else if (t < T.show) [hand.x, hand.y] = [0.85 * Math.sin(Math.max(0, s - 1.9) * 2.9) * (1 - ease((s - 3.6) / 0.5)), 0.25 * Math.sin(s * 1.4)];
        else [hand.x, hand.y] = [0.55 * Math.sin((t - T.show) * 1.9), 0.2 * Math.sin((t - T.show) * 1.3 + 1)];
      },
    },
    /** 给检查图：每张卡的正面排开，一次往左歪，一次往右歪 */
    poses: {
      count: 2,
      async show(n) {
        const all = packs.flatMap((p) => p.cards);
        const wide = L.half * 2;
        // 每张占一个方格（检查图放大的是方块），排几列格子最大
        let best = { s: 0 };
        for (let cols = 1; cols <= all.length; cols++) {
          const s = Math.min(wide / cols, 1 / Math.ceil(all.length / cols));
          if (s > best.s) best = { s, cols, rows: Math.ceil(all.length / cols) };
        }
        while (printer) await printer;
        for (const c of all) if (!c.C) await press(c.pic, best.s * kit.H);
        const list = all.map((c, i) => {
          const [x, y] = [((i % best.cols) + 0.5 - best.cols / 2) * best.s, (best.rows / 2 - Math.floor(i / best.cols) - 0.5) * best.s];
          const hh = (best.s / 1.36) * Math.min(1, 1 / c.a);
          c.at = { x, y, z: 0, h: hh, R: turn(n ? 0.32 : -0.32, 0.06, 0) };
          const [bw, bh] = [hh * c.a * 1.08 * kit.H, hh * 1.08 * kit.H];
          return { no: String(i + 1), name: `${c.tier} ${spec.words.zh?.[c.kind] || c.kind}${many && kit.pics[c.pic].name ? ' ' + kit.pics[c.pic].name : ''}`, box: [kit.W / 2 + x * kit.H - bw / 2, kit.H / 2 - y * kit.H - bh / 2, bw, bh].map((p) => p / kit.dpr) };
        });
        pose = all;
        paint();
        pose = null;
        return list;
      },
    },
  };
});
