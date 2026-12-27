// 校准：手写（或自动起草）的 SVG 只要大致画对，这里把里面的坐标、半径、线宽、颜色自动调到和原图最贴。
// 做法是高斯-牛顿法：每个数字各往两边动一点，几百个变体拼成一张大图一次画完，得到「动这个数，画面怎么变」，再一起解出该动多少。
// 画由浏览器完成，所以 SVG 里能画出来的都能校。
const SHAPES = {
  circle: ['cx', 'cy', 'r'],
  ellipse: ['cx', 'cy', 'rx', 'ry'],
  rect: ['x', 'y', 'width', 'height', 'rx', 'ry'],
  line: ['x1', 'y1', 'x2', 'y2'],
  text: ['x', 'y', 'font-size'],
  use: ['x', 'y'],
  linearGradient: ['x1', 'y1', 'x2', 'y2'],
  radialGradient: ['cx', 'cy', 'r', 'fx', 'fy'],
};
const NUM = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/i;
const HEX = /^#(?:[0-9a-f]{6}|[0-9a-f]{3})$/i;

/** 路径里每个数字的位置和角色；圆弧的两个开关不算。写成一样的半径（rx=ry、几个一样的圆角）当成一个数，一起动 */
function pathNumbers(d) {
  const out = [];
  let i = 0;
  let cmd = '';
  let k = 0;
  const need = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
  while (i < d.length) {
    const c = d[i];
    if (/[a-z]/i.test(c) && c.toLowerCase() in need) {
      cmd = c.toLowerCase();
      k = 0;
      i++;
      continue;
    }
    if (/[\s,]/.test(c)) {
      i++;
      continue;
    }
    if (cmd === 'a' && (k % 7 === 3 || k % 7 === 4)) {
      k++;
      i++; // 开关只有一位，可能和后面的数字连着写
      continue;
    }
    const m = NUM.exec(d.slice(i));
    if (!m) throw new Error(`路径写错了：${d.slice(Math.max(0, i - 10), i + 10)}`);
    const turn = cmd === 'a' && k % 7 === 2;
    if (!turn) out.push({ at: i, len: m[0].length, v: +m[0], kind: 'px', tie: cmd === 'a' && k % 7 < 2 ? `r${m[0]}` : undefined, s: m[0] });
    k++;
    i += m[0].length;
  }
  // 收口回到起点的，终点和起点是同一个点
  const n = out.length;
  if (
    /z\s*$/i.test(d) &&
    /^\s*M/.test(d) &&
    !/[a-y]/.test(d) &&
    (d.match(/M/g) || []).length === 1 &&
    !/[HV][^A-Z]*Z\s*$/.test(d) &&
    n > 5 &&
    out[0].s === out[n - 2].s &&
    out[1].s === out[n - 1].s
  )
    [out[0].tie, out[1].tie, out[n - 2].tie, out[n - 1].tie] = ['x', 'y', 'x', 'y'];
  return out;
}

/**
 * 圆角折线的内部写法：<path data-poly="x y r x y r … z">，每个角一个位置一个圆角半径；画的时候展开成普通路径，
 * 所以圆弧和两边的直线永远是相切的，横平竖直的边只由一个数决定。
 */
function expand(text, d = 2) {
  const say = (v) => String(+v.toFixed(d)).replace(/^(-?)0\./, '$1.');
  return text.replace(/data-poly="([^"]*)"/g, (_, s) => {
    const closed = /z/.test(s);
    const v = s.replace('z', '').trim().split(/\s+/).map(Number);
    const P = [];
    for (let i = 0; i + 2 < v.length; i += 3) P.push({ x: v[i], y: v[i + 1], r: Math.max(0, v[i + 2]) });
    const n = P.length;
    const way = (a, b) => {
      const l = Math.hypot(b.x - a.x, b.y - a.y) || 1e-9;
      return { x: (b.x - a.x) / l, y: (b.y - a.y) / l, l };
    };
    P.forEach((p, i) => {
      p.cut = 0;
      if (!closed && (!i || i === n - 1)) return;
      p.u = way(P[(i + n - 1) % n], p);
      p.v = way(p, P[(i + 1) % n]);
      p.turn = Math.atan2(p.u.x * p.v.y - p.u.y * p.v.x, p.u.x * p.v.x + p.u.y * p.v.y);
      p.cut = p.r * Math.tan(Math.min(1.55, Math.abs(p.turn) / 2));
    });
    // 两个圆角挤不下时一起缩
    const k = P.map(() => 1);
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const q = (i + 1) % n;
      const sum = P[i].cut + P[q].cut;
      const l = way(P[i], P[q]).l;
      if (sum > l) ((k[i] = Math.min(k[i], l / sum)), (k[q] = Math.min(k[q], l / sum)));
    }
    P.forEach((p, i) => ((p.cut *= k[i]), (p.r *= k[i])));
    const go = (p, side) =>
      p.cut
        ? side < 0
          ? { x: p.x - p.u.x * p.cut, y: p.y - p.u.y * p.cut }
          : { x: p.x + p.v.x * p.cut, y: p.y + p.v.y * p.cut }
        : { x: p.x, y: p.y };
    const out = [];
    let at = go(P[0], 1);
    let arc = null; // 上一段弧：紧接着的同向同半径的弧并成一段
    const start = at;
    out.push(`M${say(at.x)} ${say(at.y)}`);
    for (let i = 1; i < n + (closed ? 1 : 0); i++) {
      const p = P[i % n];
      const a = go(p, -1);
      const [dx, dy] = [Math.abs(a.x - at.x), Math.abs(a.y - at.y)];
      if (Math.hypot(dx, dy) > 0.02) {
        const last = closed && i === n && !p.cut;
        if (!last) out.push(dy < 0.004 ? `H${say(a.x)}` : dx < 0.004 ? `V${say(a.y)}` : `L${say(a.x)} ${say(a.y)}`);
        arc = null;
      }
      at = a;
      if (p.cut) {
        const b = go(p, 1);
        const sweep = p.turn > 0 ? 1 : 0;
        const sum = Math.abs(p.turn) + (arc && arc.sweep === sweep && Math.abs(arc.r - p.r) < 0.02 ? arc.sum : 9);
        if (sum < Math.PI + 0.02) out.pop();
        arc = { r: p.r, sweep, sum: sum < Math.PI + 0.02 ? sum : Math.abs(p.turn) };
        out.push(`A${say(p.r)} ${say(p.r)} 0 0 ${sweep} ${say(b.x)} ${say(b.y)}`);
        at = b;
      }
    }
    if (closed) out.push('Z');
    void start;
    return `d="${out.join('')}"`;
  });
}

