/* 看懂一张画，给刻纹和反光用：处处的走向（plays/flow.mjs）、哪里有丝哪里光滑、光从哪跑到哪、明暗和坡度、卡背什么颜色。
   不碰页面，在后台线程里跑（packThink），算好的直接就是贴图要的数 */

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
  // 往四周看两格。这一段跑上百万遍，所以写得直白，不拆数组
  const step = [];
  for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) if (Math.abs(x) + Math.abs(y) && !(x % 2 === 0 && y % 2 === 0)) step.push(x, y, Math.hypot(x, y), Math.cos(2 * Math.atan2(y, x)), Math.sin(2 * Math.atan2(y, x)));
  for (let k = 0; k < buckets.length; k++) {
    const b = buckets[k];
    if (!b) continue;
    for (let n = 0; n < b.length; n++) {
      const i = b[n];
      if (((far[i] * 4) | 0) !== k) continue;
      const x = i % w;
      const y = (i / w) | 0;
      for (let j = 0; j < step.length; j += 5) {
        const X = x + step[j];
        const Y = y + step[j + 1];
        if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
        const along = 0.5 + 0.5 * (step[j + 3] * ux[i] + step[j + 4] * uy[i]); // 1 顺着，0 横着
        push(Y * w + X, far[i] + step[j + 2] * (1 + 3.5 * (1 - along)));
      }
    }
    buckets[k] = null;
  }
  // 按先后排队，一样的照原来的次序：正的小数，二进制本身就是按大小排的，和第几格拼成一个数，用自带的排法一下就好
  const order = new Uint32Array(far.buffer);
  const keys = Float64Array.from(order, (bits, i) => bits * 2 ** 20 + i).sort();
  const rank = new Float32Array(N);
  for (let k = 0; k < N; k++) rank[keys[k] % 2 ** 20] = k / N;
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

/** 印在卡上的明暗（透明的地方是黑的）：span 最暗、最亮到哪（各去掉 4%）、四边是不是一圈白（logo、线稿这种，黑金要反过来刻），lum 平均多亮；
    bump 浮雕用的坡度：高度就是明暗，大形、细节各一份，一级级缩好；punch 见下。px 里透明的地方顺手垫上底色 bg */
