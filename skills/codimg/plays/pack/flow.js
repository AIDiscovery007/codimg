/* 看懂一张画，给刻纹和反光用：处处的走向（plays/flow.js）、哪里有丝哪里光滑、光从哪跑到哪、卡背什么颜色。
   不碰页面，在后台线程里跑（packThink） */

/** 只和颜色相近的邻居平均。tint 是每格的颜色（三个数一格），r 是往四周看多远 */
function packEven(a, tint, w, h, r) {
  const out = new Float32Array(w * h);
  const near = Float32Array.from({ length: 256 }, (_, i) => Math.exp(-i / 20));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const cr = tint[i * 3];
      const cg = tint[i * 3 + 1];
      const cb = tint[i * 3 + 2];
      let s = 0;
      let n = 0;
      for (let v = Math.max(0, y - r); v <= Math.min(h - 1, y + r); v++)
        for (let j = v * w + Math.max(0, x - r), end = v * w + Math.min(w - 1, x + r); j <= end; j++) {
          const dr = tint[j * 3] - cr;
          const dg = tint[j * 3 + 1] - cg;
          const db = tint[j * 3 + 2] - cb;
          const k = near[Math.min(255, (dr * dr + dg * dg + db * db) >> 4)];
          s += a[j] * k;
          n += k;
        }
      out[i] = s / n;
    }
  return out;
}

/** 先撑大 r 格再收回 back 格：丝和丝之间的空当填平，外沿不往外漏 */
function packClose(a, w, h, r, back) {
  // 每格取横着 n 格以内最大的（sign 是 -1 就取最小的），顺手转置：做两遍，横竖就都取过了
  const sweep = (a, w, h, n, sign) => {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let v = -Infinity;
        for (let k = Math.max(0, x - n), end = Math.min(w - 1, x + n); k <= end; k++) v = Math.max(v, a[y * w + k] * sign);
        out[x * h + y] = v * sign;
      }
    return out;
  };
  const big = sweep(sweep(a, w, h, r, 1), h, w, r, 1);
  return sweep(sweep(big, w, h, back, -1), h, w, back, -1);
}

/** px 是 w×h 的 RGBA（不透明）。返回一半大小的两张场：
    fine 刻纹用，贴着细处；wide 大片反光用，更顺；sure 是这里的丝有多清楚（0..1），grain 是这里是不是光滑的（0 光滑）；silk 是整张画有多少丝（0..1） */