/** 把 SVG 文本拆成「不动的文字 + 能调的数」。同样写法的颜色、线宽、同一条路径里的半径当成一个数，一起动 */
export function split(text) {
  const spots = [];
  const tied = new Map();
  const tag = /<([a-zA-Z][\w:-]*)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/g;
  let root = '';
  for (const t of text.matchAll(tag)) {
    const name = t[1];
    const from = t.index + 1 + name.length;
    const num = (key) => (t[2].match(new RegExp(`\\s${key}="([^"]*)"`)) || [])[1];
    if (name === 'svg')
      root = (num('viewBox') || `0 0 ${num('width')} ${num('height')}`)
        .trim()
        .split(/[\s,]+/)
        .join(' ');
    // 铺满整张图的底色矩形，大小不用校
    const whole = name === 'rect' && root === `${+(num('x') || 0)} ${+(num('y') || 0)} ${num('width')} ${num('height')}`;
    for (const a of t[2].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const key = a[1];
      const val = a[2] ?? a[3];
      const at = from + a.index + a[0].length - 1 - val.length;
      const one = (kind, tie) => {
        if (whole && kind === 'px' && key !== 'stroke-width') return;
        const m = NUM.exec(val.trim());
        if (!m || !/^(px)?$/.test(val.trim().slice(m[0].length))) return;
        spots.push({ at: at + val.indexOf(m[0]), len: m[0].length, v: +m[0], kind, tie });
      };
      if (key === 'fill' || key === 'stroke' || key === 'stop-color') {
        if (HEX.test(val)) {
          const h = val.length === 4 ? [...val.slice(1)].map((c) => c + c).join('') : val.slice(1);
          spots.push({ at, len: val.length, v: [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)), kind: 'rgb', tie: 'c' + h.toLowerCase() });
        }
      } else if (key === 'stroke-width') one('px', 'w' + val.trim());
      else if (name === 'path' && key === 'd') for (const n of pathNumbers(val)) spots.push({ ...n, at: at + n.at, tie: n.tie && `${at}:${n.tie}` });
      else if (key === 'data-poly') {
        let k = 0;
        for (const m of val.matchAll(/-?(?:\d+\.?\d*|\.\d+)/g)) {
          const what = 'xyr'[k++ % 3];
          if (what === 'r' && !+m[0]) continue; // 尖角就是尖角，半径不再放开
          spots.push({ at: at + m.index, len: m[0].length, v: +m[0], kind: 'px', tie: `${at}:${what}${m[0]}` });
        }
      } else if ((name === 'polygon' || name === 'polyline') && key === 'points')
        for (const m of val.matchAll(/[-+]?(?:\d+\.?\d*|\.\d+)/g)) spots.push({ at: at + m.index, len: m[0].length, v: +m[0], kind: 'px' });
      else if (key === 'transform')
        for (const f of val.matchAll(/(translate|rotate|scale)\(([^)]*)\)/g)) {
          let k = 0;
          for (const m of f[2].matchAll(/[-+]?(?:\d+\.?\d*|\.\d+)/g)) {
            const kind = f[1] === 'scale' ? 'scale' : f[1] === 'rotate' && !k ? 'deg' : 'px';
            spots.push({ at: at + f.index + f[1].length + 1 + m.index, len: m[0].length, v: +m[0], kind });
            k++;
          }
        }
      else if ((SHAPES[name] || []).includes(key)) one(/Gradient/.test(name) && Math.abs(+val) <= 1 && !/userSpaceOnUse/.test(t[2]) ? 'share' : 'px');
    }
  }
  spots.sort((a, b) => a.at - b.at);
  const vars = [];
  const parts = [];
  let end = 0;
  for (const s of spots) {
    let gap = text.slice(end, s.at);
    if (!gap && parts.length) gap = ' ';
    let id = s.tie ? tied.get(s.tie) : undefined;
    if (id === undefined) {
      id = vars.length;
      vars.push({ kind: s.kind, v: s.v, at: s.at });
      if (s.tie) tied.set(s.tie, id);
    }
    parts.push(gap, id);
    end = s.at + s.len;
  }
  parts.push(text.slice(end));
  return { parts, vars };
}

