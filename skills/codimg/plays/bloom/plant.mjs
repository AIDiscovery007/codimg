// 看懂画里的草木：处处往哪长，哪里是草和叶，花大概在哪（边由 bunch.mjs 去抠）
import fs from 'node:fs';
import { blur, toFeat } from '../../scripts/lib/trace.mjs';
import { signedDistance } from '../../scripts/lib/layers.mjs';
import { islands, smear } from '../cutout.mjs';

const { codimgEdges, codimgSlant, codimgSpread } = new Function(fs.readFileSync(new URL('../flow.js', import.meta.url), 'utf8') + ';return{codimgEdges,codimgSlant,codimgSpread}')();
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

/** 看一遍画。lab 是颜色，sd 是四周颜色有多花，edge 是颜色变得多快，(ux, uy) 是走向（倍角），sure 是走向信几成。U 是边长的千分之一 */
export function look({ w, h, rgba }) {
  const U = Math.sqrt(w * h) / 1000;
  const N = w * h;
  const fine = [0, 1, 2].map((c) => blur(Float32Array.from({ length: N }, (_, i) => rgba[i * 4 + c]), w, h, 0.9 * U)); // prettier-ignore
  const lab = toFeat(...fine);
  const sd = new Float32Array(N);
  const edge = new Float32Array(N);
  const r = Math.round(9 * U);
  for (const L of lab) {
    const m = smear(L, w, h, r);
    const q = smear(L.map((v) => v * v), w, h, r); // prettier-ignore
    for (let i = 0; i < N; i++) sd[i] += Math.max(0, q[i] - m[i] * m[i]);
    for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) edge[i] += (L[i + 1] - L[i - 1]) ** 2 + (L[i + w] - L[i - w]) ** 2;
  }
  for (let i = 0; i < N; i++) (sd[i] = Math.sqrt(sd[i])), (edge[i] = (Math.sqrt(edge[i]) / 2) * U);
  const T = codimgEdges(fine, w, h).map((a) => blur(a, w, h, 2.6 * U));
  const slant = codimgSlant(T, (m, s) => (m / (s + 1e-6)) ** 2 * (s / (s + 6)));
  const [ux, uy] = codimgSpread(slant, w, h, 0.03);
  // 四周平平的底（纸、墙、泥地）占几成、是什么颜色：细草画在底上，淡得只有和底比才看得出是绿的
  const flat = Float32Array.from(sd, (v) => (v < 2.6 ? 1 : 0));
  const near = Math.round(40 * U);
  const tint = (on) => [smear(on, w, h, near), ...lab.map((L) => smear(L.map((v, i) => v * on[i]), w, h, near))]; // prettier-ignore
  // 连成一大片的平底是背景：虚掉的草地、一色的草坪、天
  const [lot, lots] = islands(w, h, (i) => flat[i]);
  const vast = Float32Array.from(lot, (k) => (k && lots[k] > 12000 * U * U ? lots[k] : 0)); // 每个像素在多大的一片里
  const [ground, back] = [tint(flat), tint(vast.map((v) => (v ? 1 : 0)))];
  /** 附近的底是什么颜色，近不近。近处没有平的，就看稍远有没有一大片（叶子挤在一起，纸只从缝里露一点）。都没有就不返回 */
  const under = (i) => {
    const close = ground[0][i] > 0.12;
    const g = close ? ground : back[0][i] > 0.004 ? back : 0;
    return g && [g[1][i] / g[0][i], g[2][i] / g[0][i], g[3][i] / g[0][i], close];
  };
  /** 和背景差多少。附近没有背景就是 -1 */
  const unlike = (g, i) => Math.hypot(...lab.map((L, n) => g[n + 1][i] / g[0][i] - L[i]));
  const off = (i) => (sea[i] ? 0 : !met[i] && back[0][i] > 0.08 ? unlike(back, i) : -1);
  // 占到画的二十分之一的平底：纸、天、墙、黑幕，花瓣再大再平也到不了。被花叶隔开的一小块，颜色一样也算；黑幕上暗暗的光晕还是黑幕
  const wide = vast.map((v) => (v > 0.05 * N ? 1 : 0));
  const wall = tint(wide);
  const [sea, met] = drift(lab, edge, wide, w, h, U);
  const bin = (i) => ((lab[0][i] / 5) | 0) * 4096 + (((lab[1][i] + 40) / 5) | 0) * 64 + (((lab[2][i] + 40) / 5) | 0);
  const hues = new Map();
  for (let i = 0; i < N; i++) if (wide[i]) hues.set(bin(i), (hues.get(bin(i)) || 0) + 1);
  for (const [k, n] of hues) if (n < 0.004 * N) hues.delete(k);
  const night = [...hues.keys()].some((k) => k < 4 * 4096);
  const bare = (i) => (wall[0][i] > 0.02 && unlike(wall, i) < 6) || hues.has(bin(i)) || (night && lab[0][i] < 26);
  /** 旁边就是白纸、白墙、白的天 */
  const paper = (i) => wall[0][i] > 0.02 && wall[1][i] / wall[0][i] > 75;
  /** 漫到跟前却对不上的：一定是画在背景上的东西 */
  const drawn = (i) => met[i] && !sea[i];
  return { w, h, U, N, lab, sd, edge, ux, uy, sure: slant[2], bare, paper, under, off, drawn };
}

