// 破格：看着一张画，分出谁在前头、谁是背景，好让他们前后错开着动。一格一格地算，格子和看远近的那张图一样大
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => a + (b - a) * t;
const soft = (a, b, x) => ((x = clamp((x - a) / (b - a))), x * x * (3 - 2 * x));

/** 方框里最小的（sign 是 1）或最大的（-1），横着竖着各走一遍 */
function slide(a, w, h, r, sign) {
  const row = (a, w, h) => {
    const o = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const q = [];
      let head = 0;
      for (let x = 0; x < w + r; x++) {
        if (x < w) {
          const v = a[y * w + x] * sign;
          while (q.length > head && q[q.length - 1][0] >= v) q.pop();
          q.push([v, x]);
        }
        if (x < r) continue;
        while (q[head][1] < x - 2 * r) head++;
        o[y * w + x - r] = q[head][0] * sign;
      }
    }
    return o;
  };
  const flip = (a, w, h) => {
    const o = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[x * h + y] = a[y * w + x];
    return o;
  };
  return flip(row(flip(row(a, w, h), w, h), h, w), h, w);
}


/** 谁在前头，谁是背景。远近突然断开的地方最说明问题：近的那一侧是前头的，远的那一侧是背景。
    断口两边各投一票，断得越狠票越重；没有断口的地方跟着左右走，隔着断口、隔着颜色的界线就不大听对面的。
    算的是一张 0..1 的图，来回松弛到不再变。墙和地慢慢近过来，再近也没有断口，算不到前头去 */