/** 在页面里跑的全部计算（必须自成一体） */
async function work({ parts, vars, w, h, data, box, paper, soft, rounds, only, neatly, mute, budget }, expand) {
  const stop = Date.now() + (budget || 1e9);
  if (data) window.fitData = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const raw = window.fitData;
  const N = w * h;
  const scale = Math.min(w / box[2], h / box[3]); // 1 个 SVG 单位 = 多少原图像素
  // 颜色拆成三个数
  const X = [];
  const from = [];
  vars.forEach((v, i) => {
    if (only && !only.includes(i)) return;
    from[i] = X.length;
    if (v.kind === 'rgb') v.v.forEach((c) => X.push({ v: c, step: 6, unit: 1 / 8, kind: 'c', lo: 0, hi: 255 }));
    else {
      const far = (Math.max(box[2], box[3]) / 2) * scale;
      const step = { px: 0.3 / scale, deg: ((0.3 / far) * 180) / Math.PI, scale: 0.3 / far, share: 0.01 }[v.kind];
      X.push({ v: v.v, step, unit: { px: scale, deg: (far * Math.PI) / 180, scale: far, share: 30 }[v.kind], kind: v.kind, lo: -1e9, hi: 1e9 });
    }
  });
  const n = X.length;
  const hex = (r, g, b) =>
    '#' +
    [r, g, b]
      .map((c) =>
        Math.max(0, Math.min(255, Math.round(c)))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('');
  const say = (t, i, d) => {
    const { kind, v } = vars[i];
    if (kind === 'rgb') return from[i] === undefined ? hex(...v) : hex(t[from[i]], t[from[i] + 1], t[from[i] + 2]);
    return String(+(from[i] === undefined ? v : t[from[i]]).toFixed(d)).replace(/^(-?)0\./, '$1.');
  };
  const write = (t, d = 4) => parts.map((p) => (typeof p === 'number' ? say(t, p, d) : p)).join('');
  const full = (t, d = 4) => expand(write(t, d), d);
  const C = paper ? 3 : 4;
  let dull = mute ?? 0; // JPEG 的颜色只存一半分辨率：把画出来的颜色也糊这么多再比，否则细线的颜色会被邻居带偏
  /** 一批取值 → 拼在一张大画布上一次画完：{ px, W, at: 每个变体左上角的位置 } */
  const sheet = async (list) => {
    const cols = Math.min(list.length, Math.max(1, Math.floor(8000 / (w + 2))));
    const at = list.map((_, i) => [(i % cols) * (w + 2) + 1, Math.floor(i / cols) * (h + 2) + 1]);
    // 每次用新画布、不设 willReadFrequently：一设（或同一张反复读）就换成 CPU 画，边缘的抗锯齿和网页里不一样，会带来 0.1 像素的偏差
    const K = document.createElement('canvas');
    const G = K.getContext('2d');
    K.width = cols * (w + 2);
    K.height = Math.ceil(list.length / cols) * (h + 2);
    const cells = list.map((t, i) =>
      full(t)
        .replace(/<\?xml[^>]*\?>|<!DOCTYPE[^>]*>|<!--[\s\S]*?-->|<title>[\s\S]*?<\/title>/g, '')
        .replace(/<svg\b[^>]*>/, (g) =>
          g
            .replace(/\s(width|height|x|y|viewBox|xmlns|preserveAspectRatio)\s*=\s*("[^"]*"|'[^']*')/g, '')
            .replace(/^<svg/, `<svg x="${at[i][0]}" y="${at[i][1]}" width="${w}" height="${h}" viewBox="${box.join(' ')}"`),
        )
        .replace(/\bid\s*=\s*"([^"]+)"/g, `id="$1_${i}"`)
        .replace(/url\(\s*['"]?#([^)'"]+)['"]?\s*\)/g, `url(#$1_${i})`)
        .replace(/href\s*=\s*"#([^"]+)"/g, `href="#$1_${i}"`),
    );
    const url = URL.createObjectURL(
      new Blob(
        [
          `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${K.width}" height="${K.height}">${cells.join('')}</svg>`,
        ],
        { type: 'image/svg+xml' },
      ),
    );
    const im = new Image();
    im.src = url;
    try {
      await im.decode();
    } catch {
      throw new Error('浏览器画不出这个 SVG：检查标签有没有写完整');
    }
    G.drawImage(im, 0, 0);
    URL.revokeObjectURL(url);
    return { px: G.getImageData(0, 0, K.width, K.height).data, W: K.width, at };
  };
  const most = Math.max(2, Math.floor(24e6 / N / 2) * 2); // 一张大画布最多放几个
  /** 一批取值 → 每个一张 w×h 的图（通道：亮度、两个色差，透明图再加不透明度） */
  const draw = async (list) => {
    const out = [];
    for (let s = 0; s < list.length; s += most) {
      const { px, W, at } = await sheet(list.slice(s, s + most));
      for (const [x0, y0] of at)
        out.push(
          blur(
            chan((x, y) => ((y0 + y) * W + x0 + x) * 4, px),
            dull,
            1,
            3,
          ),
        );
    }
    return out;
  };
  /** 成对的取值 [a, b] → a 的画面减 b 的画面，只算真正变了的那一小块：{ x, y, w, h, d }，没变就是 null */
  const change = async (pairs, s = 0) => {
    const out = [];
    for (let from = 0; from < pairs.length; from += most / 2) {
      const part = pairs.slice(from, from + most / 2);
      const { px, W, at } = await sheet(part.flat());
      const u = new Uint32Array(px.buffer);
      part.forEach((_, k) => {
        const [a, b] = [at[2 * k], at[2 * k + 1]].map(([x, y]) => y * W + x);
        let [x0, y0, x1, y1] = [w, h, -1, -1];
        for (let y = 0; y < h; y++) {
          const [p, q] = [a + y * W, b + y * W];
          let l = 0;
          while (l < w && u[p + l] === u[q + l]) l++;
          if (l === w) continue;
          let r = w - 1;
          while (u[p + r] === u[q + r]) r--;
          x0 = Math.min(x0, l);
          x1 = Math.max(x1, r);
          y0 = Math.min(y0, y);
          y1 = y;
        }
        if (x1 < 0) return out.push(null);
        const pad = Math.ceil(s * 2.5) + Math.ceil(dull * 2.5);
        x0 = Math.max(0, x0 - pad);
        y0 = Math.max(0, y0 - pad);
        x1 = Math.min(w - 1, x1 + pad);
        y1 = Math.min(h - 1, y1 + pad);
        const [bw, bh] = [x1 - x0 + 1, y1 - y0 + 1];
        const d = chan((x, y) => (a + (y0 + y) * W + x0 + x) * 4, px, bw, bh);
        const e = chan((x, y) => (b + (y0 + y) * W + x0 + x) * 4, px, bw, bh);
        for (let i = 0; i < d.length; i++) d[i] -= e[i];
        blur(d, dull, 1, 3, bw, bh);
        out.push({ x: x0, y: y0, w: bw, h: bh, d: blur(d, s, 0, C, bw, bh) });
      });
    }
    return out;
  };
  const chan = (at, px, bw = w, bh = h) => {
    const o = new Float32Array(bw * bh * C);
    for (let y = 0, i = 0; y < bh; y++)
      for (let x = 0; x < bw; x++, i += C) {
        const p = at(x, y);
        const a = px[p + 3] / 255;
        const r = px[p] * a + (paper ? paper[0] * (1 - a) : 0);
        const g = px[p + 1] * a + (paper ? paper[1] * (1 - a) : 0);
        const b = px[p + 2] * a + (paper ? paper[2] * (1 - a) : 0);
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        o[i] = l;
        o[i + 1] = (r - l) * 0.45;
        o[i + 2] = (b - l) * 0.45;
        if (C > 3) o[i + 3] = a * 255;
      }
    return o;
  };
  const T = chan((x, y) => (y * w + x) * 4, raw);
  /** 高斯模糊通道 c0..c1，o 会被改写 */
  function blur(o, s, c0 = 0, c1 = C, bw = w, bh = h) {
    if (!s) return o;
    const R = Math.ceil(s * 2.5);
    const k = Array.from({ length: R + 1 }, (_, i) => Math.exp((-i * i) / (2 * s * s)));
    const sum = k[0] + 2 * k.slice(1).reduce((a, b) => a + b, 0);
    const t = new Float32Array(o.length);
    for (const [step, len, lines, jump] of [
      [C, bw, bh, bw * C],
      [bw * C, bh, bw, C],
    ]) {
      t.set(o);
      for (let l = 0; l < lines; l++)
        for (let c = c0; c < c1; c++) {
          const b = l * jump + c;
          for (let i = 0; i < len; i++) {
            let v = t[b + i * step] * k[0];
            for (let j = 1; j <= R; j++) v += (t[b + Math.max(0, i - j) * step] + t[b + Math.min(len - 1, i + j) * step]) * k[j];
            o[b + i * step] = v / sum;
          }
        }
    }
    return o;
  }
  const minus = (a, b, k = 1) => {
    const o = new Float32Array(a.length);
    for (let i = 0; i < a.length; i++) o[i] = (a[i] - b[i]) * k;
    return o;
  };
  const sse = (r) => {
    let e = 0;
    for (let i = 0; i < r.length; i++) e += r[i] * r[i];
    return e;
  };
  const clamp = (t) => t.map((v, i) => Math.max(X[i].lo, Math.min(X[i].hi, v)));
  /** 解对称正定方程组，返回解；M 会被改写 */
  const solve = (M, b) => {
    const m = b.length;
    for (let j = 0; j < m; j++) {
      for (let k = 0; k < j; k++) {
        const v = M[j][k];
        if (v) for (let i = j; i < m; i++) M[i][j] -= M[i][k] * v;
      }
      const d = Math.sqrt(Math.max(1e-12, M[j][j]));
      for (let i = j; i < m; i++) M[i][j] /= d;
    }
    const y = b.slice();
    for (let i = 0; i < m; i++) {
      for (let k = 0; k < i; k++) y[i] -= M[i][k] * y[k];
      y[i] /= M[i][i];
    }
    for (let i = m - 1; i >= 0; i--) {
      for (let k = i + 1; k < m; k++) y[i] -= M[k][i] * y[k];
      y[i] /= M[i][i];
    }
    return y;
  };
  /** 在 t 处的梯度信息：H = JᵀJ，g = Jᵀr；单位换成原图像素，数值才可比 */
  const slope = async (t, s, r) => {
    const list = X.map((v, i) =>
      [1, -1].map((d) => {
        const q = t.slice();
        q[i] = Math.max(v.lo, Math.min(v.hi, q[i] + d * v.step));
        return q;
      }),
    );
    const H = Array.from({ length: n }, () => new Float64Array(n));
    const g = new Float64Array(n);
    const cols = (await change(list, s)).map((c, i) => {
      if (!c) return { at: new Int32Array(0), v: new Float32Array(0) };
      const k = 1 / ((list[i][0][i] - list[i][1][i]) * X[i].unit || 1e9);
      const at = [];
      const v = [];
      for (let y = 0, j = 0; y < c.h; y++) {
        let q = ((c.y + y) * w + c.x) * C;
        for (let x = 0; x < c.w * C; x++, j++, q++) {
          const e = c.d[j] * k;
          if (Math.abs(e) > 0.02) {
            at.push(q);
            v.push(e);
          }
        }
      }
      return { at: Int32Array.from(at), v: Float32Array.from(v) };
    });
    const full = new Float32Array(N * C);
    for (let i = 0; i < n; i++) {
      const { at, v } = cols[i];
      for (let k = 0; k < at.length; k++) {
        full[at[k]] = v[k];
        g[i] += v[k] * r[at[k]];
      }
      for (let j = i; j < n; j++) {
        let e = 0;
        const q = cols[j];
        for (let k = 0; k < q.at.length; k++) e += q.v[k] * full[q.at[k]];
        H[i][j] = H[j][i] = e;
      }
      for (let k = 0; k < at.length; k++) full[at[k]] = 0;
    }
    return { H, g };
  };
  const start = X.map((v) => v.v);
  let t = start.slice();
  const look = async (q, s) => blur(minus((await draw([q]))[0], T), s);
  const first = sse(await look(t, 0));
  for (const s of soft) {
    if (s <= 1.2 && mute === undefined) {
      let low = Infinity;
      let keep = 0;
      for (const d of [0, 0.5, 0.8, 1.1, 1.4]) {
        dull = d;
        const e = sse(await look(t, 0));
        if (e < low * 0.99) [low, keep] = [e, d];
      }
      dull = keep;
    }
    let r = await look(t, s);
    let e = sse(r);
    let damp = 0.01;
    for (let round = 0; round < rounds && Date.now() < stop; round++) {
      const { H, g } = await slope(t, s, r);
      // 不影响画面的方向（点沿着线滑动）让它待在原处
      const hold = 0.5 + (0.002 * H.reduce((a, row, i) => a + row[i], 0)) / n;
      let ok = false;
      let move = 0;
      for (let tries = 0; tries < 6 && !ok; tries++) {
        const M = H.map((row, i) => {
          const o = Float64Array.from(row);
          o[i] += damp * row[i] + hold;
          return o;
        });
        const b = Float64Array.from(g, (v, i) => -v - hold * 0.05 * (t[i] - start[i]) * X[i].unit);
        const d = solve(M, b);
        const most = 1 + 2 * s;
        const q = clamp(t.map((v, i) => v + Math.max(-most, Math.min(most, d[i])) / X[i].unit));
        const rq = await look(q, s);
        const eq = sse(rq);
        if (eq < e) {
          ok = true;
          move = Math.max(...q.map((v, i) => Math.abs(v - t[i]) * X[i].unit));
          const gain = 1 - eq / e;
          t = q;
          r = rq;
          e = eq;
          damp = Math.max(1e-5, damp / 4);
          if (gain < 0.002 && move < 0.05) round = rounds;
        } else damp = Math.max(damp * 6, 0.05);
      }
      if (!ok) break;
    }
  }
  const best = sse(await look(t, 0));
  if (!neatly) return { raw: write(t, 3), text: full(t, 3), first: Math.sqrt(first / N), last: Math.sqrt(best / N), sse: best, area: N, mute: dull };
  // 取整：在量不准的范围内（或 0.05 像素以内）挑最整齐的数，别的数跟着让
  const { H } = await slope(t, 0, await look(t, 0));
  const s2 = Math.max(1, best / N);
  const free = X.map((_, i) => i);
  const inv = (() => {
    const o = Array.from({ length: n }, () => new Float64Array(n));
    const add = H.map((row, i) => row[i] * 1e-4 + 20);
    for (let c = 0; c < n; c++) {
      const e = new Float64Array(n);
      e[c] = 1;
      const col = solve(
        H.map((row, i) => {
          const q = Float64Array.from(row);
          q[i] += add[i];
          return q;
        }),
        e,
      );
      for (let i = 0; i < n; i++) o[i][c] = col[i];
    }
    return o;
  })();
  const neat = t.slice();
  const left = await look(neat, 0); // 当前画面和原图的差，每定一个数就地更新
  let level = best;
  const grid = [1, 0.5, 0.25, 0.1, 0.05, 0.01];
  const wide = (k, slack) => (k === 1 ? Math.max(slack, 0.22) : k === 0.5 ? Math.max(slack, 0.13) : slack); // 整数最可能是原作者写的数，多让一点；反正要真画出来看过才算
  let used = 0;
  while (free.length) {
    // 先定最有把握、也最接近整数的
    let pick = null;
    for (const i of free) {
      const v = neat[i];
      const slack = X[i].kind === 'c' ? 0.5 / X[i].unit : Math.min(0.14, Math.max(0.05, 2.5 * Math.sqrt(s2 * inv[i][i])));
      const near = grid.findIndex((k) => Math.abs(Math.round(v / k) * k - v) * X[i].unit <= wide(k, slack));
      const cost = X[i].kind === 'c' ? 9 : near < 0 ? 8 : near;
      if (!pick || cost < pick.cost) pick = { i, slack, cost };
    }
    const { i, slack } = pick;
    const u = X[i].unit;
    const v = neat[i];
    const cii = inv[i][i];
    const list = [];
    if (X[i].kind === 'c') list.push(Math.round(v));
    else {
      // 原来写的数如果本来就整齐，优先留着
      if (Math.abs(start[i] * 10 - Math.round(start[i] * 10)) < 1e-6 && Math.abs(start[i] - v) * u <= Math.max(slack, 0.3)) list.push(start[i]);
      for (const k of grid)
        if (Math.abs(Math.round(v / k) * k - v) * u <= Math.max(wide(k, slack), k === 0.01 ? 1 : 0)) list.push(+(Math.round(v / k) * k).toFixed(2));
    }
    const tries = [];
    for (const to of [...new Set(list)]) {
      const alone = neat.slice();
      alone[i] = to;
      const along = alone.slice(); // 别的数按各自的牵连跟着让
      const d = (to - v) * u;
      if (cii > 0) for (const j of free) if (j !== i) along[j] += Math.max(-0.1, Math.min(0.1, (inv[j][i] / cii) * d)) / X[j].unit;
      tries.push(alone, along);
    }
    // 真画出来看：贴合程度没有变差才算数
    used++;
    const room = best * (1 + (0.04 * used) / n) + (N * 0.2 * used) / n;
    const moves = await change(tries.map((q) => [q, neat]));
    const costs = moves.map((c) => {
      let e = level;
      if (c)
        for (let y = 0, j = 0; y < c.h; y++)
          for (let x = 0, q = ((c.y + y) * w + c.x) * C; x < c.w * C; x++, j++, q++) e += c.d[j] * (2 * left[q] + c.d[j]);
      return e;
    });
    let k = costs.findIndex((_, a) => a % 2 === 0 && Math.min(costs[a], costs[a + 1]) <= room);
    if (k < 0) k = Math.floor(costs.indexOf(Math.min(...costs)) / 2) * 2;
    if (costs[k + 1] < costs[k]) k++;
    for (let j = 0; j < n; j++) neat[j] = tries[k][j];
    const c = moves[k];
    if (c) for (let y = 0, j = 0; y < c.h; y++) for (let x = 0, q = ((c.y + y) * w + c.x) * C; x < c.w * C; x++, j++, q++) left[q] += c.d[j];
    level = costs[k];
    free.splice(free.indexOf(i), 1);
    if (cii > 0) {
      const row = free.map((j) => inv[j][i]);
      free.forEach((a, p) => free.forEach((b, q) => (inv[a][b] -= (row[p] * row[q]) / cii)));
    }
  }
  const tidy = sse(await look(neat, 0));
  const use = tidy <= best * 1.08 + N * 0.4 ? neat : t;
  const rest = await look(use, 0.8);
  const heat = new Float32Array(N);
  for (let i = 0; i < N; i++) heat[i] = Math.hypot(rest[i * C], rest[i * C + 1] / 0.45, rest[i * C + 2] / 0.45, C > 3 ? rest[i * C + 3] : 0);
  return {
    raw: write(use, 2),
    text: full(use, 2),
    first: Math.sqrt(first / N),
    last: Math.sqrt(Math.min(tidy, use === neat ? tidy : best) / N),
    moved: Math.max(0, ...X.map((v, i) => (v.kind === 'c' ? 0 : Math.abs(use[i] - start[i]) * v.unit))),
    count: n,
    sse: use === neat ? tidy : best,
    area: N,
    mute: dull,
    heat: Array.from(heat, (v) => Math.round(v)),
  };
}

