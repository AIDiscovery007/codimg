/* 针脚从哪来：看一张画处处平滑的走向（flow.mjs），一层层排针、配线色、定先后。
   都不碰页面，整段在后台线程里跑（codimgNeedle），主线程不卡。长度单位：算的时候是分析格，交出去是原图像素 */

/** 排针。px：RGBA；K：一个原图像素几格；sw：线宽（格）；ground：留白不绣的底色，没有就是 null；focus：[x, y] 格，没有就在 seek 那张小图上找 */
function codimgStitch({ px, w, h, K, sw, seed, ground, focus, many, seek, fine }) {
  let s0 = (seed * 2654435761) >>> 0 || 1;
  const rnd = () => {
    s0 = (s0 + 0x6d2b79f5) | 0;
    let t = Math.imul(s0 ^ (s0 >>> 15), 1 | s0);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const N = w * h;
  const raw = [0, 1, 2].map((c) => {
    const a = new Float32Array(N);
    for (let i = 0; i < N; i++) a[i] = px[i * 4 + c];
    return a;
  });
  const soft = raw.map((a) => codimgBlur(a, w, h, 1, 2));
  const calm = soft.map((a) => codimgBlur(a, w, h, 2, 2)); // 看走到哪儿颜色才算变了：不理会细碎的纹理，针脚才够长
  // 走向用半幅的图算就够了，还更顺
  const [hw, hh] = [(w + 1) >> 1, (h + 1) >> 1];
  const half = soft.map((a) => codimgHalf(a, w, h));
  const edges = codimgEdges(half, hw, hh).map((a) => codimgBlur(a, hw, hh, 2));
  // 皮肤、虚掉的背景这种淡淡的起伏不听：一块块各走各的，丝光一照，脸上就是斑
  const [ux, uy] = codimgSpread(codimgSlant(edges, (m, e) => (m / (e + 0.4)) * ((e * e) / (e * e + 4900))), hw, hh, 5, true);
  const L = new Float32Array(N);
  for (let i = 0; i < N; i++) L[i] = raw[0][i] * 0.3 + raw[1][i] * 0.6 + raw[2][i] * 0.1;

  // 留白：从四边往里灌，灌得到的同色地方就是底
  const bare = new Uint8Array(N);
  if (ground) {
    const st = [];
    const is = (i) => Math.max(Math.abs(raw[0][i] - ground[0]), Math.abs(raw[1][i] - ground[1]), Math.abs(raw[2][i] - ground[2])) < 9;
    const put = (i) => !bare[i] && is(i) && ((bare[i] = 1), st.push(i));
    for (let x = 0; x < w; x++) put(x), put(N - 1 - x);
    for (let y = 0; y < h; y++) put(y * w), put(y * w + w - 1);
    while (st.length) {
      const i = st.pop();
      const x = i % w;
      if (x) put(i - 1);
      if (x < w - 1) put(i + 1);
      if (i >= w) put(i - w);
      if (i < N - w) put(i + w);
    }
  }

  // 线稿：细处比粗处暗的地方。深色画里的亮线也算，淡一些
  const a1 = codimgBlur(L, w, h, 1, 1);
  const a2 = codimgBlur(L, w, h, Math.max(2, Math.round(sw)), 2);
  const line = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const d = (a2[i] - a1[i]) * (d_(a2[i]) || 1);
    line[i] = 255 * Math.min(1, Math.max(0, d > 0 ? d * 0.085 - 0.12 : -d * 0.05 - 0.14));
  }
  /** 暗处的反差要放大了看，和眼睛一样 */
  function d_(v) {
    return 90 / (v + 45);
  }

  const seen = focus ? { at: [[focus[0] / w, focus[1] / h]], sure: true } : codimgEyes(seek);
  const eyes = seen.at.map((e) => [e[0] * w, e[1] * h]);
  if (!focus) focus = [0, 1].map((c) => eyes.reduce((t, e) => t + e[c], 0) / eyes.length);

  /* 排针：从一根的两旁接着排下一根，邻针挨着、针头错开；挨不到的角落再随手补 */
  const cap = Math.round(many * 2);
  const geo = new Float32Array(cap * 4); // x y 角度 半长（格）
  const wide = new Float32Array(cap);
  const layer = new Uint8Array(cap);
  const col = new Uint8Array(cap * 8);
  let n = 0;
  const sim = raw.map(() => new Float32Array(N)); // 绣到现在看上去的颜色
  const cov = new Uint8Array(N);
  let lx = 0, ly = 0, dx = 0, dy = 0; // prettier-ignore
  /** 从 (x,y) 沿 (dx,dy) 能走多远。颜色变了、走向拐了、撞上别的针、到了留白，都停 */
  const reach = (x, y, sgn, far, C, tol, bend, over, c2, s2) => {
    let hit = 0;
    const o = (y | 0) * w + (x | 0);
    const [r, g, b] = [C[0][o], C[1][o], C[2][o]];
    let t = 0.8;
    for (; t <= far; t += 0.8) {
      const [X, Y] = [x + dx * t * sgn, y + dy * t * sgn];
      if (X < 0 || Y < 0 || X >= w || Y >= h) return t;
      const i = (Y | 0) * w + (X | 0);
      if (bare[i]) return t - 0.6;
      if (Math.abs(C[0][i] - r) * 0.8 + Math.abs(C[1][i] - g) * 1.2 + Math.abs(C[2][i] - b) * 0.6 > tol) return t - 0.8;
      const j = (Y >> 1) * hw + (X >> 1);
      if (ux[j] * c2 + uy[j] * s2 < bend) return t - 0.8;
      if (cov[i]) {
        if ((hit += 0.8) > over) return t;
      } else hit = 0;
    }
    return far;
  };
  const qx = new Float32Array(1 << 18);
  const qy = new Float32Array(1 << 18);
  const pass = (lay, { wd, long, short, tol, bend, C, by = C, over: lap = 4, only, most }) => {
    cov.fill(0);
    let [head, tail] = [0, 0];
    const M = qx.length - 1;
    const end = Math.min(cap, n + most);
    const push = (x, y) => {
      if (tail - head < M) (qx[tail & M] = x), (qy[tail++ & M] = y);
    };
    const sew = (x, y) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return;
      const i = (y | 0) * w + (x | 0);
      if (cov[i] || bare[i] || (only && !only[i])) return;
      const j = (y >> 1) * hw + (x >> 1);
      const a = 0.5 * Math.atan2(uy[j], ux[j]) + (rnd() - 0.5) * 0.07;
      [dx, dy] = [Math.cos(a), Math.sin(a)];
      const len = long * (0.5 + 0.5 * rnd());
      const part = 0.25 + 0.5 * rnd();
      const over = wd * lap * (0.4 + 1.2 * rnd());
      const p = Math.max(wd * 0.3, reach(x, y, 1, len * part, by, tol, bend, over, ux[j], uy[j]));
      const q = Math.max(wd * 0.3, reach(x, y, -1, len * (1 - part), by, tol, bend, over, ux[j], uy[j]));
      let [t0, t1] = [-q, p];
      if (t1 - t0 < short) {
        const m = (t0 + t1) / 2;
        [t0, t1] = [m - short / 2, m + short / 2];
      }
      const at = (t) => Math.min(h - 1, Math.max(0, (y + dy * t) | 0)) * w + Math.min(w - 1, Math.max(0, (x + dx * t) | 0));
      const in0 = at(t0 + (t1 - t0) * 0.14);
      const in1 = at(t1 - (t1 - t0) * 0.14);
      // 线是一绺一绺配的：每根深浅差一点，再归并到有数的几百种线色
      const lum = 1 + (rnd() - 0.5) * (lay === 3 ? 0.05 : 0.11);
      const c = [];
      for (const k of [in0, in1]) for (let v = 0; v < 3; v++) c.push(Math.min(255, Math.max(0, Math.round((C[v][k] * lum + (rnd() - 0.5) * 3) / 5) * 5)));
      const o = n * 4;
      const mid = (t0 + t1) / 2;
      geo[o] = x + dx * mid;
      geo[o + 1] = y + dy * mid;
      geo[o + 2] = a;
      geo[o + 3] = (t1 - t0) / 2;
      wide[n] = wd * (0.88 + 0.24 * rnd());
      layer[n] = lay;
      col.set([c[0], c[1], c[2], 0, c[3], c[4], c[5], 0], n * 8);
      n++;
      const [e, f] = [wd / 2, 1 / (t1 - t0)];
      for (let t = t0; t <= t1; t += 0.7) {
        const m = (t - t0) * f;
        for (let s = -e; s <= e; s += 0.7) {
          const [X, Y] = [(x + dx * t - dy * s) | 0, (y + dy * t + dx * s) | 0];
          if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
          const k = Y * w + X;
          cov[k] = 1;
          sim[0][k] = c[0] + (c[3] - c[0]) * m;
          sim[1][k] = c[1] + (c[4] - c[1]) * m;
          sim[2][k] = c[2] + (c[5] - c[2]) * m;
        }
      }
      for (const side of [1, -1]) {
        const t = t0 + (t1 - t0) * (0.15 + 0.7 * rnd());
        const s = side * wd * 0.92;
        push(x + dx * t - dy * s, y + dy * t + dx * s);
      }
    };
    // 种子撒得开，一片一片各自长起来
    const grid = Math.max(6, wd * 9);
    const spots = [];
    for (let y = grid / 2; y < h; y += grid) for (let x = grid / 2; x < w; x += grid) spots.push([x + (rnd() - 0.5) * grid, y + (rnd() - 0.5) * grid]);
    for (let i = spots.length - 1; i > 0; i--) {
      const j = (rnd() * (i + 1)) | 0;
      [spots[i], spots[j]] = [spots[j], spots[i]];
    }
    const drain = () => {
      while (head < tail && n < end) {
        const k = head++ & M;
        sew(qx[k], qy[k]);
      }
    };
    for (const [x, y] of spots) {
      sew(x, y);
      if (only) drain();
    }
    drain();
    for (let k = 0, i = (rnd() * N) | 0; k < N && n < end; k++, i = (i + 7919) % N) if (!cov[i]) sew((i % w) + 0.5, ((i / w) | 0) + 0.5), drain();
  };
  const bend = (deg) => Math.cos((2 * deg * Math.PI) / 180);
  pass(0, { wd: sw * 1.25, long: sw * 20, short: sw * 6, tol: 110, bend: bend(20), C: soft, by: calm, most: many * 0.5 });
  pass(1, { wd: sw, long: sw * 21, short: sw * 8, tol: 50, bend: bend(15), C: soft, by: calm, over: 10, most: many * 0.6 });
  /** 绣出来和画差得多的地方，换细一号的线再绣一层 */
  const off = (tol) => {
    const e = new Float32Array(N);
    for (let i = 0; i < N; i++) if (!bare[i]) e[i] = Math.abs(sim[0][i] - raw[0][i]) * 0.8 + Math.abs(sim[1][i] - raw[1][i]) * 1.2 + Math.abs(sim[2][i] - raw[2][i]) * 0.6;
    const b = codimgBlur(e, w, h, 1, 1);
    const m = new Uint8Array(N);
    for (let i = 0; i < N; i++) m[i] = b[i] > tol * (0.45 + 0.55 * Math.min(1, L[i] / 110)) ? 1 : 0;
    return m;
  };
  pass(2, { wd: sw * 0.7, long: sw * 12, short: sw * 4.6, tol: 44, bend: bend(18), C: raw, by: soft, over: 6, only: off(30), most: Math.min(many * 0.38, Math.max(many * 0.2, many - n)) });
  pass(3, { wd: sw * 0.52, long: sw * 7, short: sw * 2.2, tol: 34, bend: bend(22), C: raw, over: 2, only: off(34), most: Math.max(many * 0.12, many - n) });

  // 脸、小字这些绣走了样的地方，再对着大一倍的画补细针
  const more = codimgFine(fine, { w, h, sim, bare, ux, uy, hw, hh, sw, rnd, most: Math.min(cap - n, Math.round(many * 0.32)) });
  for (const [x, y, a, l, wd, R, G, B] of more) {
    geo.set([x, y, a, l], n * 4);
    wide[n] = wd;
    layer[n] = 4;
    col.set([R, G, B, 0, R, G, B, 0], n * 8);
    n++;
  }

  const mean = [0, 0, 0];
  for (let i = 0; i < N; i += 7) for (let c = 0; c < 3; c++) mean[c] += (raw[c][i] * 7) / N;
  return { w, h, K, sw, n, geo: geo.slice(0, n * 4), wide: wide.slice(0, n), layer: layer.slice(0, n), col: col.slice(0, n * 8), ux, uy, hw, hh, half, line, focus, eyes, sure: seen.sure, mean, seed };
}