function vote(S) {
  const { w, h, near, ground, hue, up } = S;
  const G = w * h;
  const [yes, all] = [new Float32Array(G), new Float32Array(G)];
  const z = (x, y) => near[clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)];
  // 断口两边各有多近，记下来：前头的东西一般多近、背景一般多近
  const [fronts, backs] = [new Float32Array(65), new Float32Array(65)];
  const put = (x, y, t, c) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    yes[y * w + x] += t * c;
    all[y * w + x] += c;
    (t ? fronts : backs)[Math.round(clamp(near[y * w + x]) * 64)] += c;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (const [a, b] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
        const [p, q] = [z(x - 2 * a, y - 2 * b), z(x + 2 * a, y + 2 * b)];
        // 斜着的平面本来就一路在变，减掉它两头的坡
        const c = Math.abs(p - q) - Math.max(Math.abs(z(x - 6 * a, y - 6 * b) - p), Math.abs(z(x + 6 * a, y + 6 * b) - q)) - 0.02;
        if (c < 0.01) continue;
        const k = p > q ? 1 : 0;
        // 远的那一侧要是也不怎么远（外套里头的衬衫），多半还是同一个人，这一票就轻
        const thin = soft(0.88, 0.5, Math.min(p, q) / Math.max(p, q, 1e-6));
        put(x - 2 * a, y - 2 * b, k, Math.min(1, c * 6) * (k ? 1 : thin));
        put(x + 2 * a, y + 2 * b, 1 - k, Math.min(1, c * 6) * (k ? thin : 1));
      }
  // 每一格再轻轻地投一票：比多数背景近、赶得上多数前头东西的，往前头算。
  // 桌边坐着的人，身前有杯子、有手，光看断口他是远的那一侧；可他比后头的墙近得多
  const share = (a, from, step) => {
    const o = new Float32Array(65);
    for (let k = from, t = 0; k >= 0 && k < 65; k += step) o[k] = t += a[k];
    return o.map((v) => v / Math.max(1e-6, o[from ? 0 : 64]));
  };
  const [as, bs] = [share(fronts, 0, 1), share(backs, 64, -1)];
  for (let i = 0; i < G; i++) {
    const k = Math.round(clamp(near[i]) * 64);
    const flat = ground[i] * soft(0.8, 0.95, up[i]); // 平躺着的才是地。坐在地上的人，衣角也有点朝上，不能算
    const p = as[k] / (as[k] + bs[k] + 1e-6);
    const c = 0.006 * (1 - ground[i]) * Math.max(soft(0.12, 0, p), soft(0.68, 0.9, p)); // 两可的不投
    if (p > 0.5) yes[i] += c;
    all[i] += c + 0.3 * flat;
  }
  // 从粗到细：先在缩小的图上松弛，再拿去当细的那张的开头
  let lv = { w, h, near, hue, up, yes, all };
  const pile = [lv];
  while (Math.min(lv.w, lv.h) > 12) {
    const [W, H] = [(lv.w + 1) >> 1, (lv.h + 1) >> 1];
    const o = { w: W, h: H, near: new Float32Array(W * H), up: new Float32Array(W * H), hue: new Float32Array(W * H * 3), yes: new Float32Array(W * H), all: new Float32Array(W * H) };
    const n = new Float32Array(W * H);
    for (let y = 0; y < lv.h; y++)
      for (let x = 0; x < lv.w; x++) {
        const [i, j] = [y * lv.w + x, (y >> 1) * W + (x >> 1)];
        n[j]++;
        o.near[j] += lv.near[i];
        o.up[j] += lv.up[i];
        o.yes[j] += lv.yes[i];
        o.all[j] += lv.all[i];
        for (let c = 0; c < 3; c++) o.hue[j * 3 + c] += lv.hue[i * 3 + c];
      }
    for (let j = 0; j < W * H; j++) {
      o.near[j] /= n[j];
      o.up[j] /= n[j];
      for (let c = 0; c < 3; c++) o.hue[j * 3 + c] /= n[j];
    }
    pile.push((lv = o));
  }
  let u = null;
  for (let l = pile.length - 1; l >= 0; l--) {
    const { w: W, h: H, near: d, up: f, hue: c, yes: a, all: b } = pile[l];
    const n = W * H;
    const v = new Float32Array(n).fill(0.3);
    if (u) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) v[y * W + x] = u[(y >> 1) * pile[l + 1].w + (x >> 1)];
    const tie = (i, j) => {
      const t = Math.abs(d[i] - d[j]) / 0.014;
      const e = Math.max(Math.abs(c[i * 3] - c[j * 3]), Math.abs(c[i * 3 + 1] - c[j * 3 + 1]), Math.abs(c[i * 3 + 2] - c[j * 3 + 2])) / 0.09;
      const r = Math.abs(f[i] - f[j]) / 0.12; // 立着的和躺着的，中间有一道折
      return 1 / (1 + t ** 4 + e ** 4 + r ** 4) + 0.0005;
    };
    const [R, D] = [new Float32Array(n), new Float32Array(n)]; // 和右边、下边那一格连得多紧
    for (let i = 0; i < n; i++) {
      if (i % W < W - 1) R[i] = tie(i, i + 1);
      if (i + W < n) D[i] = tie(i, i + W);
    }
    for (let k = 0; k < 60; k++)
      for (let odd = 0; odd < 2; odd++)
        for (let y = 0; y < H; y++)
          for (let x = (y + odd) & 1; x < W; x += 2) {
            const i = y * W + x;
            let [t, m] = [a[i], b[i] + 1e-6];
            if (x) (t += R[i - 1] * v[i - 1]), (m += R[i - 1]);
            if (x < W - 1) (t += R[i] * v[i + 1]), (m += R[i]);
            if (y) (t += D[i - W] * v[i - W]), (m += D[i - W]);
            if (y < H - 1) (t += D[i] * v[i + W]), (m += D[i]);
            v[i] = clamp(v[i] + 1.7 * (t / m - v[i]));
          }
    u = v;
  }
  return u;
}

