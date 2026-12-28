// 从一张 logo 图里认出形状：像只有一种颜色的油墨那样印它。封面上的 logo 是镂空的窗、鼓起来的浮雕，只用得上形状。
// 最外头一圈是实的，被它整个包着的别的颜色是镂空，镂空里再包着的又是实的：圆底白字的图标还是那个图标，不会只剩一个圆
const APART = 60; // 颜色差多少（0 到 510）才算两种颜色
const STEP = 24; // 挨着的两个像素差多少算一道边。渐变是一点点变的，不会断开
/** rgba 是画好的 logo，open 是不是透明底 → { w, h, path 轮廓, part 占原图几成, rough 有几成是细碎的，照片才多 } */
export function silhouette({ rgba, w, h, open }) {
  const n = w * h;
  // 颜色乘上不透明的程度：透明的地方也算一种颜色
  const c = new Uint8Array(n * 4);
  for (let i = 0; i < n * 4; i += 4) {
    const a = open ? rgba[i + 3] : 255;
    for (let k = 0; k < 3; k++) c[i + k] = (rgba[i + k] * a) / 255;
    c[i + 3] = a;
  }
  const off = (i, j) => Math.hypot(c[i * 4] - c[j * 4], c[i * 4 + 1] - c[j * 4 + 1], c[i * 4 + 2] - c[j * 4 + 2], c[i * 4 + 3] - c[j * 4 + 3]);
  const next = (i, fn) => {
    const x = i % w;
    if (x) fn(i - 1);
    if (x < w - 1) fn(i + 1);
    if (i >= w) fn(i - w);
    if (i < n - w) fn(i + w);
  };

  /* 分块：颜色连着的是一块。边上那一两个像素是两边混出来的，先空着，再从两边长进去；太小的碎块也并给旁边 */
  const edge = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if ((i + 1) % w && off(i, i + 1) > STEP) edge[i] = edge[i + 1] = 1;
    if (i < n - w && off(i, i + w) > STEP) edge[i] = edge[i + w] = 1;
  }
  const own = new Int32Array(n).fill(-1);
  const line = new Int32Array(n); // 排队等着看的像素
  const mean = [];
  for (let s = 0; s < n; s++) {
    if (edge[s] || own[s] !== -1) continue;
    const id = mean.length;
    const sum = [0, 0, 0, 0];
    let end = 0;
    own[(line[end++] = s)] = id;
    for (let at = 0; at < end; at++) {
      for (let k = 0; k < 4; k++) sum[k] += c[line[at] * 4 + k];
      next(line[at], (j) => !edge[j] && own[j] === -1 && ((own[j] = id), (line[end++] = j)));
    }
    if (end < n * 2e-4) for (let at = 0; at < end; at++) own[line[at]] = -2;
    else mean.push(sum.map((v) => v / end));
  }
  let end = 0;
  for (let i = 0; i < n; i++) if (own[i] >= 0) line[end++] = i;
  const rough = 1 - end / n;
  for (let at = 0; at < end; at++) next(line[at], (j) => own[j] < 0 && ((own[j] = own[line[at]]), (line[end++] = j)));

  /* 哪块挨着哪块，挨着多长。颜色差不多的算同一块 */
  const same = mean.map((_, i) => i);
  const root = (i) => (same[i] === i ? i : (same[i] = root(same[i])));
  const gap = (a, b) => Math.hypot(...mean[a].map((v, k) => v - mean[b][k]));
  const pairs = (fn) => {
    for (let i = 0; i < n; i++) {
      if ((i + 1) % w && own[i] !== own[i + 1]) fn(own[i], own[i + 1]);
      if (i < n - w && own[i] !== own[i + w]) fn(own[i], own[i + w]);
    }
  };
  pairs((a, b) => gap(a, b) < APART && (same[root(a)] = root(b)));
  const touch = mean.map(() => new Map());
  const meet = (a, b) => touch[a].set(b, (touch[a].get(b) || 0) + 1);
  pairs((a, b) => root(a) !== root(b) && (meet(root(a), root(b)), meet(root(b), root(a))));
  const rim = new Map(); // 挨着图片四边多长
  for (let i = 0; i < n; i += i >= w && i < n - w && i % w === 0 ? w - 1 : 1) if (own[i] >= 0) rim.set(root(own[i]), (rim.get(root(own[i])) || 0) + 1);

  /* 第几层：外头是 0。有一段明显露在外头的是 1，别的比包着它的那块多一层 */
  const all = [...new Set(mean.map((_, i) => root(i)))];
  const corner = [0, w - 1, n - w, n - 1].map((i) => mean[own[i]] || [0, 0, 0, 0]).sort((a, b) => a[1] - b[1])[1]; // 四个角里挑中间的，一个角碰着图案也不怕
  const level = new Map(all.filter((i) => (open ? mean[i][3] < 128 : rim.has(i) && Math.hypot(...mean[i].map((v, k) => v - corner[k])) < APART)).map((i) => [i, 0]));
  const long = (i, when) => [...touch[i]].reduce((s, [j, v]) => s + (when(j) ? v : 0), 0);
  for (const i of all) if (!level.has(i) && long(i, (j) => level.get(j) === 0) + (rim.get(i) || 0) > 0.15 * (long(i, () => true) + (rim.get(i) || 0))) level.set(i, 1);
  for (let more = true; more; ) {
    const found = all.filter((i) => !level.has(i) && long(i, (j) => level.has(j))).map((i) => [i, level.get([...touch[i]].filter(([j]) => level.has(j)).sort((a, b) => b[1] - a[1])[0][0]) + 1]);
    for (const [i, v] of found) level.set(i, v);
    more = found.length > 0;
  }

  const ink = new Uint8Array(n);
  let part = 0;
  for (let i = 0; i < n; i++) if (own[i] >= 0 && level.get(root(own[i])) % 2) (ink[i] = 1), part++;
  return { ...outline(ink, c, w, h), part: part / n, rough };
}