/** 补细针：绣面的颜色和画差得最多的地方先补。每根先试算，盖上去确实更像了才留，所以不会越补越乱。
    返回 [x, y, 角度, 半长, 线宽, r, g, b]，长度是排针的格 */
function codimgFine({ px: raw, w: W, h: H }, { w, h, sim, bare, ux, uy, hw, hh, sw, rnd, most }) {
  const F = W / w;
  const N = W * H;
  // 照着绣的样子：眉眼、笔画这些细线比四周再深一点（亮的再亮一点）。针脚自己有明暗，原样照绣，淡眉毛就淹没了
  const px = new Uint8ClampedArray(raw.length);
  {
    const a = new Float32Array(N);
    for (let i = 0; i < N; i++) a[i] = raw[i * 4] * 0.3 + raw[i * 4 + 1] * 0.6 + raw[i * 4 + 2] * 0.1;
    const b = codimgBlur(a, W, H, Math.round(sw * F * 1.3), 1);
    for (let i = 0; i < N; i++) {
      const d = a[i] - b[i];
      const k = Math.max(0.45, 1 + (d * (d < 0 ? 0.65 : 0.35)) / (a[i] + 12));
      for (let c = 0; c < 3; c++) px[i * 4 + c] = raw[i * 4 + c] * k;
    }
  }
  const now = new Uint8Array(N * 3); // 眼下绣面的颜色
  for (let y = 0; y < H; y++) {
    const fy = Math.min(h - 1, Math.max(0, (y + 0.5) / F - 0.5));
    const y0 = fy | 0;
    const [t, o0, o1] = [fy - y0, y0 * w, Math.min(h - 1, y0 + 1) * w];
    for (let x = 0; x < W; x++) {
      const fx = Math.min(w - 1, Math.max(0, (x + 0.5) / F - 0.5));
      const x0 = fx | 0;
      const s = fx - x0;
      const x1 = Math.min(w - 1, x0 + 1);
      for (let c = 0; c < 3; c++) {
        const a = sim[c];
        now[(y * W + x) * 3 + c] = (a[o0 + x0] * (1 - s) + a[o0 + x1] * s) * (1 - t) + (a[o1 + x0] * (1 - s) + a[o1 + x1] * s) * t;
      }
    }
  }
  const lum = new Float32Array(N);
  for (let i = 0; i < N; i++) lum[i] = px[i * 4] * 0.3 + px[i * 4 + 1] * 0.6 + px[i * 4 + 2] * 0.1;
  // 暗处的反差要放大了看
  const gap = (i) => ((Math.abs(px[i * 4] - now[i * 3]) * 0.8 + Math.abs(px[i * 4 + 1] - now[i * 3 + 1]) * 1.2 + Math.abs(px[i * 4 + 2] - now[i * 3 + 2]) * 0.6) * 150) / (lum[i] + 75);
  const off = new Float32Array(N); // 每一点眼下差多少，绣面改了哪里就更新哪里
  for (let i = 0; i < N; i++) off[i] = gap(i);
  const far = (i, c, l) => ((Math.abs(px[i * 4] - c[0]) * 0.8 + Math.abs(px[i * 4 + 1] - c[1]) * 1.2 + Math.abs(px[i * 4 + 2] - c[2]) * 0.6) * 150) / (l + 75);
  const out = [];
  // 差得够多的点先挑出来，打乱：补针不能从左上往右下排着来
  let some = 0;
  let list = new Uint32Array(1 << 20);
  const plain = (i) => bare[Math.min(h - 1, ((i / W) | 0) / F | 0) * w + Math.min(w - 1, ((i % W) / F) | 0)]; // prettier-ignore
  // 差多少算差得多，看这张画自己：灰蒙蒙的画和花花绿绿的画，都先补各自最差的那一成
  const tally = new Uint32Array(1024);
  let all = 0;
  for (let i = 0; i < N; i += 3) if (!plain(i)) all++, tally[Math.min(1023, off[i]) | 0]++;
  const worst = (part) => {
    let v = 1023;
    for (let t = tally[v]; v > 36 && t < all * part; ) t += tally[--v]; // 差不到 36 的，是每根线自带的那点深浅，补了反而在脸上点出一粒粒黑点
    return v;
  };
  const [bad, poor, fairly, least] = [0.01, 0.03, 0.06, 0.1].map(worst);
  for (let i = 0; i < N; i++)
    if (off[i] > least && !plain(i)) {
      if (some === list.length) {
        const a = new Uint32Array(some * 2);
        a.set(list);
        list = a;
      }
      list[some++] = i;
    }
  for (let i = some - 1; i > 0; i--) {
    const j = (rnd() * (i + 1)) | 0;
    const v = list[i];
    list[i] = list[j];
    list[j] = v;
  }
  // 画分成小格，每格有限额：不然石头、树叶那些碎的地方把针全用光，脸上一根也轮不到
  const cell = sw * 8 * F;
  const cw = Math.ceil(W / cell);
  const used = new Uint16Array(cw * Math.ceil(H / cell));
  const fair = most / used.length;
  const tried = new Uint8Array(N);
  // 线宽几成、每格几份限额、差多少才补
  for (const [thin, share, levels] of [
    [0.5, 1.7, [bad, poor, fairly]],
    [0.34, 2.5, [poor, least]],
    [0.5, 6, [fairly]],
  ]) {
    const wd = sw * thin * F;
    tried.fill(0);
    const e = Math.max(0.5, wd / 2 - 0.3);
    const [long, short] = [sw * 5 * F * (thin + 0.5), wd * 3];
    const R = Math.max(2, Math.round(wd * 0.9));
    for (const T of levels) {
      for (let k = 0; k < some && out.length < most; k++) {
        let i = list[k];
        let top = off[i];
        if (top < T) continue;
        let y = (i / W) | 0;
        let x = i - y * W;
        const full = (x, y) => used[((y / cell) | 0) * cw + ((x / cell) | 0)] > fair * share;
        if (full(x, y)) continue;
        if (x < 3 || y < 3 || x >= W - 3 || y >= H - 3) continue;
        // 挪到近旁差得最多的那一点：细线才压在笔画正中
        for (let v = -2, b = i; v <= 2; v++)
          for (let j = b + v * W - 2, z = j + 5; j < z; j++) if (off[j] > top) (top = off[j]), (i = j);
        if (tried[i]) continue; // 这一点试过了，不成
        tried[i] = 1;
        [x, y] = [i % W, (i / W) | 0];
        if (full(x, y)) continue;
        if (x < R + 1 || y < R + 1 || x >= W - R - 1 || y >= H - R - 1) continue;
        const [gx, gy] = [Math.min(w - 1, (x / F) | 0), Math.min(h - 1, (y / F) | 0)];
        if (plain(i)) continue;
        // 顺着近旁的轮廓走；没有轮廓就随大流
        let [xx, yy, xy] = [0, 0, 0];
        for (let v = -R; v <= R; v += 1)
          for (let u = -R; u <= R; u += 1) {
            const j = i + v * W + u;
            const a = lum[j + 1] - lum[j - 1];
            const b = lum[j + W] - lum[j - W];
            xx += a * a;
            yy += b * b;
            xy += a * b;
          }
        const m = Math.hypot(yy - xx, 2 * xy);
        const g = (gy >> 1) * hw + (gx >> 1);
        const a = m > 0.3 * (xx + yy) && xx + yy > 60 * R * R ? 0.5 * Math.atan2(-2 * xy, yy - xx) : 0.5 * Math.atan2(uy[g], ux[g]);
        const [dx, dy] = [Math.cos(a), Math.sin(a)];
        const c = [0, 0, 0];
        for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) for (let z = 0; z < 3; z++) c[z] += px[(i + v * W + u) * 4 + z] / 18;
        for (let z = 0; z < 3; z++) c[z] += px[i * 4 + z] / 2;
        const l = c[0] * 0.3 + c[1] * 0.6 + c[2] * 0.1;
        // 两头各能伸多长：颜色还是这个颜色，而且还差着
        const reach = (s) => {
          let t = 1;
          for (; t < long / 2; t++) {
            const [X, Y] = [Math.round(x + dx * t * s), Math.round(y + dy * t * s)];
            if (X < 0 || Y < 0 || X >= W || Y >= H) break;
            const j = Y * W + X;
            if (far(j, c, l) > 30 || off[j] < T * 0.25) break;
          }
          return t - 1;
        };
        let [t0, t1] = [-reach(-1), reach(1)];
        if (t1 - t0 < short) {
          const z = (t0 + t1) / 2;
          [t0, t1] = [z - short / 2, z + short / 2];
        }
        let [was, is, n] = [0, 0, 0];
        const hit = [];
        for (let t = t0; t <= t1; t += 0.8)
          for (let s = -e; s <= e; s += 0.8) {
            const X = Math.round(x + dx * t - dy * s);
            const Y = Math.round(y + dy * t + dx * s);
            if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
            const j = Y * W + X;
            hit.push(j);
            was += off[j];
            is += far(j, c, l);
            n++;
          }
        if (!n || is > was * 0.62 || was - is < n * T * 0.3) continue;
        // 和底下的颜色再拉开一点：细线一打光、一挨影子就没那么显了
        for (let z = 0; z < 3; z++) {
          let v = 0;
          for (const j of hit) v += now[j * 3 + z];
          for (const j of hit) now[j * 3 + z] = c[z];
          c[z] = Math.min(255, Math.max(0, c[z] + (c[z] - v / hit.length) * 0.15));
        }
        for (const j of hit) off[j] = gap(j);
        used[((y / cell) | 0) * cw + ((x / cell) | 0)]++;
        const z = (t0 + t1) / 2;
        out.push([(x + 0.5 + dx * z) / F, (y + 0.5 + dy * z) / F, a, (t1 - t0) / 2 / F, (wd / F) * (0.94 + 0.12 * rnd()), ...c]);
      }
    }
  }
  return out;
}