/** 把一层只有几处有数的图填满：先缩成一级比一级小的，再从小往大补。have 是哪儿有数（0..1） */
export function flood(a, have, w, h) {
  const lv = [{ w, h, a: a.map((v, i) => v * have[i]), n: have.slice() }];
  while (Math.max(lv.at(-1).w, lv.at(-1).h) > 1) {
    const p = lv.at(-1);
    const [W, H] = [(p.w + 1) >> 1, (p.h + 1) >> 1];
    const q = { w: W, h: H, a: new Float32Array(W * H), n: new Float32Array(W * H) };
    for (let y = 0; y < p.h; y++)
      for (let x = 0; x < p.w; x++) {
        const j = (y >> 1) * W + (x >> 1);
        q.a[j] += p.a[y * p.w + x];
        q.n[j] += p.n[y * p.w + x];
      }
    for (let j = 0; j < W * H; j++) {
      const k = Math.min(1, q.n[j]) / Math.max(1e-9, q.n[j]);
      q.a[j] *= k;
      q.n[j] *= k;
    }
    lv.push(q);
  }
  let up = null;
  for (let l = lv.length - 1; l >= 0; l--) {
    const { w: W, h: H, a, n } = lv[l];
    const o = new Float32Array(W * H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        let under = 0;
        if (up) {
          const p = lv[l + 1];
          const [fx, fy] = [clamp((x - 0.5) / 2, 0, p.w - 1), clamp((y - 0.5) / 2, 0, p.h - 1)];
          const [x0, y0] = [fx | 0, fy | 0];
          const [x1, y1] = [Math.min(p.w - 1, x0 + 1), Math.min(p.h - 1, y0 + 1)];
          const [s, t] = [fx - x0, fy - y0];
          under = (up[y0 * p.w + x0] * (1 - s) + up[y0 * p.w + x1] * s) * (1 - t) + (up[y1 * p.w + x0] * (1 - s) + up[y1 * p.w + x1] * s) * t;
        }
        o[i] = a[i] + under * (1 - n[i]);
      }
    up = o;
  }
  return up;
}

/** 前头那一层里最要紧的那一片。share 小于 1，赶得上它几成的几片也算进来：并排站着的几个人 */
function main(near, w, h, who, heat, share = 1) {
  const all = parts(near, w, h, who).map((p) => [p.it.reduce((t, i) => t + heat[i], 0), p]);
  const top = Math.max(...all.map((p) => p[0]));
  const out = new Uint8Array(w * h);
  for (const [v, { it }] of all) if (v >= top * share) for (const i of it) out[i] = 1;
  return out;
}

/** 零碎的不算主角：连成一片的里头，够大的留下；小的得和最大的那片差不多近，不然是远处的烟囱、招牌，还给背景 */
function sift(near, w, h, who) {
  const all = parts(near, w, h, who);
  const top = all.reduce((a, b) => (b.n * b.z > a.n * a.z ? b : a), { n: 0, z: 0, it: [] });
  for (const c of all) {
    if (c === top) continue;
    const small = c.n < 0.0006 || c.z < top.z * mix(0.75, 0.45, soft(0.004, 0.06, c.n));
    // 远一点、可是自成一个轮廓的（街那头撑伞的人、沙发上的猫），也是角色
    const alone = c.n > 0.007 && c.n < 0.12 && c.z > top.z * 0.12 && !c.it.some((i) => i < w || i >= w * (h - 1) || i % w === 0 || i % w === w - 1);
    if (small && !alone) for (const i of c.it) who[i] = 0;
  }
  return who;
}

/** 真站在前头的东西，边上有断口：里头外头远近差一截。慢慢近过来的墙和地，圈出来的边上什么也没断，还给背景 */
function stand(near, w, h, who) {
  for (const { it } of parts(near, w, h, who)) {
    let [n, cut] = [0, 0];
    for (const i of it) {
      const [x, y] = [i % w, (i / w) | 0];
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [p, q] = [x + a, y + b];
        if (p < 0 || q < 0 || p >= w || q >= h || who[q * w + p]) continue;
        const [far, deep] = [near[clamp(y + b * 3, 0, h - 1) * w + clamp(x + a * 3, 0, w - 1)], near[clamp(y - b * 3, 0, h - 1) * w + clamp(x - a * 3, 0, w - 1)]];
        n++;
        if (deep - far > 0.05) cut++;
      }
    }
    if (n && cut < n * 0.3) for (const i of it) who[i] = 0;
  }
  return who;
}