/** 背景从大片的地方往草缝里漫：颜色跟着慢慢变，还对得上的就是背景；隔着一根草也能跨过去，但跨不远。返回每个像素是不是背景、漫没漫到它跟前 */
function drift(lab, edge, wide, w, h, U) {
  const N = w * h;
  const sea = new Uint8Array(N);
  const [seen, far] = [new Uint8Array(N), new Uint8Array(N)];
  const as = lab.map((L) => Float32Array.from(L)); // 漫到这儿时，背景该是什么颜色
  const from = Int32Array.from(sea, (_, i) => i); // 从哪一大片漫过来的
  const most = Math.min(250, Math.round(26 * U));
  let [now, later] = [[], []];
  for (let i = 0; i < N; i++) if (wide[i]) (sea[i] = seen[i] = 1), now.push(i);
  // 对得上的先走完，再往对不上的地方跨一步
  for (let at = 0; at < now.length || later.length; ) {
    if (at === now.length) [now, later, at] = [later, [], 0];
    const i = now[at++];
    for (const n of [i - 1, i + 1, i - w, i + w]) {
      if (n < 0 || n >= N || seen[n] || Math.abs((n % w) - (i % w)) > 1) continue;
      seen[n] = 1;
      from[n] = from[i];
      if (Math.hypot(...as.map((A, c) => lab[c][n] - A[i])) < 6.5) {
        sea[n] = 1;
        const k = edge[n] < 0.7 ? 0.04 : 0; // 只在平的地方跟着变。顺着草叶软软的边走，会一点点把草也认成背景
        for (const [c, A] of as.entries()) A[n] = clamp(A[i] + k * (lab[c][n] - A[i]), lab[c][from[i]] - 9, lab[c][from[i]] + 9); // 也不能越变越远
        now.push(n);
      } else if (far[i] < most) {
        far[n] = far[i] + 1;
        for (const A of as) A[n] = A[i];
        later.push(n);
      }
    }
  }
  return [sea, seen];
}

const hueOf = (a, b) => ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;

/**
 * 哪些像素是草和叶。绿的（黄绿到蓝绿）都算；grass 圈出来的地方，不管什么颜色都算，只刨掉平平的底。still 圈里的一律不算。
 * grass、still：每像素一字节的蒙版，没有就不传。yellow：黄草也认，花还在画里、要靠它找花的时候别认，黄花瓣会混进来
 */