/** 从一点或几点出发，沿着走向走得快、横着走得慢、跨过颜色的边界要费劲：到每一格的路程。from：[[x, y, 起步就算走了多远]…] */
function codimgRoute(S, from) {
  const { hw, hh, ux, uy, half } = S;
  const f = Math.max(1, Math.max(hw, hh) / 230);
  const [W, H] = [Math.ceil(hw / f), Math.ceil(hh / f)];
  const N = W * H;
  const at = (x, y) => Math.min(hh - 1, (y * f) | 0) * hw + Math.min(hw - 1, (x * f) | 0);
  const [cx, cy] = [new Float32Array(N), new Float32Array(N)];
  const c = half.map(() => new Float32Array(N));
  let s0 = (S.seed * 7919) | 0;
  // 一块一块快慢不同，走出来的边就不是一个圈
  const G = 13;
  const gw = Math.ceil(W / G) + 2;
  const pace = Float32Array.from({ length: gw * (Math.ceil(H / G) + 2) }, () => ((s0 = Math.imul(s0 ^ (s0 >>> 13), 1597334677) + 3812015801 | 0), 0.55 + ((s0 >>> 0) / 4294967296) * 1.1)); // prettier-ignore
  const slow = new Float32Array(N);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const [i, j] = [y * W + x, at(x + 0.5, y + 0.5)];
      const a = 0.5 * Math.atan2(uy[j], ux[j]);
      cx[i] = Math.cos(a);
      cy[i] = Math.sin(a);
      for (let k = 0; k < 3; k++) c[k][i] = half[k][j];
      const [gx, gy] = [x / G, y / G];
      const [u, v] = [gx | 0, gy | 0];
      const [s, t] = [gx - u, gy - v];
      slow[i] = (pace[v * gw + u] * (1 - s) + pace[v * gw + u + 1] * s) * (1 - t) + (pace[(v + 1) * gw + u] * (1 - s) + pace[(v + 1) * gw + u + 1] * s) * t;
    }
  const D = new Float32Array(N).fill(1e9);
  // 二叉堆
  const hk = [];
  const hv = [];
  const push = (k, v) => {
    let i = hk.length;
    hk.push(k);
    hv.push(v);
    while (i) {
      const p = (i - 1) >> 1;
      if (hk[p] <= k) break;
      hk[i] = hk[p];
      hv[i] = hv[p];
      i = p;
    }
    hk[i] = k;
    hv[i] = v;
  };
  const pop = () => {
    const v = hv[0];
    const [k, z] = [hk.pop(), hv.pop()];
    const n = hk.length;
    if (n) {
      let i = 0;
      for (;;) {
        let j = 2 * i + 1;
        if (j >= n) break;
        if (j + 1 < n && hk[j + 1] < hk[j]) j++;
        if (hk[j] >= k) break;
        hk[i] = hk[j];
        hv[i] = hv[j];
        i = j;
      }
      hk[i] = k;
      hv[i] = z;
    }
    return v;
  };
  const cell = (x, y) => Math.min(H - 1, Math.max(0, (y / 2 / f) | 0)) * W + Math.min(W - 1, Math.max(0, (x / 2 / f) | 0));
  for (const [x, y, d = 0] of from) push((D[cell(x, y)] = d), cell(x, y));
  const done = new Uint8Array(N);
  while (hk.length) {
    const i = pop();
    if (done[i]) continue;
    done[i] = 1;
    const [x, y] = [i % W, (i / W) | 0];
    for (let v = -1; v <= 1; v++)
      for (let u = -1; u <= 1; u++) {
        const [X, Y] = [x + u, y + v];
        if ((!u && !v) || X < 0 || Y < 0 || X >= W || Y >= H) continue;
        const j = Y * W + X;
        if (done[j]) continue;
        const side = u * -cy[i] + v * cx[i];
        const edge = Math.abs(c[0][i] - c[0][j]) + Math.abs(c[1][i] - c[1][j]) + Math.abs(c[2][i] - c[2][j]);
        const d = D[i] + (Math.sqrt(u * u + v * v + 4.5 * side * side) + Math.min(9, edge * 0.05)) * slow[j];
        if (d < D[j]) push((D[j] = d), j);
      }
  }
  return { D, W, H, f, cell };
}

