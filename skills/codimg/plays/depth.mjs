// 看画里哪近哪远、哪里朝上。用的是 Depth Anything V2 Small（Depth Anything 团队，Apache-2.0，许可证在 depth-LICENSE），两千五百万个参数，
// 权重取整压小了放在 depth.bin，费时的几段循环在 depth.wasm（源码 depth.c），这里把它们串起来。不联网，三五秒一张
import fs from 'node:fs';
import zlib from 'node:zlib';

const file = (f) => fs.readFileSync(new URL(f, import.meta.url));
const pad = (n) => (n + 7) & ~7;

/** 权重：四字节头长、目录（JSON：名字 → [形状, 位置]；取整过的多两样：几个步长、整数在哪，一个步长管一行）、数据 */
let store;
function weights() {
  if (store) return store;
  const raw = zlib.inflateSync(file('./depth.bin'));
  const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length);
  const base = 4 + new DataView(buf).getUint32(0, true);
  const list = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, base - 4)));
  const tensor = (k) => {
    const [shape, at, rows, codes] = list[k];
    const n = shape.reduce((a, b) => a * b, 1);
    if (!rows) return new Float32Array(buf, base + at, n).slice();
    const [step, z, out] = [new Float32Array(buf, base + at, rows), new Int8Array(buf, base + codes, n), new Float32Array(n)];
    for (let i = 0, r = 0; r < rows; r++) for (const end = i + n / rows; i < end; i++) out[i] = z[i] * step[r];
    return out;
  };
  return (store = { tensor, has: (k) => k in list, kernels: new WebAssembly.Module(file('./depth.wasm')) });
}

