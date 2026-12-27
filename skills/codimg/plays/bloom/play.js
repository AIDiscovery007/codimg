/* 拂花：每根草叶、每片花瓣都是一张卡片，绕着自己的根弯，长短不变。画本身一直不动，卡片让开的地方露出后面的草。
   坐标都用格子（准备时那么大，spec.grid），K 是原图一个像素占几格，U 是边长的千分之一 */

const bloomKnow = `
uniform sampler2D uPic,uPlate,uVeil,uIds,uOff,uCard;uniform vec2 uSize;uniform vec3 uBg;
ivec2 at(ivec2 q){return clamp(q,ivec2(0),ivec2(uSize)-1);}
// 这一格是谁的（x），它让开以后是谁的（y）
vec2 who(ivec2 q){vec4 t=floor(texelFetch(uIds,at(q),0)*255.+.5);return vec2(t.x+t.y*256.,t.z+t.w*256.);}
vec4 card(int k,int n){int i=k*2+n;return texelFetch(uCard,ivec2(i&255,i>>8),0);}
// 画边外面照着边翻过来，不拖成一道道
vec2 fold(vec2 p){p=abs(p);return (uSize-abs(uSize-p))/uSize;}
vec3 pic(vec2 p){vec4 c=texture(uPic,fold(p));return mix(uBg,c.rgb,c.a);}
// 花都搬走以后的画：挖过的地方是补的，别处还是原画
vec3 bare(vec2 p){vec2 u=fold(p);return mix(pic(p),texture(uPlate,u).rgb,texture(uVeil,u).r);}
float part(vec2 f,ivec2 d){return (d.x>0?f.x:1.-f.x)*(d.y>0?f.y:1.-f.y);}`;

const bloomFloor = `in vec2 v;out vec4 o;${bloomKnow}
void main(){
  vec2 g=v*uSize;vec3 c=bare(g);
  vec2 b=g-.5;ivec2 i=ivec2(floor(b));vec2 f=b-vec2(i);
  float gone=0.,top=0.;ivec2 best=i;
  for(int n=0;n<4;n++){ivec2 d=ivec2(n&1,n>>1);float k=who(i+d).x;if(k<.5)continue;
    float m=mod(card(int(k),0).x,2.)*part(f,d);gone+=m;if(m>top){top=m;best=i+d;}}
  if(gone>0.){ // 草叶让开了：露出后面的草，在叶子底下，暗一点
    vec2 to=g+texelFetch(uOff,at(best),0).xy;
    vec3 r=bare(to);
    if(who(ivec2(to)).x>.5)r*=mix(vec3(.92,.93,.94),vec3(1.),smoothstep(.6,.85,dot(r,vec3(.3,.59,.11))));
    c=mix(c,r,gone);
  }
  o=vec4(c,1.);
}`;

// 横在最前头、不会动的那几截草；还有刚动起来、快停下来那一会儿，和原画之间慢慢换过来
const bloomLast = `in vec2 v;out vec4 o;uniform float uRest;${bloomKnow}
void main(){float a=max(texture(uVeil,fold(v*uSize)).g,uRest);if(a<.004)discard;o=vec4(pic(v*uSize)*a,a);}`;

const bloomPose = `#version 300 es
precision highp float;precision highp int;precision highp sampler2D;
layout(location=0) in vec4 aV; // 第几个节点，横着、顺着离它多远，第几张卡片
layout(location=1) in vec4 aR; // 在画上哪一处抄，那里往哪边长
uniform sampler2D uPose,uCard;uniform vec4 uView;uniform vec2 uRes,uSize,uFall;
out vec2 vUv,vFall;out float vLit;flat out vec4 vC,vD;flat out int vMe;
void main(){
  int i=int(aV.x),k=int(aV.w)*2;
  vC=texelFetch(uCard,ivec2(k&255,k>>8),0);vD=texelFetch(uCard,ivec2((k+1)&255,(k+1)>>8),0);
  vUv=aR.xy;vMe=int(aV.w);vFall=vec2(0.);vLit=0.;
  gl_Position=vec4(2.,2.,2.,1.);
  if(vC.y<.5)return; // 没动、也没有动的从它底下过：画里本来就有它
  vec4 p=texelFetch(uPose,ivec2(i&255,i>>8),0);
  vec2 t=p.zw,n=vec2(-t.y,t.x),t0=aR.zw,n0=vec2(-t0.y,t0.x);
  vec2 q=p.xy+t*aV.z+n*aV.y*vC.z;
  vFall=(t0*dot(uFall,t)+n0*dot(uFall,n))*vC.w;
  const vec2 SKY=vec2(.42,-.91);vLit=abs(dot(n,SKY))-abs(dot(n0,SKY)); // 转过去以后，朝着左上方的天光多了还是少了
  vec2 s=(uView.xy+q/uSize*uView.zw)/uRes;gl_Position=vec4(s.x*2.-1.,1.-s.y*2.,0.,1.);
}`;

const bloomBlade = `in vec2 vUv,vFall;in float vLit;flat in vec4 vC,vD;flat in int vMe;out vec4 o;uniform vec2 uFall,uRes;uniform vec4 uView;${bloomKnow}
bool mine(vec2 k){return int(k.x)==vMe||int(k.y)==vMe;}
void main(){
  vec2 b=vUv-.5;ivec2 i=ivec2(floor(b));vec2 f=b-vec2(i);
  float cov=0.,top=0.;ivec2 best=i;
  for(int n=0;n<4;n++){ivec2 d=ivec2(n&1,n>>1);if(!mine(who(i+d)))continue;float w=part(f,d);cov+=w;if(w>top){top=w;best=i+d;}}
  vec3 c=vec3(0.);
  if(cov>0.){
    vec2 uv=vUv;float under=1.;
    if(int(who(best).x)!=vMe){uv+=texelFetch(uOff,at(best),0).zw;under=.94;}
    c=bare(uv)*under*(1.+clamp(vLit*.3,-.12,.13)*mod(vC.x,2.));
  }
  float s=0.;
  if(vC.w>0.&&cov<.99){
    vec2 q=vUv-vFall;
    for(int n=0;n<5;n++){vec2 d=n==0?vec2(0.):vec2(n<3?1.:-1.,(n&1)==1?1.:-1.)*uFall.y*.3;s+=mine(who(ivec2(floor(q+d))))?.2:0.;}
    // 影子落在别的叶子上才看得出深浅。落在纸上、天上、地上要淡，不然像蹭脏了
    vec2 g=(vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y)-uView.xy)/uView.zw*uSize;
    float l=dot(pic(g),vec3(.3,.59,.11));
    s*=(who(ivec2(g)).x>.5?.34:.1)*mix(1.,.2,smoothstep(.5,.9,l))*min(1.,vC.w*2.2);
  }
  float a=cov+(1.-cov)*s;if(a<.004)discard;
  o=vec4(c*cov,a);
}`;

