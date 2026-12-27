// 看懂一张画：哪儿是地面、哪儿站着东西、主角和脸在哪。几个玩法共用，做网页的时候算好；远近和朝向来自 depth.mjs。
// 长度以画的长边为 1，y 往下
import fs from 'node:fs';

const eyes = new Function(fs.readFileSync(new URL('./focus.js', import.meta.url), 'utf8') + ';return codimgEyes')();
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const mix = (a, b, t) => a + (b - a) * t;
export const soft = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** 站在近处的东西，边上会把后面那块墙、那片天的朝向带歪一圈，打上光就像给它描了一道黑边。
    那一圈改用再远一点、和它一样远的地方的朝向 */
export function skirt({ w, h, near, up, side }) {
  const R = 9;
  const n = w * h;
  /** 横着竖着各走一遍，取 R 格以内最大的 */
  const most = (a) => {
    const [mid, out] = [new Float32Array(n), new Float32Array(n)];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let u = Math.max(0, x - R); u <= Math.min(w - 1, x + R); u++) mid[y * w + x] = Math.max(mid[y * w + x], a[y * w + u]);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let v = Math.max(0, y - R); v <= Math.min(h - 1, y + R); v++) out[y * w + x] = Math.max(out[y * w + x], mid[v * w + x]);
    return out;
  };
  const top = most(near);
  const hem = near.map((z, i) => (top[i] - z > 0.1 + 0.25 * z ? 1 : 0));
  const [u2, s2] = [up.slice(), side.slice()];
  for (let i = 0; i < n; i++) {
    if (!hem[i]) continue;
    const [x, y, z] = [i % w, (i / w) | 0, near[i]];
    let [a, b, t] = [0, 0, 1e-6];
    for (let v = Math.max(0, y - 14); v <= Math.min(h - 1, y + 14); v++)
      for (let u = Math.max(0, x - 14); u <= Math.min(w - 1, x + 14); u++) {
        const j = v * w + u;
        if (hem[j] || Math.abs(near[j] - z) > 0.05 + 0.3 * z) continue;
        const q = 1 / (4 + (u - x) ** 2 + (v - y) ** 2);
        a += up[j] * q;
        b += side[j] * q;
        t += q;
      }
    const k = Math.min(1, t * 6); // 四周没几格能借的，就留着原来的
    u2[i] += (a / t - up[i]) * k;
    s2[i] += (b / t - side[i]) * k;
  }
  return { w, h, near, up: u2, side: s2 };
}

/** 站在地上的东西，从脚到头和它踩着的地一样近。看远近的模型常把人看得比脚下的地面远，不改，该在他身后的闪电、喷漆就会从他面前过，把脸盖住。
    远近连成一片的算同一样东西；占了小半张画的是墙、是山，不动它；几乎处处朝上（flat）的是高出来的一块地，沙丘、台子，还给 ground。
    返回改过的远近 near，和哪儿是站着的东西 body：上半身 1，往下减到 0.35，身后的东西不能从它面前过 */