/** 校准一个 SVG。im 是它要对上的那块原图（尺寸比例要和 viewBox 一致），paper 是垫在透明处的底色（null = 原图自己就透明） */
export async function fitSVG(
  pg,
  text,
  im,
  { paper = null, soft = [2.4, 1.1, 0.5], rounds = 8, only, neatly = true, mute, again = false, budget } = {},
) {
  const root = (text.match(/<svg\b[^>]*>/i) || [''])[0];
  if (!root) throw new Error('不是 SVG');
  const vb = (root.match(/viewBox\s*=\s*["']([^"']+)/) || [])[1];
  const size = (k) => parseFloat((root.match(new RegExp(`\\s${k}\\s*=\\s*["']([\\d.]+)`)) || [])[1]);
  const box = vb
    ? vb
        .trim()
        .split(/[\s,]+/)
        .map(Number)
    : [0, 0, size('width'), size('height')];
  if (box.length !== 4 || !box.every(Number.isFinite) || !(box[2] > 0 && box[3] > 0)) throw new Error('SVG 要写明 viewBox');
  if (Math.abs(box[2] / box[3] / (im.w / im.h) - 1) > 0.02)
    throw new Error(`SVG 是 ${box[2]}×${box[3]}，要对的图是 ${im.w}×${im.h}，比例不一样：用 --crop x,y,w,h 写明它在原图上的位置`);
  // soft 为空 = 只量误差，不调
  const { parts, vars } = soft.length ? split(text) : { parts: [text], vars: [] };
  if (!soft.length) neatly = false;
  else if (!vars.length) throw new Error('SVG 里没有能调的数字');
  else if (vars.length > 900) throw new Error(`里面有 ${vars.length} 个数，太多了：校准是给手写的简单图形用的，几十到几百个数为宜`);
  const arg = {
    parts,
    vars,
    w: im.w,
    h: im.h,
    data: again ? null : Buffer.from(im.rgba.buffer, im.rgba.byteOffset, im.w * im.h * 4).toString('base64'),
    box,
    paper,
    soft,
    rounds,
    neatly,
    mute,
    budget,
    only: only && vars.flatMap((v, i) => (only(v.at) ? [i] : [])),
  };
  if (arg.only && !arg.only.length) arg.only = undefined;
  return pg.eval(`(${work})(${JSON.stringify(arg)}, ${expand})`);
}

/** 只含绝对坐标 M L H V A C S Z 的路径 → 一段一段；别的写法返回 null */
function segments(d) {
  if (/[^MLHVACSZ\d\s.,-]/.test(d)) return null;
  const out = [];
  let [x, y] = [0, 0];
  for (const [, c, rest] of d.matchAll(/([MLHVACSZ])([^MLHVACSZ]*)/g)) {
    const v = (rest.match(/-?(?:\d+\.?\d*|\.\d+)/g) || []).map(Number);
    if (v.length !== { M: 2, L: 2, H: 1, V: 1, A: 7, C: 6, S: 4, Z: 0 }[c]) return null;
    if (c === 'H') x = v[0];
    else if (c === 'V') y = v[0];
    else if (c !== 'Z') [x, y] = v.slice(-2);
    else [x, y] = [out[0].x, out[0].y];
    out.push({ c, v, x, y });
  }
  return out[0]?.c === 'M' ? out : null;
}
const word = (S) => S.map(({ c, v }) => c + v.map((n) => String(+n.toFixed(3)).replace(/^(-?)0\./, '$1.')).join(' ')).join('');

/** 只有直线和圆角的路径 → 圆角折线的写法；有别的曲线就返回 null */
function toPoly(S) {
  const closed = S[S.length - 1].c === 'Z';
  const T = S.filter((s) => s.c !== 'Z');
  if (T.some((s) => /[CS]/.test(s.c)) || !T.some((s) => s.c === 'A') || T.length < 3) return null;
  const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  if (closed && far(T[0], T[T.length - 1]) > 0.3) T.push({ c: 'L', x: T[0].x, y: T[0].y });
  const E = T.slice(1).map((s, i) => ({ ...s, p: T[i], arc: s.c === 'A' && s }));
  const n = E.length;
  const V = [];
  const dir = (e) => {
    const l = far(e.p, e) || 1e-9;
    return [(e.x - e.p.x) / l, (e.y - e.p.y) / l];
  };
  for (let i = 0; i < n; i++) {
    const e = E[i];
    const prev = E[(i + n - 1) % n];
    const open = !closed && !i;
    if (!e.arc) {
      if (open) V.push([e.p.x, e.p.y, 0]);
      else if (!prev.arc) {
        const [u, v] = [dir(prev), dir(e)];
        if (Math.abs(u[0] * v[1] - u[1] * v[0]) > 0.02 || u[0] * v[0] + u[1] * v[1] < 0) V.push([e.p.x, e.p.y, 0]);
      }
      continue;
    }
    const next = E[(i + 1) % n];
    if (e.arc.v[0] !== e.arc.v[1] || open || (!closed && i === n - 1) || prev.arc || next.arc) return null;
    const [u, v] = [dir(prev), dir(next)];
    const D = u[0] * v[1] - u[1] * v[0];
    const turn = Math.atan2(D, u[0] * v[0] + u[1] * v[1]);
    if (Math.abs(turn) < 0.12 || (turn > 0 ? 1 : 0) !== e.arc.v[4]) return null;
    if (Math.abs(turn) < 2.6) {
      const t = ((e.x - e.p.x) * v[1] - (e.y - e.p.y) * v[0]) / D;
      if (t < 0 || t > e.arc.v[0] * 6) return null;
      V.push([e.p.x + u[0] * t, e.p.y + u[1] * t, e.arc.v[0]]);
    } else {
      // 半圆 = 两个圆角
      const r = far(e.p, e) / 2;
      V.push([e.p.x + u[0] * r, e.p.y + u[1] * r, r], [e.x - v[0] * r, e.y - v[1] * r, r]);
    }
  }
  if (!closed) V.push([E[n - 1].x, E[n - 1].y, 0]);
  return V.length >= 3 ? say3(V, closed) : null;
}
const neat3 = (v) => String(+v.toFixed(3));
const say3 = (V, closed) => V.map((p) => p.map((v) => neat3(+v)).join(' ')).join(' ') + (closed ? ' z' : '');
/** 手写的圆角（直线、圆弧、直线，圆弧和两边相切）换成圆角折线的写法：校准时圆角一直保持相切，不会被挪成歪的 */
export const rounded = (text, slack = 0.35) =>
  text.replace(/(<path\b[^>]*?\s)d="([^"]*)"/g, (all, head, d) => {
    const S = segments(d);
    const P = S && toPoly(S);
    if (!P) return all;
    // 换了写法形状不能变：每一段的终点都要对得上，对不上说明原来就不相切，照原样
    const T = segments(expand(`data-poly="${P}"`, 3).slice(3, -1));
    const ends = (L) => L.filter((s) => s.c !== 'Z');
    const [a, b] = [ends(S), ends(T || [])];
    const near = (p, L) => L.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < slack);
    return T && a.every((p) => near(p, b)) && b.every((p) => near(p, a)) ? `${head}data-poly="${P}"` : all;
  });