// 花和杆：蒙版说这里有它几成，颜色从画里减掉身后的那几成。没动的时候加回去，一个像素不差
const bloomThing = `in vec2 vUv,vFall;in float vLit;flat in vec4 vC,vD;flat in int vMe;out vec4 o;uniform sampler2D uSkin,uMark,uCell;uniform vec2 uFall,uRes,uSheet;uniform vec4 uView;uniform float uFirst;${bloomKnow}
float full(vec2 p,vec4 b,vec2 u){ // 在它自己那一小块里占几成，出了块就是没有
  vec2 q=p-b.xy;if(q.x<0.||q.y<0.||q.x>b.z||q.y>b.w)return 0.;
  return texture(uSkin,(clamp(q,vec2(.5),b.zw-.5)+u)/uSheet).r;
}
void main(){
  vec4 b=texelFetch(uCell,ivec2(0,vMe-int(uFirst)),0),e=texelFetch(uCell,ivec2(1,vMe-int(uFirst)),0); // e：放在哪；第几瓣（-1 是垫底的花托，0 是整朵或者杆）
  vec2 me=fold(vUv)*uSize,uv=me; // 画外面照着边翻过来
  float a=full(me,b,e.xy);
  if(a>0.&&e.w>.5){
    vec2 m=me-b.xy+e.xy;ivec2 q=ivec2(floor(m));
    vec4 t=floor(texelFetch(uMark,q,0)*255.+.5);
    uv+=t.yz-128.;
    if(e.z!=0.){ // 只要自己这一瓣；花托只要里头
      vec2 g=m-.5;ivec2 i=ivec2(floor(g));vec2 f=g-vec2(i);float keep=0.;
      for(int n=0;n<4;n++){ivec2 d=ivec2(n&1,n>>1);float k=floor(texelFetch(uMark,i+d,0).r*255.+.5);
        keep+=part(f,d)*(e.z<0.?step(127.5,k):1.-step(.5,abs(mod(k,128.)-e.z)));}
      a*=min(1.,keep*2.);
    }
  }
  vec3 c=vec3(0.);
  if(a>0.){
    float was=uv==me?full(me,b,e.xy):1.;
    c=clamp(pic(uv)-(1.-was)*bare(uv),0.,was);
    c*=a/max(was,1e-3);
    c*=1.+clamp(vLit*.3,-.12,.13)*mod(vC.x,2.);
    float g=vD.w; // 光从背后透过来：暗的地方先亮，颜色往花自己的颜色走
    if(g>0.){vec3 k=c/a;float l=dot(k,vec3(.3,.59,.11));c=mix(k,1.-(1.-k)*(1.-vD.rgb*(.55-.3*l)),g)*a;}
  }
  float s=0.;
  if(vC.w>0.&&a<.99&&e.z<=0.){
    vec2 q=me-vFall;
    for(int n=0;n<5;n++){vec2 d=n==0?vec2(0.):vec2(n<3?1.:-1.,(n&1)==1?1.:-1.)*uFall.y*.4;s+=full(q+d,b,e.xy)*.2;}
    vec2 g=(vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y)-uView.xy)/uView.zw*uSize;
    float l=dot(bare(g),vec3(.3,.59,.11));
    s*=.22*mix(1.,.3,smoothstep(.5,.9,l))*min(1.,vC.w*2.2);
  }
  float A=a+(1.-a)*s;if(A<.004)discard;
  o=vec4(c,A);
}`;

const bloomDots = [
  `#version 300 es
precision highp float;layout(location=0) in vec4 aP;layout(location=1) in vec4 aC;uniform vec2 uRes;out vec4 vC;
void main(){vec2 s=aP.xy/uRes;gl_Position=vec4(s.x*2.-1.,1.-s.y*2.,0.,1.);gl_PointSize=aP.z;vC=aC;}`,
  `in vec4 vC;out vec4 o;
void main(){float r=length(gl_PointCoord*2.-1.);float a=smoothstep(1.,.35,r)+.5*max(0.,1.-r*r)*step(r,1.);a=min(1.,a)*vC.a;if(a<.004)discard;o=vec4(vC.rgb*a,a*.85);}`,
];