function packTones({ px, w, h, bg }) {
  const tones = new Uint32Array(256);
  const [bw, bh] = [Math.ceil(w / 2), Math.ceil(h / 2)];
  const high = new Float32Array(bw * bh);
  let [pale, ring] = [0, 0];
  for (let y = 0, n = 0; y < h; y++)
    for (let x = 0; x < w; x++, n += 4) {
      const v = ((px[n] * 77 + px[n + 1] * 153 + px[n + 2] * 26) * px[n + 3]) / 65280;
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
  const lum = tones.reduce((sum, n, v) => sum + n * v, 0) / (w * h * 255);
  const hills = [codimgBlur(high, bw, bh, Math.max(2, Math.round(Math.max(bw, bh) / 48)), 3), codimgBlur(high, bw, bh, 1, 1)];
  // 认不认得出画的是什么，靠的是一块块的明暗（碎花纹、整体的深浅不算）。灰蒙蒙的画这一层很浅，彩光一上就盖住了：
  // 印到箔上时把明暗撑开，撑到平常的画那么多；撑到头还不够的，光收着点。punch：[绕着哪个深浅撑, 撑几倍, 光留几成]
  const broad = codimgBlur(high, bw, bh, Math.max(2, Math.round(Math.min(bw, bh) / 14)), 2);
  const form = Math.sqrt(broad.reduce((sum, v, n) => sum + (hills[1][n] - v) ** 2, 0) / broad.length);
  const gain = Math.max(1, Math.min(0.1 / Math.max(form, 1e-3), 1.8, 0.95 / Math.max(span[1] - span[0], 0.05)));
  const punch = [lum, gain, Math.max(0.6, Math.min(1, (form * gain) / 0.1))];
  let a = new Float32Array(bw * bh * 4);
  for (let y = 0, n = 0; y < bh; y++)
    for (let x = 0; x < bw; x++, n++) {
      const l = y * bw + Math.max(0, x - 1);
      const r = y * bw + Math.min(bw - 1, x + 1);
      const u = Math.max(0, y - 1) * bw + x;
      const d = Math.min(bh - 1, y + 1) * bw + x;
      for (let k = 0; k < 2; k++) {
        a[n * 4 + k * 2] = hills[k][r] - hills[k][l];
        a[n * 4 + k * 2 + 1] = hills[k][d] - hills[k][u];
      }
    }
  // 缩小了看要的是抹平了的坡度：自己一级级缩好（小数贴图不一定能让显卡代劳）
  const bump = [{ w: bw, h: bh, a }];
  for (let mw = bw, mh = bh; mw > 1 || mh > 1; ) {
    const nw = Math.max(1, mw >> 1);
    const nh = Math.max(1, mh >> 1);
    const b = new Float32Array(nw * nh * 4);
    for (let y = 0; y < nh; y++)
      for (let x = 0; x < nw; x++) {
        const x1 = Math.min(mw - 1, x * 2 + 1);
        const y1 = Math.min(mh - 1, y * 2 + 1);
        for (let c = 0; c < 4; c++) b[(y * nw + x) * 4 + c] = (a[(y * 2 * mw + x * 2) * 4 + c] + a[(y * 2 * mw + x1) * 4 + c] + a[(y1 * mw + x * 2) * 4 + c] + a[(y1 * mw + x1) * 4 + c]) / 4;
      }
    [a, mw, mh] = [b, nw, nh];
    bump.push({ w: mw, h: mh, a });
  }
  for (let n = 0; n < px.length; n += 4) if (px[n + 3] < 255) for (let k = px[n + 3] / 255, c = 0; c < 3; c++) px[n + c] = px[n + c] * k + bg[c] * (1 - k);
  return { span, lum, punch, bump };
}

/** 衬底和背面用的：整张画柔化成一小张 */
function packSoft({ px, w, h }) {
  const [sw, sh] = [Math.ceil(w / 4), Math.ceil(h / 4)];
  const sum = new Float32Array(sw * sh * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0, n = y * w * 4; x < w; x++, n += 4) {
      const o = ((y >> 2) * sw + (x >> 2)) * 4;
      sum[o] += px[n];
      sum[o + 1] += px[n + 1];
      sum[o + 2] += px[n + 2];
      sum[o + 3]++;
    }
  const a = new Uint8Array(sw * sh * 4).fill(255);
  for (let c = 0; c < 3; c++) {
    const b = codimgBlur(Float32Array.from({ length: sw * sh }, (_, n) => sum[n * 4 + c] / sum[n * 4 + 3]), sw, sh, 2, 2);
    for (let n = 0; n < sw * sh; n++) a[n * 4 + c] = b[n];
  }
  return { w: sw, h: sh, a };
}

/** 看懂一张画。px 是 w×h 的 RGBA，bg 是页面底色 [r, g, b]，focus 是用户指定的焦点。
    返回 { focus, silk 有多少丝, deep 卡背底色, span lum punch bump（见 packTones）, soft, flow 和 wide（w×h 的走向，细的刻纹用，大的反光用，z 是有没有丝，w 是光跑到的先后）}。
    开得了线程就在线程里做，一张画一张画排着队，共用一个线程 */
const packThink = (() => {
  const all = (m) => {
    const tones = packTones(m);
    const soft = packSoft(m);
    const eyes = m.focus ? { at: [m.focus], p: 9 } : codimgEyes(m);
    // 没找到像样的圆东西，就往画中间靠：光别从边角上冒出来
    const k = 0.35 + 0.65 * Math.min(1, Math.max(0, (eyes.p - 0.35) / 0.4));
    const at = eyes.at.map(([x, y]) => [0.5 + (x - 0.5) * k, 0.42 + (y - 0.42) * k]);
    const f = packFlow(m);
    const reach = packReach(f, at);
    const pack = ([x, y], z) => {
      const d = new Float32Array(f.w * f.h * 4);
      for (let n = 0; n < f.w * f.h; n++) {
        d[n * 4] = x[n];
        d[n * 4 + 1] = y[n];
        d[n * 4 + 2] = z[n];
        d[n * 4 + 3] = reach[n];
      }
      return d;
    };
    return { ...tones, soft, w: f.w, h: f.h, flow: pack(f.fine, f.grain), wide: pack(f.wide, f.sure), silk: f.silk, focus: at[0], deep: packTone(m) };
  };
  const fns = [codimgBlur, codimgHalf, codimgEdges, codimgSlant, codimgSpread, codimgEyes, packEven, packClose, packFlow, packReach, packTone, packTones, packSoft];
  const asked = new Map(); // 还没答的：第几问 → { m, ok }
  let [worker, id] = [null, 0];
  /** 线程开不了，剩下的都在这儿做 */
  const here = () => {
    worker = false;
    for (const [n, { m, ok }] of asked) asked.delete(n), setTimeout(() => ok(all(m)));
  };
  return (m) =>
    new Promise((ok) => {
      asked.set(++id, { m, ok });
      if (worker === false) return here();
      try {
        if (!worker) {
          const src = fns.map(String).join('\n') + `;const all=${all};onmessage=({data:[id,m]})=>{const r=all(m);postMessage([id,r],[r.flow,r.wide,r.soft.a,...r.bump.map((b)=>b.a)].map((a)=>a.buffer))}`;
          worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
          worker.onmessage = ({ data: [n, r] }) => (asked.get(n)?.ok(r), asked.delete(n));
          worker.onerror = here;
        }
        worker.postMessage([id, m]);
      } catch {
        here();
      }
    });
})();