/** 路程换成名次：每一刻绣的面积一样多。返回查 (x, y) 排第几（0 到 1）的函数 */
function codimgRank({ D, W, H, f }) {
  const by = Uint32Array.from(D.keys()).sort((a, b) => D[a] - D[b]);
  const rank = new Float32Array(D.length);
  by.forEach((i, r) => (rank[i] = r / D.length));
  return (x, y) => {
    const [fx, fy] = [Math.min(W - 1, Math.max(0, x / 2 / f - 0.5)), Math.min(H - 1, Math.max(0, y / 2 / f - 0.5))];
    const [a, b] = [fx | 0, fy | 0];
    const [s, t, c, d] = [fx - a, fy - b, Math.min(W - 1, a + 1), Math.min(H - 1, b + 1)];
    return (rank[b * W + a] * (1 - s) + rank[b * W + c] * s) * (1 - t) + (rank[d * W + a] * (1 - s) + rank[d * W + c] * s) * t;
  };
}

/** 定先后，装成能直接送进显存的两份：f 每针 8 个数 [x, y, 角度, 半长, 线宽, 拆线的名次, 随机数, 第几层]，c 每针两头的颜色。
    from：从哪儿绣起；tail：线头在哪（格）。late：从第几针起慢下来 */
function codimgOrder(S, from, tail) {
  const { n, geo, wide, layer, col, K, eyes } = S;
  const way = codimgRoute(S, [from]);
  // 往眼睛收：离起点越近、离眼睛越远的越先绣，剩下的一圈圈缩到眼睛上。起点就在眼睛旁边的，照普通路程绣，不硬留到最后
  const near = codimgRank(way);
  const last = S.sure ? eyes.filter((e) => near(...e) > 0.24) : [];
  if (last.length) {
    last.sort((a, b) => near(...b) - near(...a));
    const back = codimgRoute(S, last.map((e, k) => [...e, k * 7])); // 一双眼睛，近的那只先收口
    way.D = way.D.map((d, i) => d / (d + back.D[i] + 1e-6));
  }
  const go = codimgRank(way);
  const out = (S.out ||= codimgRank(codimgRoute(S, [tail])));
  let s0 = 12345;
  const rnd = () => ((s0 = Math.imul(s0 ^ (s0 >>> 15), 2246822519) + 1640531527 | 0), (s0 >>> 0) / 4294967296); // prettier-ignore
  const R = Math.max(S.w, S.h) * 0.011; // 瞳孔那么大
  const key = new Float32Array(n);
  const gone = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const [x, y] = [geo[i * 4], geo[i * 4 + 1]];
    const l = layer[i];
    const r = rnd();
    // 细针要等四周的长针都落定了再下，不然又被盖回去；同是补的细针，照补的先后来
    const ring = l < 2 ? 0 : S.sw * (l < 4 ? 5 : 8);
    const g = ring ? Math.max(go(x, y), go(x + ring, y), go(x - ring, y), go(x, y + ring), go(x, y - ring)) : go(x, y);
    key[i] = g + [0, 0.07, 0.11, 0.125, 0.145][l] + (l < 4 ? r * 0.018 : (i / n) * 0.012);
    if (last.some((p) => Math.hypot(x - p[0], y - p[1]) < R + ring * 1.5)) key[i] = 1.2 + l * 0.02 + (l < 4 ? r * 0.02 : (i / n) * 0.02);
    gone[i] = (out(x, y) + [0.13, 0.07, 0.03, 0, 0][l] + r * 0.02) / 1.15;
  }
  const by = Uint32Array.from(key.keys()).sort((a, b) => key[a] - key[b]);
  const f = new Float32Array(n * 8);
  const c = new Uint8Array(n * 8);
  by.forEach((i, j) => {
    f.set([geo[i * 4] / K, geo[i * 4 + 1] / K, geo[i * 4 + 2], geo[i * 4 + 3] / K, wide[i] / K, gone[i], rnd(), layer[i]], j * 8);
    c.set(col.subarray(i * 8, i * 8 + 8), j * 8);
  });
  // 拆线时线头跟着谁走：按拆的先后也排一遍
  const undo = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => f[a * 8 + 5] - f[b * 8 + 5]);
  const d = { f, c, n, late: Math.round(n * 0.93), undo };
  if (S.back) d.back = codimgReverse(d, S.w / K, S.h / K, S.sw / K, rnd);
  return d;
}