codimgStage(async (kit) => {
  const { gl, spec, mix, clamp } = kit;
  const [w, h] = spec.grid;
  const K = w / kit.pics[0].w;
  const U = Math.sqrt(w * h) / 1000;
  const rand = kit.rng(spec.seed);
  const soft = (a, b, v) => ((v = clamp((v - a) / (b - a))), v * v * (3 - 2 * v));
  const [COPY, floorSoon, bladeSoon, thingSoon, lastSoon] = [kit.prog(null, 'in vec2 v;out vec4 o;uniform sampler2D uPic;uniform vec3 uBg;void main(){vec4 c=texture(uPic,v);o=vec4(mix(uBg,c.rgb,c.a),1.);}'), kit.progSoon(null, bloomFloor), kit.progSoon(bloomPose, bloomBlade), kit.progSoon(bloomPose, bloomThing), kit.progSoon(null, bloomLast)]; // prettier-ignore
  let base = await kit.first();
  const some = spec.flowers.length > 0;
  const [who, from, raw, skin, veil, lines] = await Promise.all(['who', 'from', 'cards', 'skin', 'veil', 'lines'].map(kit.blob));

  /* ── 每格是谁的、让开以后抄哪里 ── */
  const N = w * h;
  const weave = (d, n, count) => {
    const out = new Uint8Array(count * n);
    for (let c = 0; c < n; c++) for (let i = 0; i < count; i++) out[i * n + c] = d[c * count + i];
    return out;
  };
  const ids = weave(who, 4, N);
  await kit.tick();
  const off = new Uint16Array(N * 4);
  const [bits, real] = [new Uint32Array(1), new Float32Array(1)];
  const seen = new Uint32Array(bits.buffer);
  const half = (v) => {
    if (!v) return 0;
    real[0] = v;
    seen.set(new Uint32Array(real.buffer));
    const x = seen[0];
    return ((x >>> 16) & 0x8000) | ((((x >>> 23) & 255) - 112) << 10) | ((x >>> 13) & 1023);
  };
  for (let n = 0; n < 4; n++) {
    let v = 0;
    let c = 0;
    for (let i = 0; i < N; i++) {
      const d = from[n * 2 * N + i] | (from[(n * 2 + 1) * N + i] << 8);
      if (d) (v = ((v + d) << 16) >> 16), (c = half(v));
      off[i * 4 + n] = c;
    }
    await kit.tick();
  }
  const [SW, SH] = spec.sheet;
  const cells = SW * SH;
  const pad = (d, n, count, at = 0) => {
    // 几层各取一层，拼成四通道
    const out = new Uint8Array(count * 4);
    for (let c = 0; c < n; c++) for (let i = 0; i < count; i++) out[i * 4 + c] = d[(at + c) * count + i];
    return out;
  };
  const tex = {
    uIds: kit.tex(w, h, { filter: 'nearest', data: ids }),
    uOff: kit.tex(w, h, { format: 'rgba16f', filter: 'nearest', data: off }),
    uVeil: kit.tex(w, h, { data: pad(veil, 2, N) }),
    uSkin: kit.tex(SW, SH, { data: pad(skin, 1, cells) }),
    uMark: kit.tex(SW, SH, { filter: 'nearest', data: pad(skin, 3, cells, 1) }),
    uPlate: some ? await kit.sheet('plate', Math.min(1.4, kit.view.w / w, kit.maxTex / Math.max(w, h))) : kit.tex(1, 1),
  };
  if (some) kit.shut('plate');

  /* ── 草叶 ── */
  const int = new Int16Array(raw.slice().buffer);
  const cards = [null];
  for (let i = 0; i < int.length; ) {
    const c = { no: cards.length, level: int[i], up: int[i + 2], j: int[i + 3], back: int[i + 4] / 8, ahead: int[i + 5] / 8, hw: int[i + 6] / 8, S: [], lo: [], hi: [] };
    const n = int[i + 1];
    i += 7;
    for (let k = 0; k < n; k++, i += 4) c.S.push([int[i] / 8, int[i + 1] / 8]), c.lo.push(int[i + 2] / 8), c.hi.push(int[i + 3] / 8);
    cards.push(c);
  }
  const grass = cards.slice(1);
  // 谁藏着谁的一截：前面的动了，后面那张也得画出来
  const under = cards.map(() => new Set());
  for (let i = 0; i < N; i++) {
    const b = ids[i * 4 + 2] | (ids[i * 4 + 3] << 8);
    if (b) under[ids[i * 4] | (ids[i * 4 + 1] << 8)].add(b);
  }

  /** 从根到梢的一条线，根不动，每一节长短不变，只能弯。bow：0 匀着弯，1 差不多都弯在根上。most 最多弯多少（弧度） */
  const chain = (S, { bow, f, damp, most }) => {
    const n = S.length;
    const run = [0];
    for (let i = 1; i < n; i++) run.push(run[i - 1] + Math.hypot(S[i][0] - S[i - 1][0], S[i][1] - S[i - 1][1]));
    const L = run[n - 1] || 1;
    const turn = (t) => 1 - (1 - t) ** (1.5 + 5 * bow);
    const dir = (p, q) => Math.atan2(q[1] - p[1], q[0] - p[0]);
    const v = 0.88 + 0.24 * rand();
    return {
      S, n, L, most, damp,
      w: 6.283 * f * v,
      len: S.slice(1).map((p, i) => run[i + 1] - run[i]),
      ang: S.slice(1).map((p, i) => dir(S[i], p)),
      tan: S.map((_, i) => dir(S[Math.max(0, i - 1)], S[Math.min(n - 1, i + 1)])),
      at: run.map((r) => turn(r / L)),
      mid: S.slice(1).map((_, i) => turn((run[i] + run[i + 1]) / 2 / L)),
      tip: run.map((r) => (r / L) ** 2),
      phase: rand() * 6.283,
      a: 0, av: 0, b: 0, bv: 0, // 弯多少、多快；梢慢半拍，多弯出来的那点
      X: new Float64Array(n), Y: new Float64Array(n), T: new Float64Array(n), GX: new Float64Array(n), GY: new Float64Array(n), // 现在在哪、转了多少，a 多一点它往哪挪
    }; // prettier-ignore
  };
  const speed = (L, k = 1) => clamp(2.1 * ((90 * U) / L) ** 0.55 * k, 0.6, 3.4);
  const movers = [];
  for (const c of grass) {
    const L = c.S.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - c.S[i - 1][0], p[1] - c.S[i - 1][1]) : 0), 0);
    const wide = clamp((c.hw * 7) / L - 0.4);
    c.line = chain(c.S, { bow: wide, f: speed(L), damp: 0.13 + 0.08 * rand(), most: Math.min(0.85, (78 * U) / (L * 0.62)) * spec.bend });
    c.line.card = c;
    movers.push(c.line);
  }
  // 长在别的杆上的，排在杆后面算
  const depth = (c) => (c.up > 0 ? 1 + depth(cards[c.up]) : 0);
  movers.sort((a, b) => depth(a.card) - depth(b.card));

  /* ── 花和杆 ── */
  const along = (S) =>
    S.map((_, i) => {
      const [p, q] = [S[Math.max(0, i - 1)], S[Math.min(S.length - 1, i + 1)]];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      return [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
    });
  const add = (c) => (cards.push(c), (c.no = cards.length - 1), c);
  const curve = new Int16Array(lines.slice().buffer);
  let read = 0;
  const flowers = spec.flowers.map(({ at: [x, y, r], tint, near, box, stem, petals: parts }, k) => {
    const top = Math.max(...tint, 1);
    const low = Math.min(...tint);
    const f = { x, y, r, tint: tint.map((v) => mix(1, (v - low * 0.5) / (top - low * 0.5), 0.6)), petals: [], lit: 0, last: -9, near, k }; // prettier-ignore
    let line;
    if (stem) {
      // 杆：从根走到花托。give 是每个点抄线上的第几个点
      const n = curve[read++];
      const P = Array.from({ length: n }, (_, i) => [curve[read + i * 3] / 8, curve[read + i * 3 + 1] / 8, curve[read + i * 3 + 2]]).reverse();
      read += n * 3;
      const give = P.map((p) => n - 1 - p[2]);
      const step = Math.max(1, Math.round((6 * U) / (Math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1]) || 1)));
      const pick = [];
      for (let i = 0; i < n - 1; i += step) pick.push(i);
      if (n - 1 - pick.at(-1) < step * 0.5 && pick.length > 2) pick.pop();
      pick.push(n - 1);
      const S = pick.map((i) => P[i].slice(0, 2));
      const L = S.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - S[i - 1][0], p[1] - S[i - 1][1]) : 0), 0);
      line = chain(S, { bow: 0, f: speed(L, 0.85), damp: 0.14, most: Math.min(0.7, (64 * U * spec.bend) / (L * 0.7)) });
      movers.unshift(line); // 叶子长在杆上，杆先算
      f.stem = add({ things: 1, S, T: along(S), line, hw: stem[6], P, give, pick, cell: stem.slice(0, 6), flower: f });
    } else {
      // 没有杆：绕着花托原地点头
      const L = Math.max(0.6 * r, 12 * U);
      line = chain([0, 0.5, 1].map((t) => [x, y + L * (1 - t)]), { bow: 0, f: speed(3 * r), damp: 0.16, most: Math.min(0.3, (30 * U * spec.bend) / L) });
      movers.unshift(line); // 叶子长在杆上，杆先算
    }
    (line.heads ||= []).push(f);
    f.line = line;
    f.box = box;
    f.head = add({ things: 2, S: [[x, y]], T: [[0, 1]], flower: f, hw: r, cell: box, part: parts ? -1 : 0, mark: 1 });
    if (!parts) return f;
    parts
      .map((p, i) => p && [p, i + 1])
      .filter(Boolean)
      .sort((a, b) => a[0][1] - b[0][1])
      .forEach(([[tx, ty, hw], part]) => {
        const S = Array.from({ length: 6 }, (_, i) => [x + ((tx - x) * i) / 5, y + ((ty - y) * i) / 5]);
        const L = Math.hypot(tx - x, ty - y) || 1;
        const p = chain(S, { bow: 0.55, f: clamp(3.1 * ((70 * U) / L) ** 0.5, 2, 4.6), damp: 0.17, most: Math.min(0.22, (14 * U) / L) * spec.bend });
        const c = add({ things: 2, S, T: along(S), line: p, flower: f, hw, cell: box, part, mark: 1, lo: S.map(() => 0), hi: S.map(() => 0), back: 0, ahead: 0 });
        Object.assign(p, { card: c, flower: f, c: 0, cv: 0, lit: 0 });
        f.petals.push(p);
      });
    // 每一瓣左右各多宽
    const [bx, by, bw, bh, u, v] = box;
    const mine = new Map(f.petals.map((p) => [p.card.part, p.card]));
    for (let j = 0; j < bh; j += 2)
      for (let i = 0; i < bw; i += 2) {
        const o = (v + j) * SW + u + i;
        const c = skin[o] > 8 && mine.get(skin[cells + o] & 127);
        if (!c) continue;
        const [dx, dy] = [bx + i - x, by + j - y];
        const [ex, ey] = c.T[0];
        const [a, b] = [dx * ex + dy * ey, dy * ex - dx * ey];
        const L = c.line.L;
        const n = clamp(Math.round((a / L) * 5), 0, 5);
        for (const m of [n - 1, n, n + 1]) if (m >= 0 && m < 6) (c.lo[m] = Math.min(c.lo[m], b - 2)), (c.hi[m] = Math.max(c.hi[m], b + 2));
        c.back = Math.min(c.back, a - 2);
        c.ahead = Math.max(c.ahead, a - L + 2);
      }
    return f;
  });
  // 长在花杆上的叶子：接在杆离它最近的那一节
  for (const c of grass) {
    if (!(c.up < 0)) continue;
    const { S } = flowers[-1 - c.up].line;
    c.j = S.reduce((b, p, i) => (Math.hypot(p[0] - c.S[0][0], p[1] - c.S[0][1]) < Math.hypot(S[b][0] - c.S[0][0], S[b][1] - c.S[0][1]) ? i : b), 0);
  }
  // 花挨着花：推一朵，挨着的跟着让一让。两朵互相使一样大的劲（大的重、小的轻），还得互相蹭着、有摩擦，不然梢上慢的那半拍会让它们越晃越大
  const firm = (f) => (f.r * f.line.w) ** 2;
  for (const f of flowers) f.near = f.near.map(([k, share]) => [flowers[k], (3 * share * Math.min(firm(f), firm(flowers[k]))) / f.r ** 2, 1.3 / (f.line.w + flowers[k].line.w)]);
  const petals = flowers.flatMap((f) => f.petals);

  /* ── 网格：一张卡片一条带子，一个节点一排，两头各多一排 ── */
  const MARGIN = 9 * U;
  const verts = [];
  const index = [];
  const layers = [[], [], [], [], []]; // 从后往前：草，杆，压着杆的草，花，压着花的草
  let nodes = 0;
  const vert = (c, i, b, a, x, y, tx, ty) => verts.push(c.at + i, b, a, c.no, x, y, tx, ty);
  const quad = (v, wide) => {
    for (let s = 0; s < wide - 1; s++) index.push(v + s, v + s + 1, v + s + wide, v + s + 1, v + s + wide + 1, v + s + wide);
  };
  for (const c of cards.slice(1)) {
    c.at = nodes;
    nodes += c.S.length;
    c.T ||= along(c.S);
    const start = index.length;
    if (c.P) rod(c);
    else if (c.S.length === 1) {
      const [x, y] = c.S[0];
      const [bx, by, bw, bh] = c.cell;
      const out = (v, end) => (v < 2 ? -46 * U : v > end - 2 ? 46 * U : 0); // 被画边切断的花，画外面照着翻过来接一截
      const m = 6 * U;
      const [x0, y0, x1, y1] = [bx + out(bx, 1e9) - m, by + out(by, 1e9) - m, bx + bw + Math.max(0, out(bx + bw, w)) + m, by + bh + Math.max(0, out(by + bh, h)) + m];
      for (const Y of [y0, y1]) for (const X of [x0, x1]) vert(c, 0, x - X, Y - y, X, Y, 0, 1);
      quad(verts.length / 8 - 4, 2);
      c.r = Math.max(x - x0, x1 - x, y - y0, y1 - y);
    } else {
      const n = c.S.length;
      const m = c.things ? 2 : MARGIN;
      const lines = [[0, c.back - m], ...c.S.map((_, i) => [i, 0]), [n - 1, c.ahead + m]];
      lines.forEach(([i, a], k) => {
        const [tx, ty] = c.T[i];
        for (const b of [c.lo[i] - m, 0, c.hi[i] + m]) vert(c, i, b, a, c.S[i][0] + tx * a - ty * b, c.S[i][1] + ty * a + tx * b, tx, ty);
        if (k) quad(verts.length / 8 - 6, 3);
      });
      const r = Math.max(...c.hi.map((v, i) => Math.max(v, -c.lo[i])), 0) + Math.max(-c.back, c.ahead) + MARGIN;
      c.r = Math.min(r, 200 * U + c.hw);
    }
    layers[c.things ? c.things * 2 - 1 : c.level * 2].push([start, index.length - start]);
    c.box = [0, 1].flatMap((n) => [Math.min(...c.S.map((p) => p[n])) - c.r, Math.max(...c.S.map((p) => p[n])) + c.r]);
    c.now = [...c.box];
  }
  /** 杆：一小截一小截接起来，坏的那几截抄别处的 */
  function rod(c) {
    const { P, give, pick, hw } = c;
    const n = P.length;
    const T = along(P);
    const wide = hw * 2.2 + 7 * U;
    const gap = Math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1]) || 1;
    const seg = (i0, a0, i1, a1, s0, s1) => {
      for (const [i, a, s] of [[i0, a0, s0], [i1, a1, s1]]) for (const b of [-wide, wide]) vert(c, i, b, a, P[s][0] - T[s][1] * b, P[s][1] + T[s][0] * b, ...T[s]); // prettier-ignore
      quad(verts.length / 8 - 4, 2);
    };
    // 每个点跟着最近的节点走，差的那点顺着节点的方向补
    const put = P.map(([x, y], s) => {
      const i = pick.reduce((b, v, j) => (Math.abs(v - s) < Math.abs(pick[b] - s) ? j : b), 0);
      return [i, (x - c.S[i][0]) * c.T[i][0] + (y - c.S[i][1]) * c.T[i][1]];
    });
    const next = (s) => {
      const d = give[s + 1] - give[s];
      if (Math.abs(d) === 1) return give[s + 1];
      const e = s ? Math.sign(give[s] - give[s - 1]) || 1 : 1;
      return clamp(give[s] + e, 0, n - 1);
    };
    // 根在画边上：往画外接着长；花托那头往花里多伸一点，花一歪也不露缝
    const [rx, ry] = P[0];
    const edge = Math.min(rx, ry, w - rx, h - ry) < 16 * U;
    const [root, tip] = [Math.min(n - 1, Math.round((edge ? 56 * U : 0) / gap)), Math.min(n - 1, Math.round((9 * U) / gap))];
    const last = c.S.length - 1;
    for (let s = root; s > 0; s--) seg(0, -s * gap, 0, (1 - s) * gap, give[s], give[s - 1]);
    for (let s = 0; s < n - 1; s++) seg(...put[s], ...put[s + 1], give[s], next(s));
    for (let s = 0; s < tip; s++) seg(last, s * gap, last, (s + 1) * gap, give[n - 1 - s], give[n - 2 - s]);
    c.r = wide + 20 * U;
  }
  const vb = kit.buffer(new Float32Array(verts));
  const vao = kit.vao([
    [0, vb, 4, { stride: 32 }],
    [1, vb, 4, { stride: 32, off: 16 }],
  ]);
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  // 同一层的挨在一起放，一次画完
  const sorted = layers.map((l) => l.flatMap(([s, n]) => index.slice(s, s + n)));
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(sorted.flat()), gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  const pose = new Float32Array(256 * Math.ceil(nodes / 256) * 4);
  const info = new Float32Array(256 * Math.ceil((cards.length * 2) / 256) * 4);
  tex.uPose = kit.tex(256, pose.length / 1024, { format: 'rgba32f', filter: 'nearest', data: pose });
  tex.uCard = kit.tex(256, info.length / 1024, { format: 'rgba32f', filter: 'nearest', data: info });
  // 花和杆各在蒙版大图的哪一块。编号从草叶后头接着排
  const first = grass.length + 1;
  const cell = new Float32Array(Math.max(1, cards.length - first) * 8);
  cards.slice(first).forEach((c, i) => cell.set([...c.cell, c.part || 0, c.mark || 0], i * 8));
  tex.uCell = kit.tex(2, cell.length / 8, { format: 'rgba32f', filter: 'nearest', data: cell });

  /* ── 弯 ── */
  const place = (c, x, y, turn) => {
    let [gx, gy] = [0, 0];
    for (let i = 0; i < c.n; i++) {
      (c.X[i] = x), (c.Y[i] = y), (c.GX[i] = gx), (c.GY[i] = gy);
      c.T[i] = turn + c.a * c.at[i] + c.b * c.tip[i];
      if (i === c.n - 1) break;
      const m = c.ang[i] + turn + c.a * c.mid[i] + (c.b * (c.tip[i] + c.tip[i + 1])) / 2;
      const l = c.len[i] * (c.c ? 1 - 0.08 * c.c : 1); // 花瓣被按下去，斜着看短一点
      const [dx, dy] = [Math.cos(m) * l, Math.sin(m) * l];
      (x += dx), (y += dy), (gx -= dy * c.mid[i]), (gy += dx * c.mid[i]);
    }
  };
  const root = (c) => {
    const u = c.card?.up && (c.card.up < 0 ? flowers[-1 - c.card.up] : cards[c.card.up]).line;
    if (!u) return place(c, c.S[0][0], c.S[0][1], 0);
    const j = c.card.j;
    const [cs, sn] = [Math.cos(u.T[j]), Math.sin(u.T[j])];
    const [dx, dy] = [c.S[0][0] - u.S[j][0], c.S[0][1] - u.S[j][1]];
    place(c, u.X[j] + dx * cs - dy * sn, u.Y[j] + dx * sn + dy * cs, u.T[j]);
  };
  const crown = (f) => {
    const c = f.line;
    const e = c.n - 1;
    const [cs, sn] = [Math.cos(c.T[e]), Math.sin(c.T[e])];
    const [dx, dy] = [f.x - c.S[e][0], f.y - c.S[e][1]];
    f.X = c.X[e] + dx * cs - dy * sn;
    f.Y = c.Y[e] + dx * sn + dy * cs;
    f.T = c.T[e];
    f.GX = c.GX[e] - (f.Y - c.Y[e]);
    f.GY = c.GY[e] + (f.X - c.X[e]);
  };
  const settle = () => {
    for (const c of movers) root(c);
    for (const f of flowers) crown(f);
    for (const p of petals) place(p, p.flower.X, p.flower.Y, p.flower.T);
  };

  /* ── 风 ── */
  let gust = null;
  const blow = (k, way = rand() < 0.5 ? -1 : 1) => (gust = { t: 0, k, way, s: rand() * 9 });
  const wind = (x, y) => {
    if (!gust) return 0;
    const u = gust.t - (gust.way > 0 ? x : w - x) / (820 * U);
    if (u <= 0) return 0;
    const e = u < 0.55 ? soft(0, 0.55, u) : Math.exp(-(u - 0.55) / 0.95);
    // 一阵风里有急有缓，一片一片地过
    return gust.k * e * (0.66 + 0.22 * Math.sin(u * 4.3 + gust.s + y / (130 * U)) + 0.16 * Math.sin(u * 7.9 - x / (90 * U) + gust.s * 2));
  };

  /* ── 手 ── */
  const F = { on: false, x: 0, y: 0, vx: 0, vy: 0, deep: 0 }; // deep：手伸进草里几成，刚碰到时是慢慢按进去的
  let REACH = 46 * U;
  const HOLD = 1000; // 手指有多硬：(2π·5)²
  // 这一刻动得多厉害，声音跟着它：手碰着的（沙沙的摩擦），没碰着的（风吹草叶）
  let [stir, sway] = [0, 0];
  // 这张画的草木有多密（一整幅草地是 1）：只有几棵的，动静小，声音照样要听得见
  const dense = [...movers, ...petals].reduce((s, c) => s + (c.L * (c.card ? c.card.hw : 10 * U)) / U / U, 0) / 3.3e5;
  /** 一个点离手多近，要被推开多远。攒进 c 的四个数：该多弯多少、跟着手走多快 */
  const touch = (c, x, y, gx, gy, more = 0) => {
    const [dx, dy] = [x - F.x, y - F.y];
    const R = REACH * F.deep + more * F.deep;
    const d = Math.hypot(dx, dy);
    if (d >= R) return;
    const near = 1 - (d * d) / (R * R);
    const out = ((R - d) * Math.min(1, d / (0.35 * R))) / (d || 1);
    c.need += (dx * out * gx + dy * out * gy) * near;
    c.mass += (gx * gx + gy * gy) * near;
    c.pull += (F.vx * gx + F.vy * gy) * near;
    c.hit = Math.max(c.hit, near);
  };
  const spring = (c, dt, breeze) => {
    c.need = c.pull = c.hit = 0;
    c.mass = (0.22 * c.L) ** 2;
    const e = c.n - 1;
    if (F.on && !c.ghost) {
      const far = c.L + REACH + 20 * U;
      if (Math.abs(c.X[0] - F.x) < far && Math.abs(c.Y[0] - F.y) < far) for (let i = 1; i <= e; i++) touch(c, c.X[i], c.Y[i], c.GX[i], c.GY[i]);
    }
    if (F.on && c.heads) for (const f of c.heads) touch(c, f.X, f.Y, f.GX, f.GY, f.r * 0.3);
    let acc = -c.w * c.w * c.a - 2 * c.damp * c.w * c.av + HOLD * (c.need / c.mass);
    for (const f of c.heads || [])
      for (const [o, k, rub] of f.near) {
        const [x, y] = [o.X - o.x - f.X + f.x, o.Y - o.y - f.Y + f.y];
        const [vx, vy] = [o.GX * o.line.av - f.GX * c.av, o.GY * o.line.av - f.GY * c.av];
        acc += (k * ((x + rub * vx) * f.GX + (y + rub * vy) * f.GY)) / (f.GX ** 2 + f.GY ** 2 || 1);
      }
    if (Math.abs(c.a) > c.most) acc -= (c.a - Math.sign(c.a) * c.most) * c.w * c.w * 30 + c.av * c.w * 3;
    if (breeze) {
      const g = Math.hypot(c.GX[e], c.GY[e]) || 1;
      const lean = (gust.way * c.GX[e] - 0.18 * c.GY[e]) / g;
      acc += c.w * c.w * c.most * breeze * (0.46 * lean + 0.1 * Math.sin(gust.t * c.w * 1.3 + c.phase));
    }
    c.av += acc * dt;
    if (c.hit) c.av += (c.pull / c.mass - c.av) * (1 - Math.exp(-dt * 9 * c.hit));
    c.a += c.av * dt;
    const swept = (Math.abs(c.av) * c.L * (c.card ? c.card.hw : 10 * U) * dt) / U / U;
    c.hit ? (stir += swept) : (sway += swept);
    // 梢上慢半拍
    const q = c.w * 2.3;
    c.bv += (q * q * (clamp((-0.24 * c.av) / c.w, -0.3, 0.3) - c.b) - 0.5 * q * c.bv) * dt;
    c.b += c.bv * dt;
  };
  const sub = (dt) => {
    F.deep += ((F.on ? 1 : 0) - F.deep) * (1 - Math.exp(-dt * 13));
    if (gust && (gust.t += dt) > 0.6 + w / (820 * U) + 5) gust = null;
    for (const c of movers) {
      root(c);
      spring(c, dt, gust ? wind(c.X[0], c.Y[0]) : 0);
      root(c);
    }
    for (const f of flowers) {
      crown(f);
      const near = F.on ? clamp(1.25 - Math.hypot(f.X - F.x, f.Y - F.y) / (f.r + REACH * 0.5)) : 0;
      f.lit += (near - f.lit) * (1 - Math.exp(-dt * (near > f.lit ? 12 : 1.4)));
    }
    for (const p of petals) {
      const f = p.flower;
      place(p, f.X, f.Y, f.T);
      const shove = -0.16 * (f.line.av * f.line.at[f.line.n - 1]); // 花头甩一下，花瓣慢半拍
      spring(p, dt, gust ? wind(f.X, f.Y) * 0.8 : 0);
      p.av += shove * p.w * dt * 6;
      const press = p.hit * (F.down ? 1 : 0.6);
      p.cv += (260 * (press - p.c) - 17 * p.cv) * dt;
      p.c += p.cv * dt;
      p.lit += (Math.min(1, p.hit * 1.6) - p.lit) * (1 - Math.exp(-dt * (p.hit > p.lit ? 14 : 1.5)));
      place(p, f.X, f.Y, f.T);
    }
  };

  /* ── 花粉 ── */
  const motes = Array.from({ length: 160 }, () => ({ life: 0 }));
  let alive = 0;
  const puff = (f, n, vx = 0, vy = 0) => {
    for (const m of motes) {
      if (n <= 0) return;
      if (m.life > 0) continue;
      const a = rand() * 6.283;
      const r = f.r * (0.1 + 0.35 * rand());
      Object.assign(m, { x: f.X + Math.cos(a) * r, y: f.Y + Math.sin(a) * r, vx: Math.cos(a) * 26 * U + vx * 0.12, vy: Math.sin(a) * 20 * U - 26 * U + vy * 0.1, age: 0, life: 1.6 + 2.2 * rand(), size: (1.1 + 1.6 * rand() ** 2) * U, spin: rand() * 6.283 });
      n--;
    }
  };

  /* ── 一步 ── */
  let still = true;
  let tap = false; // 刚点下去
  const step = (dt) => {
    const p = kit.at;
    const [px, py] = [p.x * K, p.y * K];
    // 鼠标停着不动一会儿，当它拿开了，草才站得回来
    const on = p.seen && (p.down || ((!kit.touch || kit.manual) && kit.idle < 2.5)) && px > -30 && py > -30 && px < w + 30 && py < h + 30;
    F.down = p.down;
    const fresh = !F.on || !on;
    const [ox, oy] = fresh ? [px, py] : [F.x, F.y];
    [F.vx, F.vy] = fresh ? [0, 0] : [(px - ox) / Math.max(dt, 1e-3), (py - oy) / Math.max(dt, 1e-3)];
    const pace = Math.hypot(F.vx, F.vy);
    F.on = on;
    if (!on) F.deep = 0;
    REACH = clamp((24 * kit.dpr * w) / kit.view.w, 42 * U, 72 * U); // 手机上画小，手指头相对大
    kit.sound.scene(1);
    if (still && !gust && !(on && pace > 0) && !(on && p.down)) {
      if (kit.due(spec.auto, 0.9)) blow(0.85), (still = false), (opened = true);
      else if (opened && spec.once) kit.tell('done');
      return;
    }
    still = false;
    // 手一下子划很远：分成小步走过去，中间的叶子才都碰得到
    stir = sway = 0;
    const n = clamp(Math.ceil(Math.max(dt * 200, (pace * dt) / (REACH * 0.3))), 1, 14);
    for (let i = 1; i <= n; i++) {
      F.x = mix(ox, px, i / n);
      F.y = mix(oy, py, i / n);
      sub(dt / n);
    }
    // 花粉：碰到花心附近才飘，碰一下几粒
    for (const f of flowers) {
      const d = on ? Math.hypot(f.X - F.x, f.Y - F.y) : 1e9;
      if (d < f.r * 0.8 + 8 * U && (tap || pace > 60 * U) && kit.time - f.last > 0.5) {
        f.last = kit.time;
        puff(f, Math.round(clamp(f.r / (16 * U), 2, 6)), F.vx, F.vy);
      }
    }
    tap = false;
    alive = 0;
    for (const m of motes) {
      if (m.life <= 0) continue;
      m.age += dt;
      if (m.age >= m.life) (m.life = 0), alive--;
      const g = wind(m.x, m.y) * (gust?.way || 0);
      m.vx += (g * 150 * U + Math.sin(m.age * 2.1 + m.spin) * 10 * U - m.vx) * (1 - Math.exp(-dt * 1.9));
      m.vy += (-7 * U + Math.cos(m.age * 1.7 + m.spin) * 9 * U - m.vy) * (1 - Math.exp(-dt * 1.9));
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      alive++;
    }
    hum('brush', clamp(stir / dt / 7.5e4 / dense ** 0.35) ** 0.6);
    hum('breeze', clamp(sway / dt / 1.6e5 / dense ** 0.7) ** 0.7);
    let most = 0;
    for (const c of cards) {
      if (!c) continue;
      measure(c);
      most = Math.max(most, c.move);
    }
    for (const c of [...petals, ...flowers]) if (c.lit > 0.02) most = Math.max(most, 1);
    let quick = 0;
    for (const c of movers) quick = Math.max(quick, Math.abs(c.av) * c.L);
    rested += ((most < 0.8 ? 1 : 0) - rested) * (1 - Math.exp(-dt * (most < 0.8 ? 8 : 14)));
    if (!gust && !alive && most < 0.3 && quick < 3 * U && !(on && pace > 0)) freeze();
  };
  let opened = false;
  let rested = 1; // 快停下来的时候慢慢换回原画
  const freeze = () => {
    for (const c of [...movers, ...petals]) c.a = c.av = c.b = c.bv = 0;
    for (const p of petals) p.c = p.cv = p.lit = 0;
    for (const f of flowers) f.lit = 0;
    settle();
    for (const c of cards) c && ((c.move = 0), c.now.splice(0, 4, ...c.box));
    hum('brush', 0);
    hum('breeze', 0);
    rested = 1;
    still = true;
  };
  const says = spec.sounds || {};
  const hum = (k, v) => says[k] && kit.sound.bed('@' + says[k][0], v * says[k][1]);
  /** 这张卡片离开原位多远，现在占哪一块 */
  const measure = (c) => {
    const p = c.line;
    if (!p) {
      const f = c.flower;
      c.move = Math.hypot(f.X - f.x, f.Y - f.y) + Math.abs(f.T) * f.r;
      c.now = [f.X - c.r - f.r, f.X + c.r + f.r, f.Y - c.r - f.r, f.Y + c.r + f.r];
      return;
    }
    let m = 0;
    let [a, b, d, e] = [1e9, -1e9, 1e9, -1e9];
    for (let i = 0; i < p.n; i++) {
      const [x, y] = [p.X[i], p.Y[i]];
      m = Math.max(m, Math.abs(x - p.S[i][0]) + Math.abs(y - p.S[i][1]));
      if (x < a) a = x;
      if (x > b) b = x;
      if (y < d) d = y;
      if (y > e) e = y;
    }
    c.move = m + Math.abs(p.T[p.n - 1]) * c.hw * 0.5;
    c.now = [a - c.r, b + c.r, d - c.r, e + c.r];
  };

  /* ── 画 ── */
  const [FLOOR, BLADE, THING, LAST, DOTS] = [await floorSoon, await bladeSoon, await thingSoon, await lastSoon, kit.prog(...bloomDots)];
  const dots = new Float32Array(motes.length * 8);
  const dotBuf = kit.buffer(dots, gl.DYNAMIC_DRAW);
  const dotVao = kit.vao([
    [0, dotBuf, 4, { stride: 32 }],
    [1, dotBuf, 4, { stride: 32, off: 16 }],
  ]);
  const pack = () => {
    const on = [];
    for (const c of grass) c.draw = c.level > 0 || c.move > 0.1;
    for (const c of grass) if (c.move > 0.1) for (const b of under[c.no]) cards[b].draw = true;
    for (const c of cards) {
      if (!c) continue;
      // 花和杆不在底上，总要画；草叶没动、也没有动的从它底下过，底上本来就有
      if (c.things) c.draw = true;
      else if (!c.draw) {
        const [a, b, d, e] = c.box;
        for (const o of on) if (o[0] < b && o[1] > a && o[2] < e && o[3] > d && (c.draw = true)) break;
      }
      const i = c.no * 8;
      info[i + 1] = c.draw ? 1 : 0;
      if (!c.draw) {
        info[i] = 0;
        continue;
      }
      if (!c.things) on.push(c.now);
      const p = c.line;
      const f = c.flower;
      info[i] = soft(0.1, 1.4, c.move);
      const twist = p && !c.things ? 0.7 * p.a + 0.9 * p.b : 0;
      info[i + 2] = 1 - Math.min(0.16, 0.5 * twist * twist);
      // 离底下多高，影子就偏多少：细草几乎没有影子
      info[i + 3] = Math.min(1, c.move / (34 * U)) * Math.min(1, c.hw / (9 * U));
      if (f) (info[i + 4] = f.tint[0]), (info[i + 5] = f.tint[1]), (info[i + 6] = f.tint[2]);
      const lit = c.things !== 2 ? 0 : p ? p.lit : f.petals.length ? Math.min(...f.petals.map((q) => q.lit)) : f.lit;
      info[i + 7] = lit * 0.62 * spec.glow;
      for (let j = 0; j < c.S.length; j++) {
        const o = (c.at + j) * 4;
        const [x, y, t] = p ? [p.X[j], p.Y[j], p.T[j]] : [f.X, f.Y, f.T];
        const [cs, sn] = [Math.cos(t), Math.sin(t)];
        const [tx, ty] = c.T[j];
        (pose[o] = x), (pose[o + 1] = y), (pose[o + 2] = tx * cs - ty * sn), (pose[o + 3] = tx * sn + ty * cs);
      }
    }
  };
  const ground = [1, 3, 5].map((i) => parseInt(kit.pics[0].bg.slice(i, i + 2), 16) / 255);
  const paint = () => {
    const f = kit.view;
    kit.screen();
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(...ground, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.viewport(f.x, kit.H - f.y - f.h, f.w, f.h);
    if (still) COPY.full({ uPic: base, uBg: ground });
    else {
      pack();
      tex.uPose.put(pose);
      tex.uCard.put(info);
      const all = { uPic: base, uBg: ground, uSize: [w, h], ...tex };
      FLOOR.full(all);
      kit.screen();
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(f.x, kit.H - f.y - f.h, f.w, f.h);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      let at = 0;
      sorted.forEach((l, i) => {
        if (l.length) {
          (i & 1 ? THING : BLADE).set({ ...all, uView: [f.x, f.y, f.w, f.h], uRes: [kit.W, kit.H], uFall: [5 * U, 8 * U], ...(i & 1 ? { uSheet: [SW, SH], uFirst: first } : {}) });
          gl.bindVertexArray(vao);
          gl.drawElements(gl.TRIANGLES, l.length, gl.UNSIGNED_INT, at * 4);
        }
        at += l.length;
      });
      gl.bindVertexArray(null);
      gl.disable(gl.SCISSOR_TEST);
      gl.viewport(f.x, kit.H - f.y - f.h, f.w, f.h);
      LAST.full({ ...all, uRest: rested });
    }
    if (alive) {
      kit.screen();
      const k = f.w / w;
      let n = 0;
      for (const m of motes) {
        if (m.life <= 0) continue;
        const u = m.age / m.life;
        const glint = 0.7 + 0.3 * Math.sin(m.spin + m.age * 4);
        dots.set([f.x + m.x * k, f.y + m.y * k, Math.max(2, m.size * k * 2), 0, 1, 0.86, 0.46, soft(0, 0.06, u) * soft(1, 0.5, u) * glint * 0.9], n++ * 8);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, dotBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, dots, 0, n * 8);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      DOTS.set({ uRes: [kit.W, kit.H] });
      gl.bindVertexArray(dotVao);
      gl.drawArrays(gl.POINTS, 0, n);
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
    }
  };
  const rest = () => {
    freeze();
    for (const m of motes) m.life = 0;
    alive = 0;
    gust = null;
    F.on = false;
    opened = false;
    for (const f of flowers) f.last = -9;
    kit.at.seen = kit.at.down = false;
  };

  /* ── 演示：来一阵风，手从草里拂过去，再碰几朵花 ── */
  const way = [];
  const tall = movers.filter((c) => c.card && c.L > 60 * U).sort((a, b) => b.L - a.L).slice(0, 40); // prettier-ignore
  const picks = [...flowers].sort((a, b) => b.r - a.r).slice(0, 4).map((f) => [f.x, f.y, f.r]); // prettier-ignore
  for (const c of tall) {
    if (picks.length >= 7) break;
    const [x, y] = c.S[Math.round(c.n * 0.6)];
    if (picks.every((p) => Math.hypot(p[0] - x, p[1] - y) > 190 * U)) picks.push([x, y, 60 * U]);
  }
  // 从左到右一路拂过去，不来回跳
  picks.sort((a, b) => a[0] - b[0]);
  picks.forEach(([x, y, r], i) => {
    const s = i % 2 ? -1 : 1;
    way.push([x - r * 1.2 - 30 * U, y + s * r * 0.35], [x + r * 0.9 + 20 * U, y - s * r * 0.25]);
  });
  const PACE = 0.55;
  const seconds = 3 + way.length * PACE + 3.4;
  const spot = (u) => {
    const i = clamp(Math.floor(u), 0, Math.max(0, way.length - 2));
    const f = clamp(u - i);
    const [a, b, c, d] = [way[i - 1] || way[i], way[i], way[i + 1] || way[i], way[i + 2] || way[i + 1] || way[i]];
    return [0, 1].map((n) => (0.5 * (2 * b[n] + (c[n] - a[n]) * f + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * f * f + (3 * b[n] - a[n] - 3 * c[n] + d[n]) * f * f * f)) / K);
  };
  settle();
  if (kit.ui) kit.hint(kit.t('hint'), 9);
  kit.main(kit.t('wind'), () => (blow(1.15), (still = false)));

  return {
    step,
    paint,
    rest,
    async size(settled) {
      if (!settled) return;
      const f = kit.view;
      if (base.w === f.w && base.h === f.h) return;
      const old = base;
      base = await kit.first();
      old.drop();
    },
    press: () => (tap = true),
    quiet: () => still,
    state: () => ({ cards: cards.length - 1, still, stir, sway, most: Math.max(...cards.slice(1).map((c) => c.move || 0)) / U, motes: alive }),
    lines: () => [...movers, ...petals],
    demo: {
      seconds,
      look: [1.4, 3 + PACE * 1.5, 3 + PACE * 5.5],
      run(t) {
        kit.idle = 0;
        if (t < 0.02) blow(0.95, 1), (still = false);
        const u = (t - 3) / PACE;
        if (u >= 0 && u <= way.length - 1) kit.fake(...spot(u), true);
        else if (u > way.length - 1 && kit.at.down) kit.fake(...spot(way.length - 1), false), (kit.at.seen = false);
      },
    },
  };
});