export function plants(V, { grass, still, yellow = true } = {}) {
  const { w, h, U, N, lab, sd, edge } = V;
  const raw = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const [L, a, b] = [lab[0][i], lab[1][i], lab[2][i]];
    const hue = hueOf(a, b);
    const c = Math.hypot(a, b);
    // 亮的黄（太阳、墙）不是黄绿；亮的蓝绿是天，暗的蓝绿是虚掉的背景和夜色
    const [least, most] = [104 + 10 * clamp((L - 40) / 35), L < 58 ? 180 + 32 * clamp((L - 36) / 14) : 212 - 24 * clamp((L - 58) / 20)];
    let on = c > 2.2 && hue > least && hue < most;
    const g = V.under(i);
    if (g) {
      const off = Math.hypot(L - g[0], a - g[1], b - g[2]);
      if (grass?.[i]) on = off > 5 || !g[3];
      else on ||= off > 5 && a < -0.5 && a - g[1] < -1.6 && hue > (c < 5 ? 95 : c < 9 && L < 82 ? 99 : least) && hue < (c < 4 && L < 60 && g[3] ? 235 : most);
    } else if (grass?.[i]) on = true;
    const off = on ? V.off(i) : -1;
    if (off >= 0 && off < 6) on = false; // 和背景一个颜色的不是叶子，花丝之间的缝也不是
    raw[i] = on && !still?.[i] ? 1 : 0;
  }
  // 黄草、发蓝的草：单看颜色认不准（太阳、墙、天）。画在背景上、又细长的才算
  const straw = Uint8Array.from(raw, (v, i) => (v || (yellow && V.drawn(i) && !still?.[i] && Math.hypot(lab[1][i], lab[2][i]) > 9 && hueOf(lab[1][i], lab[2][i]) > 64 && hueOf(lab[1][i], lab[2][i]) < 245) ? 1 : 0));
  const slim = signedDistance(Uint8Array.from(signedDistance(straw, w, h), (v) => (v > 16 * U ? 1 : 0)), w, h);
  // 一整块都没有一点绿的（飞着的绒毛、金线、头发）也不算
  const [bit, bits] = islands(w, h, (i) => straw[i] && slim[i] < -20 * U);
  const some = bits.map(() => 0);
  for (let i = 0; i < N; i++) if (raw[i]) some[bit[i]]++;
  for (let i = 0; i < N; i++) if (bit[i] && some[bit[i]] > 0.06 * bits[bit[i]]) raw[i] = 1;
  // 宽叶子有几块颜色偏了没认出来：从认出来的地方往里长，还是画在背景上的、颜色差不多的都算
  if (yellow) {
    const from = Int32Array.from(raw, (v, i) => (v ? i : -1));
    let rim = [];
    for (let i = 0; i < N; i++) if (raw[i]) rim.push(i);
    for (let r = 0; r < 24 * U && rim.length; r++) {
      const next = [];
      for (const i of rim)
        for (const n of [i - 1, i + 1, i - w, i + w]) {
          if (n < 0 || n >= N || from[n] >= 0 || Math.abs((n % w) - (i % w)) > 1 || !V.drawn(n) || still?.[n]) continue;
          if (Math.hypot(...lab.map((L) => L[n] - L[from[i]])) > 14) continue;
          from[n] = from[i];
          raw[n] = 1;
          next.push(n);
        }
      rim = next;
    }
  }
  // 叶脉、描边、高光也是叶子的：夹在当中的一起收进来
  const thick = smear(raw, w, h, Math.round(3 * U));
  const all = Uint8Array.from(raw, (v, i) => ((v || thick[i] > 0.45) && !still?.[i] ? 1 : 0));
  // 细长的都算；一大片的，里头得有东西可分：平涂的草地、虚掉的背景动了也看不出来。
  // 只看绿的里头：花丝伸进虚掉的背景里，那几道边是花的，不是草的
  const deep = signedDistance(all, w, h);
  const core = signedDistance(Uint8Array.from(deep, (v) => (v > 12 * U ? 1 : 0)), w, h); // prettier-ignore
  const inner = Float32Array.from(signedDistance(raw, w, h), (v) => (v > 2.5 * U ? 1 : 0));
  const near = smear(inner, w, h, Math.round(11 * U));
  const busy = smear(inner.map((v, i) => (v && edge[i] > 1.1 ? 1 : 0)), w, h, Math.round(11 * U)); // prettier-ignore
  const on = all.map((v, i) => (v && (core[i] < -13 * U || busy[i] > 0.07 * near[i]) ? 1 : 0));
  // 一小块碎渣不算；黑里只透一点点绿的（动物的黑毛、墨线）也不算，除非是用户圈的
  const [id, size] = islands(w, h, (i) => on[i]);
  const [green, rich] = [0, 1].map(() => new Float32Array(size.length));
  for (let i = 0; i < N; i++) if (id[i]) (green[id[i]] += grass?.[i] ? 9 : -lab[1][i]), (rich[id[i]] += Math.hypot(lab[1][i], lab[2][i]));
  const dull = green.map((g, k) => (g < 1.9 * size[k] && rich[k] < 3.9 * size[k] ? 1 : 0));
  return on.map((v, i) => (v && size[id[i]] > 90 * U * U && !dull[id[i]] ? 1 : 0));
}

