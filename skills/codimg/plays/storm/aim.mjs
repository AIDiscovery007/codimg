// 霹雳：看着画挑闪电劈在哪、从天边哪儿下来、折成什么样。做网页的时候就挑好，在哪儿打开都一样，检查图上看到的就是别人看到的。
// 长度以画的长边为 1，y 往下
import fs from 'node:fs';
import { clamp, mix, soft } from '../scene.mjs';

const stormRoad = new Function(fs.readFileSync(new URL('./bolt.js', import.meta.url), 'utf8') + ';return stormRoad')();
const round = (v) => Math.round(v * 1e4) / 1e4;
/** 固定种子的随机数，和网页里的 kit.rng 一样：网页照着种子再画一遍，得出同一道闪电 */
const dice = (seed) => {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** 画里最少见的那种颜色，涂出来的闪电最跳 */
export const rarest = ({ hue }, colors) =>
  Object.entries(colors)
    .map(([name, c], i) => {
      let like = i * 0.04;
      for (let j = 0; j < hue.length; j += 9) if (Math.abs(hue[j] - c[0]) + Math.abs(hue[j + 1] - c[1]) + Math.abs(hue[j + 2] - c[2]) < 0.75) like += 9 / hue.length;
      return [like, name];
    })
    .sort((a, b) => a[0] - b[0])[0][1];

/** 挑 many 处来劈，三道一轮：最大的、中等的、远处小的，相邻的两处离得远一些。spots 是用户指定的几处，轮着劈，只替它们挑从哪儿下来、怎么折 */
export function aim(S, { wide, seed, many = 12, spots }) {
  const { aw, ah, w, h, near, face, nearAt, upAt, sideAt, groundAt, bodyAt, starAt } = S;
  const G = w * h;

  /** 从落点往天边 fx 走，背景一路近了多少，返回 [顶多近多少, 近得多快]：闪电照着它斜下来，深浅不匀的天和墙才不会把它拦腰切断。
      一步就近了一大截的是东西（屋檐、脸），照样挡住它 */
  const slope = (fx, x, y, z) => {
    const P = Array.from({ length: 48 }, (_, i) => nearAt(mix(fx, x, i / 48), (y * i) / 48) - z + 0.02);
    let k = P.findIndex((v) => v < 0.06); // 只管连着天边的那一段；半路上的东西不管，该挡就挡
    if (k < 0) k = 48;
    let [most, fast, was] = [0, 0, 0];
    while (k--) {
      if (P[k] > 0.3 && P[k] - was > 0.16) continue;
      was = P[k];
      most = Math.max(most, was);
      fast = Math.max(fast, was / (1 - k / 48));
    }
    return [most, fast];
  };
  /** 落点往下的地面近得多快：炸开的那一圈趴在地上，靠下的一半不能被眼前的地面挡掉 */
  const foot = (x, y, z) => {
    const P = [];
    for (const u of [-0.05, -0.03, 0, 0.03, 0.05]) for (const v of [0.02, 0.035, 0.05]) if (y + v < ah) P.push((nearAt(x + u, y + v) - z) / v);
    return P.length ? clamp(P.sort((a, b) => a - b)[P.length >> 1], 0, 5) : 0;
  };
  /** 闪电在路上有多近；t 是从天边到落点走了几成 */
  const deep = (z, [most, fast], t) => z + Math.min(most, fast * (1 - t));
  const middle = (x) => 1.3 - 1.2 * Math.abs(x / aw - 0.5); // 画中间的更要紧

  /** 劈在 x y（有 z 那么近），从天边哪儿下来好：斜着、路上多半看得见、别盖住主角。返回 [几分, 天边的横坐标] */
  const sky = (x, y, z) => {
    let best = [-1e9, x];
    for (let i = -4; i <= 4; i++) {
      const fx = x + i * 0.14 * y;
      if (fx < aw * 0.08 || fx > aw * 0.92) continue;
      const rise = slope(fx, x, y, z);
      let [seen, over, hid, gap] = [0, 0, 0, 0];
      for (let k = 0; k < 20; k++) {
        const t = (k + 0.5) / 20;
        const [X, Y] = [mix(fx, x, t), y * t];
        if (nearAt(X, Y) > deep(z, rise, t) + 0.04) {
          hid += 0.05;
          continue;
        }
        if (seen) gap = Math.max(gap, hid); // 钻到东西后头、又从另一头冒出来，断了多长
        hid = 0;
        seen += 0.05;
        if (k < 18) over += (starAt(X, Y) * middle(X)) / 18;
      }
      const v = -over * 3.4 - Math.max(0, gap - 0.12) * 5 - Math.max(0, 0.6 - seen) * 5 - Math.abs(seen - 0.82) - Math.abs(Math.abs(i * 0.14) - 0.36) * 0.7;
      if (v > best[0]) best = [v, fx];
    }
    return best;
  };
  /** 这条路盖住主角多少、断开多长、从站着的人面前过了多少：折来折去，会偏出直线老远，得顺着它一步步看。
      伸到人面前的枝杈剪掉就是，cut 记下是哪几根 */
  const cover = (b, S) => {
    let [t, hid, gap, n0, hit, out] = [0, 0, 0, 0, 0, false];
    const cut = [];
    S.ribs.forEach(({ pts, kind }, k) => {
      let [mine, his, face] = [0, 0, 0];
      for (let i = 1; i < pts.length; i++) {
        const [p, q] = [pts[i - 1], pts[i]];
        const n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.02);
        for (let j = 0; j < n; j++) {
          const [x, y] = [mix(p[0], q[0], j / n), mix(p[1], q[1], j / n)];
          if (y < 0 || x < 0 || x > aw || Math.hypot(x - b.x, y - b.y) < 0.05) continue;
          const z = deep(b.plane, b.rise, clamp(y / b.y));
          if (nearAt(x, y) > z + 0.04) {
            if (!kind) hid += 0.02;
            continue;
          }
          if (!kind && out) gap = Math.max(gap, hid);
          if (!kind) [hid, out] = [0, true];
          mine += starAt(x, y) * middle(x) * (kind ? 0.5 : 1);
          face = Math.max(face, starAt(x, y));
          his += (kind ? 0.01 : 0.02) * Math.max(...[-0.6, 0, 0.6].map((k) => (nearAt(x + k * b.wide, y) > z + 0.02 ? 0 : bodyAt(x + k * b.wide, y))));
          if (!kind) [n0, mine] = [n0 + 1, mine + 0.5 * soft(0.07, 0.03, Math.min(x, aw - x))]; // 贴着画边走，像一根杆子
        }
      }
      if (kind && (his > 0.004 || face > 1.1 || cut.some((c) => S.ribs[c].pts.includes(pts[0])))) return cut.push(k); // 从剪掉的那根上分出来的，一起剪
      t += mine;
      hit += his;
    });
    if (out) gap = Math.max(gap, hid); // 一路钻在东西后头，到落点才冒出来
    return { t, gap: Math.max(0, gap - 0.08), each: t / Math.max(8, n0), hit, cut };
  };
  /** 折得好不好看：一截又长又直像根杆子，一截几乎横着走像级台阶，都不像闪电。返回扣几分 */
  const dull = ({ main }) => {
    const P = main.pts.filter((_, i) => !main.pts.jog.has(i));
    const run = P.slice(1).map((q, i) => [Math.hypot(q[0] - P[i][0], q[1] - P[i][1]), Math.abs(q[1] - P[i][1])]);
    const all = run.reduce((t, [l]) => t + l, 0);
    return run.reduce((t, [l, dy]) => t + Math.max(0, l / all - 0.36) * 14 + soft(0.5, 0.3, dy / l) * (l / all) * 8, 0);
  };
  /* 光照到哪儿：画面分成小格，每一格记下朝哪边、有多近、是不是主角 */
  const N = 32;
  const cells = Array.from({ length: N * N }, (_, i) => {
    const [x, y] = [(((i % N) + 0.5) / N) * aw, ((((i / N) | 0) + 0.5) / N) * ah];
    const z = nearAt(x, y);
    const n = [sideAt(x, y), -upAt(x, y)].map((v) => v * soft(0, 0.18, z)); // 天边的朝向看不准，当它正对着我们
    const m = Math.max(1, Math.hypot(...n) * 1.03);
    const [nx, ny] = [n[0] / m, n[1] / m];
    return { x, y, z: z * 0.6, nx, ny, nz: Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)), star: starAt(x, y) * soft(0.15, 0.5, z) };
  });
  const all = cells.reduce((t, c) => t + c.star, 1e-6);
  /** 这条路照亮画面多少，和 look.js 里的 light 一个算法。返回 [照到多亮算亮, 算最亮, 主角有几成照到了]：
      亮面、最亮的一面各占多大一块是定好的，大的照得宽、小的照得窄，画里挤不挤都一样有分寸 */
  const shine = (b, way) => {
    const lamps = way.map(([x, y]) => [x, y, deep(b.by || b.plane, b.rise, clamp(y / b.y)) * 0.6 + 0.12]);
    const lit = cells.map((c) => {
      let s = 0;
      for (const [X, Y, Z] of lamps) {
        const [u, v, w] = [X - c.x, Y - c.y, Z - c.z];
        const r = u * u + v * v + w * w;
        s += Math.max(0, (u * c.nx + v * c.ny + w * c.nz) / Math.sqrt(r + 1e-6)) / (0.03 + r);
      }
      return s * 0.01;
    });
    const order = lit.slice().sort((p, q) => q - p);
    const [a, b2] = [Math.max(0.12, order[Math.floor(N * N * 0.2 * b.power)]), Math.max(0.3, order[Math.floor(N * N * 0.054 * b.power)])];
    return [a, b2, lit.reduce((t, v, i) => t + (v > a ? cells[i].star : 0), 0) / all];
  };
  const SIZE = [1.3, 1.1, 0.7]; // 轮着来：最大的、中等的、远处小的
  /** 定下一处：一道闪电劈两下，走两条路；每条都多折几遍，挑盖住主角最少的，记下它的种子。by 是落点藏在谁身后，他有多近，没有就是 0 */
  const settle = (i, [x, y, z, fx, by], tries) => {
    const b = { x: round(x), y: round(Math.max(y, 0.02)), fx: round(fx), plane: round(z), power: SIZE[i % 3] };
    b.rise = slope(b.fx, b.x, b.y, z).map(round);
    b.foot = by ? 0 : round(foot(b.x, b.y, z));
    if (by) b.by = round(by);
    b.flat = round(clamp(upAt(b.x, b.y)));
    b.wide = round(wide * b.power * clamp(Math.sqrt(b.y / 0.5), 0.4, 1.15));
    let [over, torn, gain, hit] = [0, 0, 0, 0];
    b.ways = [0, 1].map((j) => {
      let [least, best, seed1] = [1e9, null, 0];
      for (let k = 0; k < tries && least > 0.6; k++) {
        const n = seed * 977 + i * 53 + j * 31 + k * 7 + 1;
        const R = stormRoad(b, aw, dice(n));
        const c = cover(b, R);
        const bad = c.t + c.gap * 40 + dull(R) + c.hit * 200;
        if (bad < least) [least, best, seed1] = [bad, { ...R, ...c }, n];
      }
      const [lo, hi, part] = shine(b, best.way);
      over += best.each / 2;
      torn += best.gap / 2;
      hit += best.hit / 2;
      gain += part / 2;
      return { seed: seed1, lit: [round(lo), round(hi)], ...(best.cut.length ? { cut: best.cut } : {}) };
    });
    return { b, over, torn, gain, hit };
  };

  /* 雨和闪电都爱落在朝上的面、东西的上沿。按多少抽 */
  const sum = new Float64Array(G);
  const brim = new Uint8Array(G);
  for (let i = 0, t = 0; i < G; i++) {
    const [x, y] = [(((i % w) + 0.5) / w) * aw, ((((i / w) | 0) + 0.5) / h) * ah];
    const rim = soft(0.05, 0.14, near[i] - Math.min(nearAt(x, y - 0.008), nearAt(x, y - 0.016)));
    const flat = soft(0.3, 0.75, upAt(x, y));
    brim[i] = rim > flat ? 1 : 0;
    sum[i] = t += flat * (0.35 + near[i]) + rim * 3 + 0.012;
  }
  const order = near.slice().sort();
  const SPLAT = [[0, 0], [-0.05, 0], [0.05, 0], [0, -0.05], [-0.035, -0.035], [0.035, -0.035]]; // prettier-ignore
  // 三种各劈在多近的地方（0 最远、1 最近），落点在画里多高到多低
  const WHERE = [[0.6, 0.6, 0.94], [0.75, 0.45, 0.94], [0.3, 0.3, 0.75]]; // prettier-ignore
  /** 是不是他脸朝着的那一侧（鼻子、嘴、下巴），0 到 1：闪电从那儿钻下去，像劈在鼻子上 */
  const mug = (x, y) => Math.min(1, face.p) * Math.max(0, ...face.at.map(([u, v]) => (y > v * ah - 0.01 ? soft(0.22, 0.12, Math.hypot(x - u * aw, y - v * ah)) : 0)));
  /** 第 i 处：劈在主角边上，不劈在主角身上、头上，路上也别盖住他，光要照得到他。away：离这几处 [横坐标, 多要紧] 远一点 */
  const pick = (i, away) => {
    const rnd = dice(seed * 131 + i * 17 + 7);
    const [far, lo, hi] = WHERE[i % 3];
    const want = order[Math.floor((G - 1) * far)];
    // 从左到右分十二栏，每栏留最好的几处再细看：主角占了大半张画时，也看得到窗外、墙角
    const lanes = Array.from({ length: 12 }, () => []);
    for (let k = 0; k < 900; k++) {
      let c = Math.floor(rnd() * G);
      if (k % 2) {
        const v = rnd() * sum[G - 1];
        let [a, b] = [0, G - 1];
        while (a < b) sum[(a + b) >> 1] < v ? (a = ((a + b) >> 1) + 1) : (b = (a + b) >> 1);
        c = a;
      }
      const [x, y] = [(((c % w) + 0.5) / w) * aw, ((((c / w) | 0) + 0.5) / h) * ah];
      const jitter = rnd() * 0.08;
      if (y < ah * (lo - 0.2) || y > ah * hi || x < aw * 0.08 || x > aw * 0.92) continue;
      const him = (u, v) => starAt(u, v) * (1 - groundAt(u, v)); // 他脚边的地面不算他
      const crowd = away.reduce((n, [u, k]) => n + k * soft(0.36, 0.12, Math.abs(x - u) / aw), 0);
      const lane = lanes[Math.min(11, Math.floor((x / aw) * 12))];
      const place = -Math.abs(near[c] - want) * 0.9 - Math.abs(x / aw - 0.5) * 0.4 - Math.max(0, lo - y / ah) * 5 - crowd + jitter;
      // 他的头顶、肩膀：不劈在他身上，从他背后下去，落点藏在他后头
      const back = Math.min(...[[-0.02, -0.02], [0, -0.03], [0.02, -0.02], [0, -0.05]].map(([u, v]) => nearAt(x + u, y + v)));
      if (y < ah * 0.92 && near[c] - back > 0.08 && [0.05, 0.09].every((v) => Math.max(him(x, y + v), bodyAt(x, y + v)) > 0.4 && nearAt(x, y + v) > back + 0.08)) {
        lane.push([0.35 - 0.4 * mug(x, y) + place, x, y + 0.05, back, crowd, near[c]]);
        continue;
      }
      const [beside, on] = [0, 1].map((k) => SPLAT.reduce((n, [u, v]) => n + (k ? (nearAt(x + u, y + v) > near[c] + 0.06 ? 0 : him(x + u, y + v)) : starAt(x + u, y + v)), 0) / SPLAT.length); // 四周有没有他；炸开的那一圈盖住他多少，站在前头的盖不住
      const head = Math.max(...[[-0.02, 0.05], [0.02, 0.05], [0, 0.09]].map(([u, v]) => him(x + u, y + v) * (nearAt(x + u, y + v) > near[c] + 0.06 ? 0.4 : 1))); // 底下还是主角，那就是劈在头上了；劈在他身后的墙上、窗外，好一些
      const firm = Math.max(soft(0.3, 0.8, upAt(x, y)), brim[c] * 0.4); // 有地方可落，别劈在半空、墙中间
      lane.push([firm * 0.4 + groundAt(x, y) * 0.4 + soft(0.05, 0.2, beside) * 0.3 - soft(0.2, 0.55, on) * 1.4 - head + place, x, y, near[c], crowd, 0]);
    }
    let [top, best, own] = [-1e9, [aw * 0.5, ah * 0.7, nearAt(aw * 0.5, ah * 0.7), aw * 0.5], -1e9];
    for (const lane of lanes) {
      const some = lane.sort((p, q) => q[0] - p[0]).slice(0, 8).map(([v, x, y, z, crowd, by]) => (([s, fx]) => [v + s, crowd, x, y, z, fx, by])(sky(x, y, z))); // prettier-ignore
      for (const [v, crowd, ...spot] of some.sort((p, q) => q[0] - p[0]).slice(0, 2)) {
        const { over, torn, gain, hit } = settle(i, spot, 6);
        const all = v - Math.min(over, 1) * 2.6 - Math.min(torn * 10, 3) - 3 * (1 - Math.exp(-hit * 10)) - hit * 2 + (i % 3 < 2 ? Math.min(gain, 0.5) * 3 - soft(0.16, 0.04, gain) * 0.6 : gain);
        if (all > top) [top, best, own] = [all, spot, all + crowd];
      }
    }
    return [best, own]; // 不算挤不挤，这一处本身好不好
  };
  const picked = [];
  const first = [];
  for (let i = 0; i < (spots ? 3 : many); i++) {
    // 最大的那道先挑，另外两道让开它；往后的一道道离前一道远一些，实在没有好地方，就在头三处换条路再劈
    const away = i < 3 ? picked.map(([x], k) => [x, k ? 1 : 5]) : [[picked[i - 1][0], 1.6], [picked[i - 2][0], 0.6]]; // prettier-ignore
    let [spot, own] = pick(i, away);
    if (i < 3) first.push([spot, own]);
    else if (own < first[i % 3][1] - 0.8) [spot] = first[i % 3];
    picked.push(spot);
  }
  return Array.from({ length: many }, (_, i) => {
    if (!spots) return settle(i, picked[i], 24).b;
    // 照着打印出来的坐标抄的，还是挑好的那一处，从哪儿下来、藏在谁身后都不变；用户自己指的，就劈在那东西身上
    const [x, y] = spots[i % spots.length];
    const same = picked.find(([u, v]) => Math.hypot(u - x, v - y) < 0.004);
    return settle(i, same || [x, y, nearAt(x, y), sky(x, y, nearAt(x, y))[1]], 24).b;
  });
}