/** 绣背：左右相反，颜色闷一点，针脚毛一点；一块绣完，线从背后牵到下一块，牵出横七竖八的过渡线和线结 */
function codimgReverse(d, W, H, sw, r) {
  const every = 26;
  const more = Math.floor(d.n / every);
  const n = d.n + more * 2;
  const f = new Float32Array(n * 8);
  const c = new Uint8Array(n * 8);
  let m = 0;
  const far = Math.max(W, H) * 0.075;
  const put = (x, y, a, l, w, gone, k, layer, cols, dim) => {
    while (a > Math.PI / 2) a -= Math.PI;
    while (a <= -Math.PI / 2) a += Math.PI;
    f.set([x, y, a, l, w, gone, k, layer], m * 8);
    for (let v = 0; v < 8; v++) {
      const g = cols[v < 4 ? 0 : 4] * 0.3 + cols[v < 4 ? 1 : 5] * 0.6 + cols[v < 4 ? 2 : 6] * 0.1;
      c[m * 8 + v] = Math.min(255, (cols[v] * 0.8 + g * 0.2) * dim);
    }
    m++;
  };
  for (let i = 0; i < d.n; i++) {
    const o = i * 8;
    const cols = d.c.subarray(o, o + 8);
    const a = Math.PI - d.f[o + 2] + (r() - 0.5) * 0.34;
    const x = W - d.f[o];
    put(x, d.f[o + 1], a, d.f[o + 3] * (0.9 + 0.5 * r()), d.f[o + 4] * 1.12, d.f[o + 5], d.f[o + 6], d.f[o + 7], cols, 0.9);
    if (i % every === 0 && m + 1 < n && d.f[o + 7] < 3.5) {
      // 在前后几百针里找个同色的，牵一根过去；找不到就打个结
      let best = -1;
      for (let t = 0; t < 14; t++) {
        const j = Math.min(d.n - 1, i + 1 + Math.floor(r() * 900));
        const [dx, dy] = [d.f[j * 8] - d.f[o], d.f[j * 8 + 1] - d.f[o + 1]];
        const e = Math.hypot(dx, dy);
        if (e > far * 0.25 && e < far && Math.abs(d.c[j * 8] - cols[0]) + Math.abs(d.c[j * 8 + 1] - cols[1]) + Math.abs(d.c[j * 8 + 2] - cols[2]) < 60) best = j;
      }
      if (best >= 0) {
        const [dx, dy] = [d.f[best * 8] - d.f[o], d.f[best * 8 + 1] - d.f[o + 1]];
        put(x - dx / 2, d.f[o + 1] + dy / 2, Math.atan2(dy, -dx), Math.hypot(dx, dy) / 2, sw * 0.95, d.f[o + 5], r(), 2, cols, 1.02);
      }
      put(x, d.f[o + 1], a + 0.9, sw * 1.3, sw * 1.9, d.f[o + 5], r(), 2, cols, 0.86);
    }
  }
  return { f: f.slice(0, m * 8), c: c.slice(0, m * 8), n: m };
}