/** 自己找花：颜色跳出来、一团一团、挨着草叶或者长在茎上的。返回 [x, y, r]，从大到小 */
export function spot(V, plant, { still } = {}) {
  const { w, h, U, N, lab, bare, paper } = V;
  const [vivid, white] = [0, 1].map(() => new Uint8Array(N));
  for (let i = 0; i < N; i++) {
    if (plant[i] || still?.[i] || bare(i)) continue;
    const [L, a, b] = [lab[0][i], lab[1][i], lab[2][i]];
    const [c, hue] = [Math.hypot(a, b), hueOf(a, b)];
    const earth = hue > 20 && hue < 78 && c < 9; // 泥土、木头、皮肤
    const leafy = hue > 110 && hue < 215;
    vivid[i] = c > 6 && !earth && !leafy ? 1 : 0;
    white[i] = L > 84 && c < 8 && !(c > 1.2 && leafy) && !paper(i) ? 1 : 0; // 叶子上晒白了的反光还带着一点绿；纸上的白说不清是花还是留白
  }
  const reach = [6, 13].map((v) => Math.round(v * U));
  const found = [vivid, white].flatMap((raw, pale) => {
    // 花瓣之间隔着勾线：先胀开连上，再缩回来
    const out = signedDistance(Uint8Array.from(smear(raw, w, h, Math.round(1.6 * U)), (v) => (v > 0.5 ? 1 : 0)), w, h); // prettier-ignore
    const back = signedDistance(Uint8Array.from(out, (v, i) => (v > -4.5 * U && !plant[i] ? 1 : 0)), w, h); // prettier-ignore
    const on = Uint8Array.from(back, (v) => (v > 3.5 * U ? 1 : 0));
    // 花心、暗部是空的：四面都围住了的小洞补上
    const [gap, much] = islands(w, h, (i) => !on[i]);
    const open = new Uint8Array(much.length);
    for (let x = 0; x < w; x++) open[gap[x]] = open[gap[N - 1 - x]] = 1;
    for (let y = 0; y < h; y++) open[gap[y * w]] = open[gap[y * w + w - 1]] = 1;
    for (let i = 0; i < N; i++) if (!on[i] && !open[gap[i]] && much[gap[i]] < 9000 * U * U) on[i] = 1;
    const deep = signedDistance(on, w, h);
    const [id, top] = lumps(on, deep, w, h);
    const all = top.map((top) => ({ top, n: 0, x: 0, y: 0, xx: 0, yy: 0, xy: 0, rim: 0, leafy: 0 }));
    for (let i = 0; i < N; i++) {
      if (!id[i]) continue;
      const [x, y, o] = [i % w, (i / w) | 0, all[id[i]]];
      o.n++, (o.x += x), (o.y += y), (o.xx += x * x), (o.yy += y * y), (o.xy += x * y);
    }
    for (let i = 0; i < N; i++) {
      if (!id[i] || deep[i] > 1.5) continue;
      const [x, y, o] = [i % w, (i / w) | 0, all[id[i]]];
      for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const next = reach.map((r) => [x + u * r, y + v * r]).filter(([X, Y]) => X >= 0 && Y >= 0 && X < w && Y < h).map(([X, Y]) => Y * w + X); // prettier-ignore
        if (!next.length || next.some((j) => on[j])) continue;
        // 外头是空荡荡的底，不算挨着什么：花常常画在纸上、拍在黑的前头，只有茎连着
        const leaf = next.some((j) => plant[j]);
        if (!leaf && next.every(bare)) continue;
        o.rim++;
        o.leafy += leaf;
      }
    }
    return all.filter((o) => {
      if (o.n < Math.PI * (9 * U) ** 2 || o.top < 6 * U || o.top > 260 * U) return false;
      const [x, y] = [o.x / o.n, o.y / o.n];
      const [p, q, r] = [o.xx / o.n - x * x, o.yy / o.n - y * y, o.xy / o.n - x * y];
      const t = Math.sqrt(((p - q) / 2) ** 2 + r * r);
      const slim = Math.sqrt(((p + q) / 2 + t) / Math.max(1, (p + q) / 2 - t));
      Object.assign(o, { at: [x, y, 1.28 * Math.sqrt(o.n / Math.PI) + 2 * U], slim, pale });
      return slim < 2.6 && o.leafy > 12 * U && o.leafy > o.rim * (pale ? 0.6 : 0.5);
    });
  });
  // 白花的黄心、红花上的反光各认了一回：落在大的里头的不要
  const list = [];
  for (const { at } of found.sort((a, b) => b.at[2] - a.at[2])) if (list.every((p) => Math.hypot(p[0] - at[0], p[1] - at[1]) > p[2])) list.push(at);
  return list;
}