/** 人身上被围住的洞：洞里和洞边差不多近，是他自己的衣服，补上；远得多的是真的看穿过去的，胳膊和腰之间那种，留着 */
function patch(near, w, h, who) {
  const hole = parts(near, w, h, Uint8Array.from(who, (v) => 1 - v));
  for (const { it, n } of hole) {
    if (n > 0.2) continue;
    let edge = 0;
    const rim = [];
    for (const i of it) {
      const x = i % w;
      if (!x || x === w - 1 || i < w || i + w >= w * h) edge++;
      for (const j of [x ? i - 1 : i, x < w - 1 ? i + 1 : i, i >= w ? i - w : i, i + w < w * h ? i + w : i]) if (who[j]) rim.push(near[j]);
    }
    if (!rim.length || edge > Math.sqrt(it.length) * 1.5) continue;
    // 和洞边最远的那几处比：手里提着灯，灯和衣服之间的洞，洞边一半是近处的灯
    const at = (a, q) => a.sort((x, y) => x - y)[Math.floor(a.length * q)];
    if (at(it.map((i) => near[i]), 0.5) > at(rim, 0.25) * 0.75) for (const i of it) who[i] = 1;
  }
  return who;
}

/** 前头那一层分成一片一片：it 是哪几格，z 多近，n 占整张画几成 */
function parts(near, w, h, who) {
  const G = w * h;
  const seen = new Uint8Array(G);
  const all = [];
  for (let s = 0; s < G; s++) {
    if (!who[s] || seen[s]) continue;
    const it = [s];
    seen[s] = 1;
    for (let k = 0; k < it.length; k++) {
      const i = it[k];
      const x = i % w;
      for (const j of [x ? i - 1 : i, x < w - 1 ? i + 1 : i, i >= w ? i - w : i, i + w < G ? i + w : i]) if (who[j] && !seen[j]) seen[j] = it.push(j) && 1;
    }
    const z = it.map((i) => near[i]).sort((a, b) => a - b)[Math.floor(it.length * 0.7)];
    all.push({ it, z, n: it.length / G });
  }
  return all;
}

/** S 是 storm 的 read 看出来的：near 远近，ground 哪儿是地，starAt 哪儿要紧。
    返回 mask 谁在前头（0..1），fore 前头那一层的远近，back 背景那一层的远近（人挡住的地方也补上了），star 主角有多近 */
export function cast(S) {
  const { w, h, near, aw, ah } = S;
  const G = w * h;
  const lean = vote(S);
  const mask = Float32Array.from(patch(near, w, h, sift(near, w, h, stand(near, w, h, Uint8Array.from(lean, (v) => (v > 0.5 ? 1 : 0))))));
  let [t, n] = [0, 1e-6];
  for (let i = 0; i < G; i++) {
    const s = S.starAt((((i % w) + 0.5) / w) * aw, ((((i / w) | 0) + 0.5) / h) * ah) * mask[i];
    t += s * near[i];
    n += s;
  }
  // 边上那一两格是前后揉在一起的，两边都不拿来填
  const shrink = slide(mask, w, h, 1, 1);
  const grown = slide(mask, w, h, 2, -1);
  return {
    mask,
    fore: flood(near, shrink, w, h),
    back: flood(near, grown.map((v) => 1 - v), w, h),
    star: n > 1 ? t / n : near.slice().sort()[Math.floor(G * 0.7)],
    part: mask.reduce((a, b) => a + b, 0) / G,
  };
}