/** 后台线程：每张画一个，排好的针留在里面，换个地方起针只要重排先后。开不了线程时在主线程里照样做完 */
const codimgNeedle = () => {
  let held; // 主线程里做的时候，排好的针放这儿
  const main = (m, box) => {
    if (m.px) {
      const S = (box.S = codimgStitch(m));
      S.back = m.back;
      // 线头露在右下角：离那儿最近的一针
      let top = -1e9;
      for (let i = 0; i < S.n; i++) {
        const [x, y] = [S.geo[i * 4], S.geo[i * 4 + 1]];
        const v = Math.min(x / S.w, 0.95) + Math.min(y / S.h, 0.94) - Math.abs(x / S.w - y / S.h) * 0.2;
        if (v > top) (top = v), (S.tail = [x, y]);
      }
      const o = codimgOrder(S, m.from || [S.w * 0.2, S.h * 0.8], S.tail);
      return { ...o, line: S.line, w: S.w, h: S.h, sw: S.sw / S.K, mean: S.mean, focus: S.focus.map((v) => v / S.K), sure: S.sure, eyes: S.eyes.map((e) => e.map((v) => Math.round(v / S.K))), tail: S.tail.map((v) => v / S.K) };
    }
    return codimgOrder(box.S, m.from.map((v) => v * box.S.K), box.S.tail); // prettier-ignore
  };
  const fns = [codimgBlur, codimgHalf, codimgEdges, codimgSlant, codimgSpread, codimgEyes, codimgStitch, codimgFine, codimgRoute, codimgRank, codimgOrder, codimgReverse];
  let w = null;
  let no = 0;
  const wait = new Map();
  const here = (m) => new Promise((ok) => setTimeout(() => ok(main(m, (held ||= {})))));
  let first; // 线程半路坏了，要从头在主线程里补做
  const fall = () => {
    w = null;
    for (const [m, ok, bad] of wait.values()) (async () => (m.px || held ? null : await here(first), here(m)))().then(ok, bad);
    wait.clear();
  };
  try {
    const src = fns.map(String).join('\n') + `;const main=${main},box={};onmessage=(e)=>{try{const r=main(e.data,box);postMessage({no:e.data.no,r},[r.f.buffer,r.c.buffer,r.undo.buffer,...(r.back?[r.back.f.buffer,r.back.c.buffer]:[])])}catch(x){postMessage({no:e.data.no,x:x.stack||String(x)})}}`;
    w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    w.onmessage = ({ data }) => {
      const j = wait.get(data.no);
      if (!j) return;
      wait.delete(data.no);
      data.x ? j[2](new Error(data.x)) : j[1](data.r);
    };
    w.onerror = fall;
  } catch {
    w = null;
  }
  const run = (m) => {
    if (m.px) first = m;
    if (!w) return here(m);
    return new Promise((ok, bad) => {
      m.no = ++no;
      wait.set(m.no, [m, ok, bad]);
      w.postMessage(m);
    });
  };
  return { sew: run, from: (x, y) => run({ from: [x, y] }), close: () => w?.terminate() };
};