/** 靠近整数、半数的长度和坐标全部取整 */
const snap = (text) => {
  const { parts, vars } = split(text);
  const near = (v) => {
    const [a, b] = [Math.round(v), Math.round(v * 2) / 2];
    return Math.abs(a - v) <= 0.22 ? a : Math.abs(b - v) <= 0.13 ? b : +v.toFixed(2);
  };
  return parts
    .map((p) =>
      typeof p !== 'number'
        ? p
        : vars[p].kind === 'rgb'
          ? '#' + vars[p].v.map((c) => c.toString(16).padStart(2, '0')).join('')
          : vars[p].kind === 'px'
            ? near(vars[p].v)
            : vars[p].v,
    )
    .join('');
};
/** 圆角折线怎样化简 */
function plainerPoly(d, hw) {
  const closed = /z/.test(d);
  const v = d.replace('z', '').trim().split(/\s+/).map(Number);
  const V = [];
  for (let i = 0; i < v.length; i += 3) V.push(v.slice(i, i + 3));
  const n = V.length;
  const out = [];
  const put = (why, gain, T) => out.push({ why, gain, d: say3(T, closed) });
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const q = (i + 1) % n;
    for (const c of [0, 1]) {
      const [a, b] = [V[i][c], V[q][c]];
      const long = Math.abs(V[i][1 - c] - V[q][1 - c]);
      if (a === b || long < 1.5 || Math.abs(a - b) > Math.max(0.5, long * 0.04)) continue;
      const m = +((a + b) / 2).toFixed(3);
      // 已经和别的角绑在一起的，一起搬
      put(
        c ? '拉平' : '拉直',
        1 + Math.abs(a - b),
        V.map((p) => p.map((x, k) => (k === c && (x === a || x === b) ? m : x))),
      );
    }
    const [a, b] = [V[i], V[q]];
    const l = Math.hypot(a[0] - b[0], a[1] - b[1]);
    // 两个圆角之间几乎不剩直线：就是半圆。半径写大一点，画的时候会自动缩到正好相接
    if (a[2] && b[2] && a[2] + b[2] < l && l - a[2] - b[2] < Math.max(0.6, l * 0.05))
      put(
        '合成半圆',
        2.2,
        V.map((p, k) => (k === i || k === q ? [p[0], p[1], neat3(l * 0.6)] : p)),
      );
    if (V[i][2] && V[i][2] < Math.max(0.6, hw * 0.3))
      put(
        '圆角→尖角',
        2,
        V.map((p, k) => (k === i ? [p[0], p[1], 0] : p)),
      );
  }
  const R = V.map((p) => p[2]).filter(Boolean);
  for (const r of new Set(R)) {
    const like = R.filter((x) => Math.abs(Math.log(x / r)) < 0.3);
    if (like.length < 2 || like.every((x) => x === r)) continue;
    const m = +(like.reduce((a, b) => a + b, 0) / like.length).toFixed(3);
    put(
      '统一圆角',
      3,
      V.map((p) => (like.includes(p[2]) ? [p[0], p[1], m] : p)),
    );
  }
  return out.sort((a, b) => a.gain - b.gain);
}