function packFlow({ px, w, h }) {
  const N = w * h;
  const layer = (c) => codimgBlur(Float32Array.from({ length: N }, (_, i) => px[i * 4 + c]), w, h, 1, 1);
  const [xx, yy, xy] = codimgEdges([0, 1, 2].map(layer), w, h);
  // 先把局部反差拉平：强边旁边的细纹也算数，不然一缕缕头发会被轮廓压没
  const e = new Float32Array(N);
  for (let i = 0; i < N; i++) e[i] = Math.sqrt(xx[i] + yy[i]);
  const around = codimgBlur(e, w, h, Math.max(2, Math.round(Math.max(w, h) / 90)), 2);
  for (let i = 0; i < N; i++) {
    const g = 1 / (e[i] + 1.5 * around[i] + 1);
    const q = g * g * (1 - Math.exp(-e[i] / 1.2));
    xx[i] *= q;
    yy[i] *= q;
    xy[i] *= q;
  }
  const r = Math.max(2, Math.round(Math.max(w, h) / 380));
  const [Pxx, Pyy, Pxy, Pe] = [xx, yy, xy, e].map((a) => codimgHalf(codimgBlur(a, w, h, r, 2), w, h));
  const [W, H] = [(w + 1) >> 1, (h + 1) >> 1];
  const M = W * H;
  const data = codimgSlant([Pxx, Pyy, Pxy], (m, sum, i) => {
    const c = m / (sum + 1e-4); // 方向有多一致
    return c * c * (Pe[i] / (Pe[i] + 1.5));
  });
  const fine = codimgSpread(data, W, H, 5, true);
  const wide = codimgSpread(data, W, H, 160);
  // 哪里有丝感：和这张画自己最明显的地方比，淡的画、浓的画都分得出主次
  const pick = (a) => Float32Array.from({ length: 2000 }, (_, i) => a[Math.floor(((i + 0.5) / 2000) * M)]).sort();
  let sure = new Float32Array(M);
  for (let i = 0; i < M; i++) sure[i] = Pe[i] * Math.min(1, data[2][i] * 1.6);
  sure = codimgBlur(sure, W, H, Math.max(2, Math.round(Math.max(W, H) / 45)), 2);
  const top = Math.max(pick(sure)[1700], 2);
  // 抹开以后轮廓外面的平涂底、脸颊这些光滑处也沾上了。问问颜色相近的近邻：它们都没有纹理，这里就不算
  const tint = new Float32Array(M * 3);
  for (let c = 0; c < 3; c++) {
    let C = new Float32Array(N);
    for (let i = 0; i < N; i++) C[i] = px[i * 4 + c];
    C = codimgBlur(codimgHalf(C, w, h), W, H, 1, 1);
    for (let i = 0; i < M; i++) tint[i * 3 + c] = C[i];
  }
  // 「纹理」只算细的：减掉柔化后的自己，脸上缓缓的明暗就不算了，一根根的发丝才算
  let light = new Float32Array(N);
  for (let i = 0; i < N; i++) light[i] = 0.3 * px[i * 4] + 0.6 * px[i * 4 + 1] + 0.1 * px[i * 4 + 2];
  const dull = codimgBlur(light, w, h, Math.max(2, Math.round(Math.max(w, h) / 250)), 2);
  for (let i = 0; i < N; i++) light[i] = Math.abs(light[i] - dull[i]);
  const rough = codimgHalf(codimgBlur(light, w, h, r, 2), w, h);
  const most = Math.max(pick(rough)[1700], 1.5);
  const busy = codimgBlur(packEven(rough, tint, W, H, Math.max(2, Math.round(Math.max(W, H) / 110))), W, H, 2, 2);
  // 主角和底子颜色一样时（白马在白纸上），问近邻也分不开，轮廓外面会有一圈灰边：收紧到轮廓以内
  const gap = Math.max(2, Math.round(Math.max(W, H) / 95));
  const tight = codimgBlur(packClose(rough, W, H, gap, gap + 2), W, H, 1, 1);
  for (let i = 0; i < M; i++) busy[i] = Math.min(busy[i], tight[i]);
  const grain = new Float32Array(M); // 更严的一份给刻纹用：脸颊上一根线都不刻
  for (let i = 0; i < M; i++) {
    const g = Math.max(0, Math.min(1, (busy[i] / most - 0.05) / 0.2));
    sure[i] = Math.sqrt(Math.max(0, Math.min(1, sure[i] / top))) * g * g * (3 - 2 * g);
    grain[i] = Math.max(0, Math.min(1, (busy[i] / most - 0.2) / 0.35));
  }
  // 整张画有多少丝：平涂的 logo、线稿一大半地方什么都没有，是 0；一头长发、一身皮毛是 1
  const silk = Math.max(0, Math.min(1, pick(Pe)[1000] / 1.5));
  return { w: W, h: H, fine, wide, sure, grain, silk };
}