function stand({ w, h, near }, ground, flat) {
  const G = w * h;
  const out = near.slice();
  const body = new Float32Array(G);
  const seen = new Uint8Array(G);
  const around = (i) => [i % w ? i - 1 : i, i % w < w - 1 ? i + 1 : i, i >= w ? i - w : i, i + w < G ? i + w : i].filter((j) => ground[j] <= 0.5);
  for (let s = 0; s < G; s++) {
    if (seen[s] || ground[s] > 0.5) continue;
    const it = [s];
    const floor = []; // 它踩着的地有多近
    seen[s] = 1;
    for (let k = 0; k < it.length; k++) {
      const i = it[k];
      if (i + w < G && ground[i + w] > 0.5) floor.push(near[i + w]);
      for (const j of around(i)) if (!seen[j] && Math.abs(near[i] - near[j]) < 0.03) seen[j] = it.push(j) && 1;
    }
    if (floor.length < 2 || it.length > G * 0.3) continue;
    if (it.filter((i) => flat[i] > 0.5).length > it.length * 0.8) {
      for (const i of it) ground[i] = flat[i];
      continue;
    }
    const z = floor.sort((a, b) => a - b)[Math.floor(floor.length * 0.8)] + 0.05; // 多近一点点：劈在他脚边的，干脆算在他身后
    // 边上那一两格是它和背景揉在一起的，也算它的
    for (let r = 0, k = 0; r < 2; r++)
      for (const n = it.length; k < n; k++)
        for (const j of around(it[k])) if (near[j] < near[it[k]] && near[j] > near[it[k]] * 0.55) it.push(j);
    const row = (i) => Math.floor(i / w);
    const top = it.reduce((t, i) => Math.min(t, row(i)), h);
    const tall = it.reduce((t, i) => Math.max(t, row(i)), 0) - top + 1;
    for (const i of it) {
      out[i] = Math.max(near[i], z);
      if (tall > h * 0.06) body[i] = soft(0.25, 0.45, z) * mix(1, 0.35, soft(0.4, 0.75, (row(i) - top) / tall));
    }
  }
  // 和背景分不清边的（靠着墙的、只画了半身的），比四周近出一截的地方也算
  const R = Math.round(Math.max(w, h) * 0.1);
  const [mid, low] = [new Float32Array(G).fill(9), new Float32Array(G).fill(9)]; // 四周 R 格以内最远的：横着找一遍，再竖着找一遍
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let u = Math.max(0, x - R); u <= Math.min(w - 1, x + R); u += 2) mid[y * w + x] = Math.min(mid[y * w + x], near[y * w + u]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let v = Math.max(0, y - R); v <= Math.min(h - 1, y + R); v += 2) low[y * w + x] = Math.min(low[y * w + x], mid[v * w + x]);
  for (let i = 0; i < G; i++) body[i] = Math.max(body[i], 0.65 * soft(0.1, 0.2, near[i] - low[i]) * soft(0.15, 0.35, near[i]) * (1 - ground[i]));
  return { near: out, body };
}