/** 一条路径可以怎样化简：每种都少几个数。返回改好的若干写法，最有把握的在前 */
function plainer(S, hw) {
  const out = [];
  const n = S.length;
  const from = (i) => S[i - 1];
  const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const at = (i, seg) => [...S.slice(0, i), ...seg, ...S.slice(i + 1)];
  const put = (why, gain, T) => out.push({ why, gain, T });
  const line = (p) => ({ c: 'L', v: [p.x, p.y], x: p.x, y: p.y });
  for (let i = 1; i < n; i++) {
    const s = S[i];
    const p = from(i);
    const chord = s.c === 'Z' ? 0 : far(p, s);
    if (s.c === 'A' && s.v[3] === 0) {
      const bow = s.v[0] - Math.sqrt(Math.max(0, s.v[0] ** 2 - chord ** 2 / 4));
      if (bow < Math.max(0.6, chord * 0.035, hw * 0.6) && chord < s.v[0] * 0.9) put('弧→直线', 1 + bow / 2, at(i, [line(s)]));
    }
    if (s.c === 'C' || s.c === 'S') {
      // 几乎是直的曲线
      const [a, b] = [s.v.slice(0, 2), s.v.slice(-4, -2)].map(([x, y]) => Math.abs((x - p.x) * (s.y - p.y) - (y - p.y) * (s.x - p.x)) / (chord || 1));
      if (Math.max(a, b) < 0.3 && S[i + 1]?.c !== 'S') put('曲线→直线', 1, at(i, [line(s)]));
    }
    // 很短的一段：并进前后两段
    if (s.c !== 'Z' && chord < Math.max(1.2, hw * 1.3) && i + 1 < n && S[i + 1].c !== 'S' && S[i + 1].c !== 'Z' && n > 3) {
      const T = S.slice();
      const q = T[i - 1];
      const mid = { x: (q.x + s.x) / 2, y: (q.y + s.y) / 2 };
      // 两边都是直线：放到延长线的交点上
      const [a, b, c] = [S[i - 2], S[i - 1], S[i + 1]];
      if (a && /[LHV]/.test(b.c) && /[LHV]/.test(c.c)) {
        const [ux, uy, vx, vy] = [b.x - a.x, b.y - a.y, c.x - s.x, c.y - s.y];
        const D = ux * vy - uy * vx;
        if (Math.abs(D) > 0.1 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) {
          const t = ((s.x - a.x) * vy - (s.y - a.y) * vx) / D;
          const X = { x: a.x + t * ux, y: a.y + t * uy };
          if (far(X, mid) < hw * 2 + 1) Object.assign(mid, X);
        }
      }
      T[i - 1] = /[LHV]/.test(q.c) ? line(mid) : { ...q, v: [...q.v.slice(0, -2), mid.x, mid.y], x: mid.x, y: mid.y };
      T.splice(i, 1);
      put('去掉短段', 1.5 + chord / hw, T);
    }
    const t = S[i + 1];
    if (t && /[LHV]/.test(s.c) && /[LHV]/.test(t.c)) {
      const [ux, uy, vx, vy] = [s.x - p.x, s.y - p.y, t.x - s.x, t.y - s.y];
      const turn = Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
      if (turn < 0.3) put('两段直线并一段', 1 + turn * 4, [...S.slice(0, i), line(t), ...S.slice(i + 2)]);
    }
    if (
      t &&
      s.c === 'A' &&
      t.c === 'A' &&
      s.v[4] === t.v[4] &&
      Math.abs(Math.log(s.v[0] / t.v[0])) < (chord < s.v[0] || far(s, t) < t.v[0] ? 0.6 : 0.35)
    ) {
      const r = (s.v[0] + t.v[0]) / 2;
      const c = Math.hypot(t.x - p.x, t.y - p.y);
      const long = far(p, s) + far(s, t) > r * 2.6 ? 1 : 0;
      if (c > r * 0.2)
        put('两段弧并一段', 2, [
          ...S.slice(0, i),
          { c: 'A', v: [Math.max(r, c / 2), Math.max(r, c / 2), 0, long, s.v[4], t.x, t.y], x: t.x, y: t.y },
          ...S.slice(i + 2),
        ]);
    }
    // 横平竖直
    if (s.c === 'L') {
      const [dx, dy] = [Math.abs(s.x - p.x), Math.abs(s.y - p.y)];
      if (dy < Math.max(0.35, dx * 0.03) && dx > 1.5) put('拉平', 3 + dy, at(i, [{ c: 'H', v: [s.x], x: s.x, y: p.y }]));
      else if (dx < Math.max(0.35, dy * 0.03) && dy > 1.5) put('拉直', 3 + dx, at(i, [{ c: 'V', v: [s.y], x: p.x, y: s.y }]));
      else if (S[n - 1].c !== 'Z' && chord < hw * 3.2 && Math.min(dx, dy) < hw && (i === 1 || i === n - 1)) {
        // 线头藏在别的线底下，看不出歪；能摆正就摆正
        const flat = dy < dx;
        const T = S.slice();
        if (i === 1) {
          T[0] = { c: 'M', v: flat ? [p.x, s.y] : [s.x, p.y], x: flat ? p.x : s.x, y: flat ? s.y : p.y };
          T[1] = flat ? { c: 'H', v: [s.x], x: s.x, y: s.y } : { c: 'V', v: [s.y], x: s.x, y: s.y };
        } else T[i] = flat ? { c: 'H', v: [s.x], x: s.x, y: p.y } : { c: 'V', v: [s.y], x: p.x, y: s.y };
        put('线头摆正', 3.5, T);
      }
    }
  }
  // 岔口旁边的骨架会歪，一条折线可能整条被认成几段弧：微微鼓起的弧一起换成直线
  const flat = S.map((s, i) => {
    if (!i || s.c !== 'A' || s.v[3]) return false;
    const chord = far(from(i), s);
    return chord < s.v[0] * 0.9 && s.v[0] - Math.sqrt(s.v[0] ** 2 - chord ** 2 / 4) < Math.max(1, hw * 0.9);
  });
  if (flat.filter(Boolean).length > 1)
    put(
      '弧都拉直',
      1.2,
      S.map((s, i) => (flat[i] ? line(s) : s)),
    );
  // 半径差不多的圆角统一
  const arcs = S.filter((s) => s.c === 'A' && s.v[0] === s.v[1]);
  for (const a of arcs) {
    const like = arcs.filter((b) => Math.abs(Math.log(b.v[0] / a.v[0])) < 0.28);
    if (like.length < 2 || like[0] !== a || like.every((b) => b.v[0] === a.v[0])) continue;
    const r = +(like.reduce((x, b) => x + b.v[0], 0) / like.length).toFixed(3);
    put(
      '统一圆角',
      2.5,
      S.map((s) => (like.includes(s) ? { ...s, v: [r, r, ...s.v.slice(2)] } : s)),
    );
  }
  return out.sort((a, b) => a.gain - b.gain);
}