/** 光从焦点出发，顺着丝跑到每一格要多久：顺着走快，横着穿慢。返回 0..1 的先后，各段时间点亮的面积一样多 */
function packReach({ fine: [ux, uy], w, h }, at) {
  const N = w * h;
  const far = new Float32Array(N).fill(1e9);
  // 桶排的最短路：一格的路程是小数，按 1/4 格一桶够准了
  const buckets = [];
  const push = (i, d) => {
    if (d >= far[i]) return;
    far[i] = d;
    (buckets[(d * 4) | 0] ||= []).push(i);
  };
  for (const [x, y] of at) push(Math.min(h - 1, (y * h) | 0) * w + Math.min(w - 1, (x * w) | 0), 0);
  const step = [];
  for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) if (Math.abs(x) + Math.abs(y) && !(x % 2 === 0 && y % 2 === 0)) step.push([x, y, Math.hypot(x, y), Math.cos(2 * Math.atan2(y, x)), Math.sin(2 * Math.atan2(y, x))]);
  for (let k = 0; k < buckets.length; k++) {
    const b = buckets[k];
    if (!b) continue;
    for (let n = 0; n < b.length; n++) {
      const i = b[n];
      if (((far[i] * 4) | 0) !== k) continue;
      const [x, y] = [i % w, (i / w) | 0];
      for (const [dx, dy, len, c, s] of step) {
        const [X, Y] = [x + dx, y + dy];
        if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
        const along = 0.5 + 0.5 * (c * ux[i] + s * uy[i]); // 1 顺着，0 横着
        push(Y * w + X, far[i] + len * (1 + 3.5 * (1 - along)));
      }
    }
    buckets[k] = null;
  }
  const order = Uint32Array.from(far.keys()).sort((a, b) => far[a] - far[b]);
  const rank = new Float32Array(N);
  order.forEach((i, k) => (rank[i] = k / N));
  return rank;
}

/** 卡背的底色：暗、沉，色调取画里最多的那种鲜艳颜色；没什么颜色的画（白底 logo、线稿）是偏冷的石墨色 */
function packTone({ px, w, h }) {
  const bins = Array.from({ length: 12 }, () => [0, 0, 0, 0]);
  let n = 0;
  for (let i = 0; i < w * h * 4; i += 12, n++) {
    const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
    const [low, top] = [Math.min(r, g, b), Math.max(r, g, b)];
    const c = top - low; // 越鲜艳越算数，只取它的颜色，不要里面的白
    if (!c) continue;
    const hue = top === r ? ((g - b) / c + 6) % 6 : top === g ? (b - r) / c + 2 : (r - g) / c + 4;
    const bin = bins[Math.floor(hue * 2) % 12];
    bin[0] += (r - low) * c;
    bin[1] += (g - low) * c;
    bin[2] += (b - low) * c;
    bin[3] += c;
  }
  const most = bins.reduce((a, b, k) => (b[3] > bins[a][3] ? k : a), 0);
  const sum = [0, 1, 2, 3].map((c) => bins[(most + 11) % 12][c] + bins[most][c] + bins[(most + 1) % 12][c]);
  const top = Math.max(sum[0], sum[1], sum[2], 1);
  const hue = [sum[0] / top, sum[1] / top, sum[2] / top];
  const lum = 0.3 * hue[0] + 0.6 * hue[1] + 0.1 * hue[2];
  const vivid = 0.25 + 0.75 * Math.min(1, sum[3] / n / 25);
  return hue.map((v, c) => [0.05, 0.055, 0.07][c] * (1 - vivid) + ((v * 0.075) / (lum + 0.3) + 0.02) * vivid);
}

/** 看懂一张画：走向、焦点、光怎么跑。开得了线程就在线程里做 */
const packThink = (() => {
  const all = (m) => {
    const eyes = m.focus ? { at: [m.focus], p: 9 } : codimgEyes(m);
    // 没找到像样的圆东西，就往画中间靠：光别从边角上冒出来
    const k = 0.35 + 0.65 * Math.min(1, Math.max(0, (eyes.p - 0.35) / 0.4));
    const at = eyes.at.map(([x, y]) => [0.5 + (x - 0.5) * k, 0.42 + (y - 0.42) * k]);
    const f = packFlow(m);
    return { ...f, focus: at[0], reach: packReach(f, at), tone: packTone(m) };
  };
  const fns = [codimgBlur, codimgHalf, codimgEdges, codimgSlant, codimgSpread, codimgEyes, packEven, packClose, packFlow, packReach, packTone];
  return (m) =>
    new Promise((ok) => {
      const here = () => setTimeout(() => ok(all(m)));
      try {
        const src = fns.map(String).join('\n') + `;const all=${all};onmessage=(e)=>postMessage(all(e.data))`;
        const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
        const w = new Worker(url);
        w.onmessage = ({ data }) => (ok(data), w.terminate(), URL.revokeObjectURL(url));
        w.onerror = here;
        w.postMessage(m);
      } catch {
        here();
      }
    });
})();