/** 跑一遍网络。px 是减过平均、除过标准差的三个通道，W、H 是 14 的倍数。返回每个像素多近，越大越近 */
function network(px, W, H) {
  const { tensor, has, kernels } = weights();
  const memory = new WebAssembly.Memory({ initial: 256, maximum: 32768 });
  const K = new WebAssembly.Instance(kernels, { env: { memory } }).exports;
  // 内存从低往高要，scope 里新要的出来就还掉。最前面 1 MB 是 C 的栈
  let top = 1 << 20;
  const room = (n) => {
    const p = top;
    top = (top + n * 4 + 63) & ~63;
    if (top > memory.buffer.byteLength) memory.grow(Math.ceil((top - memory.buffer.byteLength) / 65536) + 64);
    return p;
  };
  const scope = (f) => {
    const was = top;
    f();
    top = was;
  };
  const F = (p, n) => new Float32Array(memory.buffer, p, n);
  const save = (a) => {
    const p = room(a.length);
    F(p, a.length).set(a);
    return p;
  };
  const put = (k) => save(tensor(k));
  /** y（n 行 m 列）= x（n 行 k 列）× 权重 + 偏置 */
  const linear = (name, n, k, m, x, y) =>
    scope(() => {
      const p = room(k * pad(m));
      K.pack(k, m, put(name + '.weight'), k, 1, p);
      K.mul(n, k, m, x, k, p, y, m);
      if (has(name + '.bias')) K.lift(n, m, y, put(name + '.bias'));
    });

  /* ── 切成 14×14 的小块，一块变成一行 384 个数，加上它在哪。最前面多一行，管整张图 ── */
  const C = 384;
  const [h, w] = [H / 14, W / 14];
  const N = h * w + 1;
  const x = room(N * C);
  scope(() => {
    const p = room((N - 1) * 588);
    const a = F(p, (N - 1) * 588);
    for (let c = 0; c < 3; c++) for (let y = 0; y < H; y++) for (let X = 0; X < W; X++) a[(Math.floor(y / 14) * w + Math.floor(X / 14)) * 588 + c * 196 + (y % 14) * 14 + (X % 14)] = px[(c * H + y) * W + X];
    linear('backbone.embeddings.patch_embeddings.projection', N - 1, 588, C, p, x + C * 4);
  });
  {
    const [place, whole] = [tensor('backbone.embeddings.position_embeddings'), tensor('backbone.embeddings.cls_token')];
    const o = F(x, N * C);
    for (let c = 0; c < C; c++) o[c] = whole[c] + place[c];
    // 位置是按 37×37 格学的，双三次插到现在的格数
    const cubic = (n) =>
      Array.from({ length: n }, (_, i) => {
        const s = ((i + 0.5) * 37) / n - 0.5;
        const f = Math.floor(s);
        return [-1, 0, 1, 2].map((k) => {
          const d = Math.abs(s - f - k);
          return [clamp(f + k, 0, 36), d <= 1 ? (1.25 * d - 2.25) * d * d + 1 : ((-0.75 * d + 3.75) * d - 6) * d + 3];
        });
      });
    const [rows, cols] = [cubic(h), cubic(w)];
    rows.forEach((row, y) => cols.forEach((col, X) => {
      const d = (y * w + X + 1) * C;
      for (const [v, a] of row) for (const [u, b] of col) for (let c = 0, s = (v * 37 + u + 1) * C; c < C; c++) o[d + c] += a * b * place[s + c]; // prettier-ignore
    }));
  }

  /* ── 十二层：每一块先看看别的块，再各自想一想。第 3、6、9、12 层看到的留下来 ── */
  const seen = [];
  for (let l = 0; l < 12; l++)
    scope(() => {
      const L = `backbone.encoder.layer.${l}.`;
      const D = C / 6;
      const [a, q, k, v, o] = Array.from({ length: 5 }, () => room(N * C));
      K.norm(N, C, x, put(L + 'norm1.weight'), put(L + 'norm1.bias'), a);
      linear(L + 'attention.q_proj', N, C, C, a, q);
      linear(L + 'attention.k_proj', N, C, C, a, k);
      linear(L + 'attention.v_proj', N, C, C, a, v);
      const R = pad(N);
      const [s, P, Q] = [room(N * R), room(D * R), room(N * D)];
      for (let at = 0; at < C * 4; at += D * 4) {
        K.pack(D, N, k + at, C, 1, P);
        K.mul(N, D, N, q + at, C, P, s, R);
        K.softmax(N, N, s, R, 1 / Math.sqrt(D));
        K.pack(N, D, v + at, C, 0, Q);
        K.mul(N, N, D, s, R, Q, o + at, C);
      }
      linear(L + 'attention.o_proj', N, C, C, o, a);
      K.grow(N, C, x, a, put(L + 'layer_scale1.lambda1'));
      const f = room(N * C * 4);
      K.norm(N, C, x, put(L + 'norm2.weight'), put(L + 'norm2.bias'), a);
      linear(L + 'mlp.fc1', N, C, C * 4, a, f);
      K.gelu(N * C * 4, f);
      linear(L + 'mlp.fc2', N, C * 4, C, f, a);
      K.grow(N, C, x, a, put(L + 'layer_scale2.lambda1'));
      if (l % 3 < 2) return;
      K.norm(N, C, x, put('backbone.layernorm.weight'), put('backbone.layernorm.bias'), a);
      seen.push(F(a, N * C).slice(C));
    });
  top = x;

  /* ── 四层看到的，从粗到细叠回一张图。图是 { p, h, w, c }，按 行、列、通道 存 ── */
  const image = (h, w, c) => ({ p: room(h * w * c), h, w, c });
  const each = (name, a, c) => {
    const o = image(a.h, a.w, c);
    linear(name, a.h * a.w, a.c, c, a.p, o.p);
    return o;
  };
  const conv = (name, a, m, step = 1) => {
    const o = image(Math.ceil(a.h / step), Math.ceil(a.w / step), m);
    const [w, n] = [tensor(name + '.weight'), 9 * a.c];
    const turned = new Float32Array(m * n);
    for (let i = 0; i < m; i++) for (let c = 0; c < a.c; c++) for (let k = 0; k < 9; k++) turned[i * n + k * a.c + c] = w[(i * a.c + c) * 9 + k];
    scope(() => {
      const [p, row] = [room(n * pad(m)), room(o.w * n)];
      K.pack(n, m, save(turned), n, 1, p);
      for (let y = 0; y < o.h; y++) {
        K.around(a.p, a.h, a.w, a.c, y, step, o.w, row);
        K.mul(o.w, n, m, row, n, p, o.p + y * o.w * m * 4, m);
      }
      if (has(name + '.bias')) K.lift(o.h * o.w, m, o.p, put(name + '.bias'));
    });
    return o;
  };
  /** 一格摊成 f×f 格 */
  const spread = (name, a, f) => {
    const o = image(a.h * f, a.w * f, a.c);
    const [w, m] = [tensor(name + '.weight'), a.c * f * f];
    const turned = new Float32Array(a.c * m);
    for (let i = 0; i < a.c; i++) for (let c = 0; c < a.c; c++) for (let k = 0; k < f * f; k++) turned[i * m + k * a.c + c] = w[(i * a.c + c) * f * f + k];
    scope(() => {
      const n = a.h * a.w;
      const [p, t] = [room(a.c * pad(m)), room(n * m)];
      K.pack(a.c, m, save(turned), m, 0, p);
      K.mul(n, a.c, m, a.p, a.c, p, t, m);
      const [s, d] = [F(t, n * m), F(o.p, o.h * o.w * a.c)];
      for (let y = 0; y < o.h; y++)
        for (let X = 0; X < o.w; X++) {
          const at = (Math.floor(y / f) * a.w + Math.floor(X / f)) * m + ((y % f) * f + (X % f)) * a.c;
          d.set(s.subarray(at, at + a.c), (y * o.w + X) * a.c);
        }
      K.lift(o.h * o.w, a.c, o.p, put(name + '.bias'));
    });
    return o;
  };
  const zoom = (a, h, w) => {
    const o = image(h, w, a.c);
    K.zoom(a.p, a.h, a.w, a.c, h, w, o.p);
    return o;
  };
  const residual = (name, a) => {
    const [o, n] = [image(a.h, a.w, a.c), a.h * a.w * a.c];
    scope(() => {
      const t = image(a.h, a.w, a.c);
      K.relu(n, a.p, t.p);
      const u = conv(name + '.convolution1', t, a.c);
      K.relu(n, u.p, u.p);
      const r = conv(name + '.convolution2', u, a.c);
      F(o.p, n).set(F(r.p, n));
      K.plus(n, a.p, o.p);
    });
    return o;
  };
  const levels = seen.map((a, i) => {
    const name = `neck.reassemble_stage.layers.${i}`;
    let y = each(name + '.projection', { p: save(a), h, w, c: C }, [48, 96, 192, 384][i]);
    if (i < 2) y = spread(name + '.resize', y, i ? 2 : 4);
    if (i === 3) y = conv(name + '.resize', y, 384, 2);
    return conv(`neck.convs.${i}`, y, 64);
  });
  let y = levels[3];
  for (let i = 0; i < 4; i++) {
    const name = `neck.fusion_stage.layers.${i}.`;
    if (i) K.plus(y.h * y.w * 64, residual(name + 'residual_layer1', levels[3 - i]).p, y.p);
    y = residual(name + 'residual_layer2', y);
    const next = levels[2 - i] || { h: y.h * 2, w: y.w * 2 };
    y = each(name + 'projection', zoom(y, next.h, next.w), 64);
  }
  y = conv('head.conv2', zoom(conv('head.conv1', y, 32), H, W), 32);
  K.relu(H * W * 32, y.p, y.p);
  return F(each('head.conv3', y, 1).p, H * W).map((v) => Math.max(0, v));
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
/** 面积平均缩放（放大时双线性）。n 个通道，at(i, c) 取第 i 个像素的第 c 个通道，返回的一个通道接着一个通道 */
function fit(at, w, h, W, H, n) {
  const axis = (n, N) =>
    Array.from({ length: N }, (_, X) => {
      const k = n / N;
      const r = Math.max(1, k) / 2;
      const c = (X + 0.5) * k;
      const list = [];
      let t = 0;
      for (let i = Math.floor(c - r - 0.5); i <= Math.ceil(c + r); i++) {
        const q = k > 1 ? Math.min(i + 1, c + r) - Math.max(i, c - r) : 1 - Math.abs(i + 0.5 - c);
        if (q <= 1e-6) continue;
        list.push([clamp(i, 0, n - 1), q]);
        t += q;
      }
      return list.map(([i, q]) => [i, q / t]);
    });
  const [cols, rows] = [axis(w, W), axis(h, H)];
  const mid = new Float32Array(n * W * h);
  const out = new Float32Array(n * W * H);
  for (let c = 0; c < n; c++) {
    for (let y = 0; y < h; y++) for (let X = 0; X < W; X++) for (const [i, q] of cols[X]) mid[(c * h + y) * W + X] += at(y * w + i, c) * q;
    for (let Y = 0; Y < H; Y++) for (const [i, q] of rows[Y]) for (let X = 0; X < W; X++) out[(c * H + Y) * W + X] += mid[(c * h + i) * W + X] * q;
  }
  return out;
}

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];
const SEE = 518; // 给网络看多大的图，长边多少像素；是 14 的倍数
const GRID = 320; // 结果的格子，长边多少格