/** 化简已经校准过的 SVG：少几个数，重新调一下，贴合程度几乎不变就留下 */
export async function simplify(pg, text, im, { paper = null, mute, hw = 1.5, most = 120, time = 4000 } = {}) {
  const stop = Date.now() + time;
  // 小图一轮只要十几毫秒，多走几轮等它走稳了再比，不然比的是谁先走到
  const rounds = im.w * im.h < 20000 ? 9 : 4;
  const quick = (t, only) => fitSVG(pg, t, im, { paper, mute, soft: [0.5], rounds, neatly: false, again: true, only });
  let now = await quick(text);
  text = now.raw;
  const start = now.sse;
  let tried = 0;
  const log = [];
  const find = () => [...text.matchAll(/<path (d|data-poly)="([^"]*)"/g)];
  for (let k = 0; k < find().length; k++)
    for (const no = new Set(); tried < most && Date.now() < stop;) {
      const m = find()[k];
      const poly = m[1] !== 'd';
      const S = poly ? null : segments(m[2]);
      if (!poly && !S) break;
      const wide = +(text.slice(m.index).match(/^<path[^>]*stroke-width="([\d.]+)"/) || [])[1] / 2 || hw;
      const list = poly ? plainerPoly(m[2], wide) : plainer(S, wide).map((c) => ({ ...c, d: word(c.T) }));
      const round = !poly && toPoly(S);
      if (round) list.push({ why: '圆角归位', d: round, poly: true });
      const name = (c) => c.why + c.d.replace(/\.\d+/g, '');
      const go = list.find((c) => !no.has(name(c)));
      if (!go) break;
      no.add(name(go));
      tried++;
      const key = poly || go.poly ? 'data-poly' : 'd';
      const at = m.index + 6 + key.length + 2;
      const next = `${text.slice(0, m.index)}<path ${key}="${go.d}"${text.slice(m.index + m[0].length)}`;
      let got = await quick(next, (p) => p >= at && p < at + go.d.length);
      const room = go.poly ? 1.03 : 1.012;
      // 只差一点：别的线条也得跟着挪一挪才公平
      // area * 0.5：原图很干净时误差本来就接近零，多出来的这点折成边缘的位移不到 0.02 像素，换一个规整的写法是值得的
      const free = now.area * 0.5;
      if (got.sse > now.sse * room + free && got.sse < now.sse * 1.2 + free * 2) got = await quick(got.raw);
      const ok = got.sse <= now.sse * room + free && got.sse <= start * 1.06 + now.area * 1.5;
      log.push(`${k}:${go.why}${ok ? '✓' : '×'}${((got.sse / now.sse - 1) * 100).toFixed(1)}%`);
      if (!ok) continue;
      // 换了画法，线宽和颜色也要跟着重新找平，不然后面的比较都带着旧的偏差
      const all = im.w * im.h < 20000 && got.sse > now.area * 0.02 ? await quick(got.raw) : got;
      now = all.sse < got.sse ? all : got;
      text = now.raw;
    }
  return { text, sse: now.sse, tried, log };
}