/** 看懂一张画。im 是它的像素，M 是看出来的远近和朝向，bg 是透明的地方垫什么颜色 */
export function read(im, M, bg) {
  const { w, h, up, side } = M;
  const G = w * h;
  const [aw, ah] = [im.w, im.h].map((v) => v / Math.max(im.w, im.h));
  // 缩成和远近一样大的一张小图
  const hue = new Float32Array(G * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [x0, y0] = [Math.floor((x * im.w) / w), Math.floor((y * im.h) / h)];
      const [x1, y1] = [Math.max(x0 + 1, Math.floor(((x + 1) * im.w) / w)), Math.max(y0 + 1, Math.floor(((y + 1) * im.h) / h))];
      for (let v = y0; v < y1; v++)
        for (let u = x0; u < x1; u++) {
          const [k, a] = [(v * im.w + u) * 4, im.rgba[(v * im.w + u) * 4 + 3] / 255];
          for (let c = 0; c < 3; c++) hue[(y * w + x) * 3 + c] += mix(bg[c], im.rgba[k + c] / 255, a) / (x1 - x0) / (y1 - y0);
        }
    }
  let [lum, sat] = [0, 0];
  for (let i = 0; i < G; i++) {
    const [r, g, b] = hue.subarray(i * 3, i * 3 + 3);
    lum += (r * 0.3 + g * 0.59 + b * 0.11) / G;
    sat += (Math.max(r, g, b) - Math.min(r, g, b)) / G;
  }

  // 哪儿是地面、水面：朝上，而且从这儿往下一路都朝上，直到画边。地面越往上越远，同一行里近出一截的是站在上面的东西
  const floor = new Float32Array(G);
  for (let x = 0; x < w; x++)
    for (let y = h - 1, n = 0; y >= 0; y--) {
      const f = soft(0.2, 0.6, up[y * w + x]);
      n += f;
      floor[y * w + x] = f * soft(0.6, 0.85, n / (h - y));
    }
  const flat = floor.slice();
  for (let y = h - 1, far = 9; y >= 0; y--) {
    const row = [];
    for (let i = y * w; i < y * w + w; i++) if (floor[i] > 0.5) row.push(M.near[i]);
    if (row.length > w * 0.04) far = Math.min(far, row.sort((a, b) => a - b)[Math.floor(row.length * 0.35)]);
    for (let i = y * w; i < y * w + w; i++) floor[i] *= soft(0.18, 0.09, M.near[i] - far);
  }
  // 只有一点点的，或者大半不是平躺着的，那是贴着画边的肩膀、衣服、桌角，这张画里没有地面
  const lie = up.filter((_, i) => floor[i] > 0.5).sort();
  const some = soft(0.04, 0.1, lie.length / G) * soft(0.82, 0.9, lie[lie.length >> 1] || 0);
  const ground = floor.map((v) => v * some);
  const { near, body: stands } = stand(M, ground, flat.map((v) => v * some));

  // 主角在哪儿：轮廓密的地方、站在近处的东西，闪电别盖住。粗格子里平均一下，再抹匀
  const GR = 44;
  const [mw, mh] = [Math.ceil(aw * GR), Math.ceil(ah * GR)];
  const cell = (x, y) => clamp((y * GR) | 0, 0, mh - 1) * mw + clamp((x * GR) | 0, 0, mw - 1);
  const chart = (f) => {
    const [m, k] = [new Float32Array(mw * mh), new Float32Array(mw * mh)];
    for (let i = 0; i < G; i++) {
      const j = cell((((i % w) + 0.5) / w) * aw, ((((i / w) | 0) + 0.5) / h) * ah);
      m[j] += f(i);
      k[j]++;
    }
    return m.map((_, i) => {
      let [t, n] = [0, 0];
      for (let v = -2; v <= 2; v++)
        for (let u = -2; u <= 2; u++) {
          const [x, y] = [(i % mw) + u, ((i / mw) | 0) + v];
          if (x < 0 || y < 0 || x >= mw || y >= mh) continue;
          const q = 1 / (1 + u * u + v * v);
          t += (q * m[y * mw + x]) / Math.max(1, k[y * mw + x]);
          n += q;
        }
      return t / n;
    });
  };
  const jump = (i, j) => Math.max(...[0, 1, 2].map((c) => Math.abs(hue[i * 3 + c] - hue[j * 3 + c])));
  // 远处再热闹（窗外的城、一片树）也是背景，盖住一点不要紧。地面也在近处，可不是主角
  const busy = chart((i) => Math.min(0.3, jump(i, i % w ? i - 1 : i) + jump(i, i >= w ? i - w : i)) * mix(0.2, 1, soft(0.18, 0.55, near[i])));
  const body = chart((i) => soft(0.5, 0.8, near[i]) * (1 - floor[i]));
  const most = busy.slice().sort()[Math.floor(busy.length * 0.93)] || 1;
  const star = busy.map((v, i) => Math.min(1, Math.max(v / most, body[i] * 0.85)));
  // 脸最要紧：找得到眼睛的，四周一圈都算主角里的主角
  const px = new Uint8Array(G * 4).fill(255);
  for (let i = 0; i < G; i++) for (let c = 0; c < 3; c++) px[i * 4 + c] = hue[i * 3 + c] * 255;
  const face = eyes({ px, w, h });
  for (const [x, y] of face.at)
    for (let j = 0; j < mw * mh; j++) {
      const r = Math.hypot(((j % mw) + 0.5) / GR - x * aw, (((j / mw) | 0) + 0.5) / GR - y * ah);
      star[j] += 1.5 * soft(0.16, 0.05, r) * Math.min(1, face.p);
    }

  const at = (a) => (x, y) => a[clamp(((y / ah) * h) | 0, 0, h - 1) * w + clamp(((x / aw) * w) | 0, 0, w - 1)];
  return { aw, ah, w, h, hue, lum, sat, near, up, ground, face, nearAt: at(near), upAt: at(up), sideAt: at(side), groundAt: at(ground), bodyAt: at(stands), starAt: (x, y) => star[cell(x, y)] };
}