/**
 * 一张画 { w, h, rgba } 里的远近。返回 { w, h, near, up }，一格一个数：
 * near 多近（最近是 1，天边是 0），up 这块面多朝上（-1..1），side 往哪边歪（-1..1，正数是右边低）
 */
export function look({ w, h, rgba }) {
  const k = SEE / Math.max(w, h);
  const [W, H] = [w, h].map((v) => Math.max(4, Math.round((v * k) / 14)) * 14);
  const d = network(fit((i, c) => (rgba[i * 4 + c] / 255 - MEAN[c]) / STD[c], w, h, W, H, 3), W, H);
  const most = d.reduce((a, b) => Math.max(a, b), 1e-6);
  const g = GRID / Math.max(w, h);
  const [gw, gh] = [Math.max(1, Math.round(w * g)), Math.max(1, Math.round(h * g))];
  const near = fit((i) => d[i] / most, W, H, gw, gh, 1);
  return { w: gw, h: gh, near, ...faces(near, gw, gh) };
}

/** 从远近算出每一格有多朝上、往哪边歪 */
function faces(near, w, h) {
  const n = w * h;
  const at = (a, x, y) => a[clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)];
  // 先抹平小疙瘩，跨过边界的不抹
  const calm = new Float32Array(n);
  const R = 4;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const d = near[y * w + x];
      let [s, t] = [0, 0];
      for (let v = -R; v <= R; v++)
        for (let u = -R; u <= R; u++) {
          if (u * u + v * v > R * R) continue;
          const e = at(near, x + u, y + v);
          const q = Math.exp(-(u * u + v * v) / 18 - (e - d) ** 2 / 0.0018);
          s += e * q;
          t += q;
        }
      calm[y * w + x] = s / t;
    }
  // 坡度。断开的地方（两样东西的交界）不算，用旁边的补
  const [sx, sy, ok] = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  const [side, edge] = [[1, 4, 6, 4, 1], [-1, -2, 0, 2, 1]];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let [a, b] = [0, 0];
      for (let v = 0; v < 5; v++)
        for (let u = 0; u < 5; u++) {
          const e = at(calm, x + u - 2, y + v - 2);
          a += e * edge[u] * side[v];
          b += e * side[u] * edge[v];
        }
      const i = y * w + x;
      // 人贴着地看，地面本来就收得很快；上下十来格一路都这么陡的是地，不是断开
      const [top, low] = [Math.max(0, y - 6), Math.min(h - 1, y + 6)];
      const ramp = calm[low * w + x] - calm[top * w + x] > (0.7 * (low - top) * b) / 128 && b > 4 * Math.abs(a);
      if (Math.hypot(a, b) / 128 >= 0.027 && !ramp) continue;
      [sx[i], sy[i], ok[i]] = [a / 128, b / 128, 1];
    }
  const wide = (a) => {
    const mid = new Float32Array(n);
    const out = new Float32Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let u = -3; u <= 3; u++) mid[y * w + x] += at(a, x + u, y) / 7;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let v = -3; v <= 3; v++) out[y * w + x] += at(mid, x, y + v) / 7;
    return out;
  };
  const [gx, gy, full] = [sx, sy, ok].map(wide);
  const f = 1.1 * Math.max(w, h); // 当作普通镜头拍的，视角四十多度
  const [up, tip] = [new Float32Array(n), new Float32Array(n)];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const [a, b] = [gx[i] / Math.max(full[i], 1e-3), gy[i] / Math.max(full[i], 1e-3)];
      const [nx, ny, nz] = [f * a, f * b, calm[i] - (x - w / 2) * a - (y - h / 2) * b + 0.02];
      if (calm[i] >= 0.012) [up[i], tip[i]] = [ny, -nx].map((v) => v / Math.sqrt(nx * nx + ny * ny + nz * nz + 1e-9));
    }
  return { up, side: tip };
}