/** 粘在一起的几朵从腰细的地方分开：从最厚处往外长，两团碰上时，腰有小的那团八成粗就还是一朵。返回每个像素是第几团、各团最厚多少 */
function lumps(on, deep, w, h) {
  const id = new Int32Array(w * h);
  const bits = [{ top: 0, up: 0 }];
  const find = (k) => {
    while (bits[k].up !== k) k = bits[k].up = bits[bits[k].up].up;
    return k;
  };
  const rows = [];
  for (let i = 0; i < on.length; i++) if (on[i]) (rows[Math.max(0, Math.round(deep[i] * 2))] ||= []).push(i);
  for (let d = rows.length - 1; d >= 0; d--)
    for (const i of rows[d] || []) {
      const x = i % w;
      const near = new Set();
      for (const j of [x && i - 1, x < w - 1 && i + 1, i - w, i + w, x && i - w - 1, x < w - 1 && i - w + 1, x && i + w - 1, x < w - 1 && i + w + 1]) if (j > 0 && j < on.length && id[j]) near.add(find(id[j]));
      if (!near.size) {
        bits.push({ top: deep[i], up: bits.length });
        id[i] = bits.length - 1;
        continue;
      }
      const [a, ...more] = [...near].sort((p, q) => bits[q].top - bits[p].top);
      id[i] = a;
      for (const b of more) if (deep[i] > 0.8 * bits[b].top && bits[b].top > 0.3 * bits[a].top) bits[b].up = a;
    }
  for (let i = 0; i < on.length; i++) if (id[i]) id[i] = find(id[i]);
  return [id, bits.map((b) => b.top)];
}