const FINE = 0.4; // 省掉一个点，轮廓最多偏这么多像素
const SHARP = 0.4; // 拐多急（弧度）算尖角
/** ink 只有 0 和 1，c 是原来的颜色 → { w, h, path }：1 的轮廓，一圈实一圈空（evenodd），四周裁到贴边：logo 多大是按它自己算的 */
function outline(ink, c, w, h) {
  /* 沿着交界一步一步走，1 总在右手边。go：从每个格点出发还有哪几条边没走，1 右 2 下 4 左 8 上 */
  const W = w + 1;
  const go = new Uint8Array(W * (h + 1));
  for (let i = 0; i < w * h; i++) {
    if (!ink[i]) continue;
    const [x, y] = [i % w, (i / w) | 0];
    if (!y || !ink[i - w]) go[y * W + x] |= 1;
    if (x === w - 1 || !ink[i + 1]) go[y * W + x + 1] |= 2;
    if (y === h - 1 || !ink[i + w]) go[(y + 1) * W + x + 1] |= 4;
    if (!x || !ink[i - 1]) go[(y + 1) * W + x] |= 8;
  }
  const step = [1, W, -1, -W];
  const rings = [];
  for (let s = 0; s < go.length; s++)
    while (go[s]) {
      const ring = [];
      let [at, d] = [s, Math.log2(go[s] & -go[s])];
      do {
        if (at !== s) d = [1, 0, 3].map((k) => (d + k) & 3).find((k) => (go[at] >> k) & 1);
        go[at] &= ~(1 << d);
        ring.push([(at % W) + [0.5, 0, -0.5, 0][d], ((at / W) | 0) + [0, 0.5, 0, -0.5][d]]);
        at += step[d];
      } while (at !== s);
      if (ring.length > 24) rings.push(slim(settle(even(ring), c, w, h)));
    }
  const all = rings.flat();
  const [x0, y0, x1, y1] = [0, 1].map((k) => all.reduce((m, p) => Math.min(m, p[k]), 1e9)).concat([0, 1].map((k) => all.reduce((m, p) => Math.max(m, p[k]), 0)));
  const say = (...ps) => ps.map((p) => `${+(p[0] - x0).toFixed(1)} ${+(p[1] - y0).toFixed(1)}`).join(' ');
  let path = '';
  for (const ring of rings) {
    const half = (i) => around(ring, i).map((v, k) => (v + around(ring, i + 1)[k]) / 2);
    path += 'M' + say(half(-1));
    ring.forEach((p, i) => {
      const [a, b] = [around(ring, i - 1), around(ring, i + 1)];
      const turn = Math.atan2(b[1] - p[1], b[0] - p[0]) - Math.atan2(p[1] - a[1], p[0] - a[0]);
      path += (Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) > SHARP ? 'L' : 'Q') + say(p, half(i));
    });
    path += 'Z';
  }
  return { w: +(x1 - x0).toFixed(1), h: +(y1 - y0).toFixed(1), path };
}
const around = (ring, i) => ring[(i + ring.length) % ring.length];
/** 抹平像素的台阶 */
const even = (ring) => ring.map((_, i) => [0, 1].map((k) => [-2, -1, 0, 1, 2].reduce((s, d) => s + around(ring, i + d)[k], 0) / 5));
/** 每一点挪到边真正在的地方：横着边取七个颜色，看它在哪儿从外头的颜色变成里头的，能准到十分之一个像素 */
function settle(ring, c, w, h) {
  const pick = (x, y) => {
    const [a, b] = [Math.min(w - 1.001, Math.max(0, x - 0.5)), Math.min(h - 1.001, Math.max(0, y - 0.5))];
    const [i, u, v] = [((b | 0) * w + (a | 0)) * 4, a % 1, b % 1];
    return [0, 1, 2, 3].map((k) => (c[i + k] * (1 - u) + c[i + 4 + k] * u) * (1 - v) + (c[i + w * 4 + k] * (1 - u) + c[i + w * 4 + 4 + k] * u) * v);
  };
  return even(
    ring.map(([x, y], i) => {
      const [a, b] = [around(ring, i - 3), around(ring, i + 3)];
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const [nx, ny] = [(a[1] - b[1]) / long, (b[0] - a[0]) / long]; // 往里的方向
      const row = [-3, -2, -1, 0, 1, 2, 3].map((s) => pick(x + nx * s, y + ny * s));
      const span = row[6].map((v, k) => v - row[0][k]);
      const all = span.reduce((s, v) => s + v * v, 0);
      if (all < (APART * APART) / 4) return [x, y];
      const off = row.reduce((s, q) => s + 1 - Math.min(1, Math.max(0, q.reduce((t, v, k) => t + (v - row[0][k]) * span[k], 0) / all)), -3.5);
      return [x + nx * off, y + ny * off];
    }),
  );
}
/** 去掉用不着的点 */
function slim(ring) {
  const n = ring.length;
  const p = [...ring, ring[0]];
  let far = 0;
  for (let i = 0; i < n; i++) if (Math.hypot(p[i][0] - p[0][0], p[i][1] - p[0][1]) > Math.hypot(p[far][0] - p[0][0], p[far][1] - p[0][1])) far = i;
  const keep = new Set([0, far]);
  const todo = [[0, far], [far, n]]; // prettier-ignore
  while (todo.length) {
    const [a, b] = todo.pop();
    const [dx, dy] = [p[b][0] - p[a][0], p[b][1] - p[a][1]];
    const long = Math.hypot(dx, dy) || 1e-6;
    let [most, at] = [FINE, 0];
    for (let i = a + 1; i < b; i++) {
      const off = Math.abs((p[i][0] - p[a][0]) * dy - (p[i][1] - p[a][1]) * dx) / long;
      if (off > most) [most, at] = [off, i];
    }
    if (at) keep.add(at), todo.push([a, at], [at, b]);
  }
  return [...keep].sort((a, b) => a - b).map((i) => p[i]);
}