/** 每一处的颜色跟主角身上平均的颜色差多少，0..1。先抹匀，零碎的花纹不算 */
function distinct(hue, w, h, mask) {
  const G = w * h;
  const R = Math.round(Math.max(w, h) * 0.03);
  const ch = [0, 1, 2].map((c) => box(Float32Array.from({ length: G }, (_, i) => hue[i * 3 + c]), w, h, R));
  const mean = [0, 0, 0];
  let n = 1e-6;
  for (let i = 0; i < G; i++) {
    if (mask && !mask[i]) continue;
    n++;
    for (let c = 0; c < 3; c++) mean[c] += ch[c][i];
  }
  const out = new Float32Array(G);
  let top = 1e-6;
  for (let i = 0; i < G; i++) top = Math.max(top, (out[i] = Math.hypot(...[0, 1, 2].map((c) => ch[c][i] - mean[c] / n)) * (mask ? 0.2 + 0.8 * mask[i] : 1)));
  return out.map((v) => v / top);
}
/** 方框里的平均，横着竖着各走一遍 */
function box(a, w, h, r) {
  const go = (a, n, m, s, t) => {
    const o = new Float32Array(a.length);
    for (let j = 0; j < m; j++) {
      let v = 0;
      for (let i = -r; i <= r; i++) v += a[j * t + clamp(i, 0, n - 1) * s];
      for (let i = 0; i < n; i++) {
        o[j * t + i * s] = v / (2 * r + 1);
        v += a[j * t + Math.min(n - 1, i + r + 1) * s] - a[j * t + Math.max(0, i - r) * s];
      }
    }
    return o;
  };
  return go(go(a, w, h, 1, w), h, w, w, 1);
}