/**
 * 描边草稿 → 成品：先比哪种线头、拐角更像，再校准、化简、取整。
 * loose(k) 给出同一种画法下段数更少的一份草稿，两份各走一遍，留更像的（一样像就留数字少的）
 */
export async function refine(pg, { drafts, loose, hw }, im, { paper = null, goal = 0 } = {}) {
  // goal：大图缩小了比，误差有个降不下去的底，照着区域原样写的那份就是底。先试最简单的写法，够到底就不用再试别的
  const enough = Math.max(1, goal * 1.06);
  let best = null;
  for (const [k, text] of drafts.entries()) {
    if (best?.last < enough) break;
    const r = await fitSVG(pg, text, im, { paper, soft: [1.1], rounds: 3, neatly: false, again: k > 0, mute: best?.mute, budget: 1500 });
    if (!best || r.last < best.last * 0.95) best = { ...r, k }; // 圆头圆角最常见，别的写法要明显更像才换
  }
  let out = null;
  const second = loose && loose(best.k);
  const ways = [['tight', best.raw], ...(second && second !== drafts[best.k] ? [['loose', second]] : [])];
  for (const [from, text] of goal ? ways.reverse() : ways) {
    const full = await fitSVG(pg, text, im, { paper, soft: [1.1, 0.5], rounds: 5, neatly: false, again: true, budget: 4000 });
    const plain = await simplify(pg, full.raw, im, { paper, mute: full.mute, hw });
    const last = await fitSVG(pg, plain.text, im, { paper, soft: [0.5], rounds: 4, again: true, budget: 3000 });
    const r = { ...last, first: best.first, k: best.k, before: full.last, log: plain.log, from };
    if (!out || r.last < out.last * 0.985 || (r.last < out.last * 1.015 && r.count < out.count)) out = r;
    if (out.last < Math.max(1.5, enough)) break;
  }
  // 一步一步化简会卡在半路：每次只动一处，别处还带着旧的偏差（线宽粗出百分之一，就多染一整排像素）。
  // 最后整体试一次：接近相切的圆角全部摆正，靠近整数、半数的数一起取整，从那里重新校准
  // 半径不到半个线宽的八分之一，看上去就是尖角
  const tidy = rounded(out.raw, 1.5).replace(/data-poly="([^"]*)"/g, (_, v) => {
    let n = 0;
    return `data-poly="${v.replace(/[\d.-]+/g, (x) => (n++ % 3 === 2 && +x < hw * 0.13 ? '0' : x))}"`;
  });
  const whole = snap(tidy);
  const finals = [whole, whole.replace('stroke-linejoin="miter"', 'stroke-linejoin="round"')].filter((t, k, all) => all.indexOf(t) === k);
  for (const [text, soft] of [...finals.map((t) => [t, []]), ...finals.map((t) => [t, [0.5]]), [tidy, [0.5]]]) {
    if (text === out.raw) continue;
    const f = await fitSVG(pg, text, im, { paper, mute: out.mute, soft, rounds: 8, again: true, budget: 2500 });
    if (f.sse > out.sse * 1.05 + f.area * 0.3) continue;
    out = { ...out, ...f, count: out.count, from: out.from + '+整体' };
    break;
  }
  return out;
}