/** 主角在哪、有多大，哪几条画边没有贴着他（可以从那边伸出画框），和值得凑近看的几处。长度以画的长边为 1 */
export function frame(S, C) {
  const { w, h, aw, ah, face, starAt, near, hue, ground, here } = S;
  const G = w * h;
  const X = (i) => (((i % w) + 0.5) / w) * aw;
  const Y = (i) => ((((i / w) | 0) + 0.5) / h) * ah;
  const on = C.part > 0.015;
  const heat = new Float32Array(G);
  for (let i = 0; i < G; i++) heat[i] = starAt(X(i), Y(i)) * (on ? 0.12 + 0.88 * C.mask[i] : 1) * (0.3 + 0.7 * soft(0.1, 0.5, near[i]));
  // 心：前头那一层按要紧程度加权的中间；大小是离心的平均路程
  let [x, y, n, r] = [0, 0, 1e-6, 0];
  for (let i = 0; i < G; i++) {
    const q = heat[i] ** 2;
    x += X(i) * q;
    y += Y(i) * q;
    n += q;
  }
  [x, y] = [x / n, y / n];
  if (here) [x, y] = here;
  for (let i = 0; i < G; i++) r += (Math.hypot(X(i) - x, Y(i) - y) * heat[i] ** 2) / n;
  const side = [0, 0, 0, 0];
  for (let j = 0; j < h; j++) (side[0] += C.mask[j * w] / h), (side[2] += C.mask[j * w + w - 1] / h);
  let floor = 0; // 脚下有没有地：有的话人是站着的，别让脚伸到画框外头悬着
  for (let j = 0; j < w; j++) (side[1] += C.mask[j] / w), (side[3] += C.mask[(h - 1) * w + j] / w), (floor += ground[(h - 1) * w + j] / w);
  // 主角离四边各有多远：偏着的，镜头往那边让一点，推近的时候才不会把脚切掉
  const span = [aw, ah, 0, 0];
  for (let i = 0; i < G; i++) if (C.mask[i]) (span[0] = Math.min(span[0], X(i))), (span[1] = Math.min(span[1], Y(i))), (span[2] = Math.max(span[2], X(i))), (span[3] = Math.max(span[3], Y(i)));
  const lean = on ? [clamp((span[0] + span[2] - aw) / 2, -0.03, 0.03), clamp((span[1] + span[3] - ah) / 2, -0.03, 0.03)] : [0, 0];
  // 一小片里明暗差得多不多：黑成一团、白成一片的地方，凑近了没东西看
  const lum = Float32Array.from({ length: G }, (_, i) => hue[i * 3] * 0.3 + hue[i * 3 + 1] * 0.59 + hue[i * 3 + 2] * 0.11);
  const [m1, m2] = [box(lum, w, h, 5), box(lum.map((v) => v * v), w, h, 5)];
  const busy = m1.map((v, i) => soft(0.015, 0.07, Math.sqrt(Math.max(0, m2[i] - v * v))));
  // 特写：先是脸。用户指了就看他指的；眼睛认得准就凑近眼睛；认不准，脸多半在前头那个人最上面的一截
  const spots = [];
  if (here) spots.push({ x: here[0], y: here[1], r: 0.14, eyes: 1 });
  else if (face.sure) {
    const [a, b] = face.at.map(([u, v]) => [u * aw, v * ah]);
    const gap = Math.hypot(a[0] - b[0], a[1] - b[1]);
    const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // 他占了大半张画，这两点却紧挨着、又在他正中间：是鼻孔，不是眼睛。看大一点，整张脸都在里头
    const nose = C.part > 0.5 && gap < 0.085 && Math.hypot(c[0] - x, c[1] - y) < 0.1;
    if (gap < 0.3 && starAt(...c) > 0.5) spots.push({ x: c[0], y: c[1], r: nose ? 0.22 : clamp(gap * 1.5, 0.09, 0.2), eyes: nose ? 0 : 1 });
  }
  if (!spots.length && on) {
    const lead = main(near, w, h, C.mask, heat);
    const long = Math.max(w, h);
    const wide = (y) => lead.subarray(y * w, y * w + w).reduce((t, v) => t + v, 0);
    let top = 0;
    while (top < h - 1 && wide(top) < w * 0.02) top++;
    // 最上面这一截里，哪一段又有他、又看得出东西。两个人并排坐着，就挑一个，别落在中间的空当里
    const end = Math.min(h, top + Math.round(0.2 * long));
    const col = new Float32Array(w);
    let n = 0;
    for (let y = top; y < end; y++) for (let x = 0; x < w; x++) if (lead[y * w + x]) (col[x] += 0.06 + busy[y * w + x]), n++;
    const R = Math.round(0.09 * long);
    const run = box(col, w, 1, R);
    const at = run.indexOf(Math.max(...run));
    let [m, t] = [0, 1e-6];
    for (let x = Math.max(0, at - R); x <= Math.min(w - 1, at + R); x++) (m += x * col[x]), (t += col[x]);
    const size = Math.min(0.3, n / Math.max(1, end - top) / long); // 这一截平均多宽
    if (n) spots.push({ x: (m / t / w) * aw, y: (top / h) * ah + clamp(size * 0.62, 0.09, 0.15), r: clamp(size * 0.6, 0.12, 0.19) });
  }
  // 颜色跟身上别处不一样的更值得看：肩上的绿鹦鹉、手里亮着的灯
  const odd = distinct(hue, w, h, on ? C.mask : null);
  const cool = heat.map((v, i) => v * (0.25 + odd[i]) * (0.15 + 0.85 * busy[i]));
  const near2 = (s, k) => {
    for (let i = 0; i < G; i++) cool[i] *= 1 - Math.exp(-((X(i) - s.x) ** 2 + (Y(i) - s.y) ** 2) / (2 * (s.r * k) ** 2));
  };
  spots.forEach((s) => near2(s, 1.3));
  while (spots.length < 5) {
    let [top, at] = [-1, 0];
    // 看一小片的平均，不看一个点
    for (let j = 4; j < h - 4; j += 3)
      for (let i = 4; i < w - 4; i += 3) {
        let v = 0;
        for (let b = -4; b <= 4; b += 4) for (let a = -4; a <= 4; a += 4) v += cool[clamp(j + b, 0, h - 1) * w + clamp(i + a, 0, w - 1)];
        const [u, t] = [X(j * w + i), Y(j * w + i)];
        v *= soft(0.02, 0.12, Math.min(u, aw - u)) * soft(0.02, 0.12, Math.min(t, ah - t));
        if (v > top) (top = v), (at = j * w + i);
      }
    const s = { x: X(at), y: Y(at), r: 0.17 };
    spots.push(s);
    near2(s, 1);
  }
  const cut = (v) => Math.round(v * 1e4) / 1e4;
  // 前头只有一小条贴着画边的东西（伸进湖里的栈桥），这张画看的是风景：热闹放到天上去，从地平线后头升起来
  const lead = main(near, w, h, C.mask, heat);
  let [low, size] = [0, 0];
  for (let i = 0; i < G; i++) if (lead[i]) size++, (i >= w * (h - 1) || i % w === 0 || i % w === w - 1) && low++;
  const scene = !on || (C.part < 0.12 && size < G * 0.1 && low > Math.sqrt(size) * 0.25);
  let wall = C.star * 0.75;
  if (scene) {
    const top = near.slice(0, w * 3).sort()[(w * 3) >> 1];
    wall = top + 0.02;
    let [sx, sy, n] = [0, 0, 1e-6];
    for (let i = 0; i < w; i++) {
      let j = 0;
      while (j < h && near[j * w + i] < wall) j++;
      if (j < h * 0.03) continue;
      sx += X(i) * j;
      sy += (j / h) * ah * j;
      n += j;
    }
    // 看不见天的（森林、墙），就垫在最远的三成后面
    if (n > w * h * 0.06) [x, y, r] = [sx / n, sy / n, 0.2];
    else wall = near.slice().sort()[Math.floor(G * 0.3)];
  }
  // 身后的东西要露得出来：人占得越宽，喷的漆、炸开的圈就得越大。从小往大试，直到看得见的有画的 want 这么多。wide、tall 是半径一那么大时横竖各伸出去多少
  const show = (from, most, want, wide, tall) => {
    const open = Uint8Array.from({ length: G }, (_, i) => (!C.mask[i] && C.back[i] + ground[i] * 0.09 * wall < wall ? 1 : 0));
    let R = from;
    for (; R < most; R *= 1.06) {
      let n = 0;
      for (let i = 0; i < G; i++) if (open[i]) n += ((X(i) - x) / wide / R) ** 2 + ((Y(i) - y) / tall / R) ** 2 < 1 ? 1 : 0;
      if (n > want * G) break;
    }
    return Math.min(R, most);
  };
  const big = scene ? 0.62 : show(clamp(Math.max(r * 2.6, 1.55 * Math.sqrt((C.part * aw * ah) / Math.PI)), 0.2, 0.85), 0.85, 0.2, 1, 1);
  const paint = show(r * 1.15, 0.42, 0.2, 1.45, 1.25);
  // 只有主角，前头别的东西（一丛草）不算；他脚在哪
  const stars = main(near, w, h, C.mask, heat, 0.3);
  C.lead = slide(Float32Array.from(stars), w, h, 2, -1);
  // 顶着画的上沿又靠着一边的，多半是一栋楼、一棵大树，不是谁：影子一张张错开就看不懂了
  const on_ = (from, step, n) => Array.from({ length: n }, (_, k) => stars[from + k * step]).some(Boolean);
  C.figure = !scene && !(on_(0, 1, w) && (on_(0, w, h) || on_(w - 1, w, h)));
  let foot = [x, ah];
  for (let j = h - 1; j >= 0 && on; j--) {
    const row = [...stars.subarray(j * w, j * w + w).keys()].filter((i) => stars[j * w + i]);
    if (row.length < w * 0.01) continue;
    foot = [mix(x, X(row[row.length >> 1]), 0.5), Y(j * w)];
    break;
  }
  return { scene: scene ? 1 : 0, wall: cut(wall), haze: cut(scene ? 0.3 : mix(0.5, 1, soft(0.03, 0.2, C.part))), heart: [x, y, r].map(cut), big: cut(big), paint: cut(paint), lean: lean.map(cut), foot: foot.map(cut), pop: side.map((v, i) => (on && v < 0.05 && !(i === 3 && floor > 0.5) ? 1 : 0)), spots: spots.map((s) => [s.x, s.y, s.r, s.eyes || 0].map(cut)) };
}
