// 拆图层：请 Nano Banana 3 看着画，把谁是谁、谁的影子、眼睛、能走的地面各涂成一张色图，再画一张他们都走开以后的空景。
// 它只管指认和补没见过的地方：剪影之后照描稿自己的边重新剪，颜色用描稿的；空景对齐、调色以后和原画一样描成矢量。
// 这里的像素一个也不进成品。
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadImage, toJPEG } from './chrome.mjs';
import { encodePNG } from './png.mjs';
import { toFeat } from './trace.mjs';

const MODEL = process.env.GEMINI_IMAGE_MODEL || 'gemini-nano-banana-3';
const RATIOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9', '1:4', '4:1', '1:8', '8:1'];
const TRIES = 3; // 他们的地方没空出来就重画，一共最多画几张
// 一张色图最多涂这么多样：两两离得远，边上混出来的颜色也不会认错
const INKS = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff', '#ffffff', '#ff8000'];
const rgbOf = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const wait = (ms) => new Promise((go) => setTimeout(go, ms));

// ── 和模型说话 ──

let busy = 0;
const queue = [];
/** 一次最多三张，多了网关会断 */
async function turn(job) {
  while (busy >= 3) await new Promise((go) => queue.push(go));
  busy++;
  try {
    return await job();
  } finally {
    busy--;
    queue.shift()?.();
  }
}

let flow = true; // 边想边传
/** 回来的东西拆成一段一段：一行行 data: 的、一整个的、装在数组里的都认 */
function pieces(s) {
  const read = (t) => {
    try {
      return [].concat(JSON.parse(t));
    } catch {
      return [];
    }
  };
  const whole = read(s);
  if (whole.length) return whole;
  return s.split(/\r?\n\r?\n/).flatMap((e) => read(e.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('\n'))); // prettier-ignore
}

const slim = new Map();
/** 一张画加一段话 → 一张画（原样的 PNG 或 JPEG），没写要多大的就是一段回答。没成就抛错，说清楚为什么 */
async function tell(png, text, want) {
  const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!key) throw new Error('没有 GEMINI_API_KEY 这个环境变量');
  const root = (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com').replace(/\/+(v1(beta)?\/*)?$/, '');
  if (!slim.has(png)) slim.set(png, toJPEG(png).then((b) => ['image/jpeg', b.toString('base64')], () => ['image/png', png.toString('base64')])); // prettier-ignore
  const [mimeType, data] = await slim.get(png);
  let size = want?.size;
  let why = '';
  for (let k = 0; k < 4; k++) {
    if (k) await wait(1000 * 2 ** k);
    let r;
    let s;
    try {
      // 边想边传：一张画常要想一两分钟，一直没动静的连接，中转的网关满一分钟就掐了
      r = await fetch(`${root}/v1beta/models/${MODEL}:${flow ? 'streamGenerateContent?alt=sse' : 'generateContent'}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key, 'user-agent': 'codimg' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ inlineData: { mimeType, data } }, { text }] }],
          generationConfig: { responseModalities: ['TEXT', 'IMAGE'], ...(flow ? { thinkingConfig: { includeThoughts: true } } : {}), ...(want ? { imageConfig: { imageSize: size, aspectRatio: want.ratio } } : {}) },
        }),
        signal: AbortSignal.timeout(300000),
      });
      s = await r.text();
    } catch (e) {
      why = `连不上 ${new URL(root).host}（${e.cause?.code || e.name}）`;
      if (want) size = size === '4K' ? '2K' : '1K'; // 画到一半断线，多半是画得太久：再来就要小一号的
      continue;
    }
    const got = pieces(s);
    const bad = got.find((j) => j.error)?.error;
    if (!r.ok || bad) {
      const code = r.ok ? bad.code || 500 : r.status;
      why = `HTTP ${code} ${bad?.message || s}`.split(key).join('…').slice(0, 200);
      // 有的中转不会边想边传：换成一次给完的，这一次不算
      if (flow && [400, 404, 405, 501].includes(code) && !/token count/.test(why)) (flow = false), k--;
      else if (code < 500 && code !== 429 && code !== 408 && !/token count/.test(why)) break;
      continue;
    }
    const parts = got.flatMap((j) => j.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought);
    const p = parts.filter((p) => p.inlineData).pop();
    if (want && p) return Buffer.from(p.inlineData.data, 'base64');
    const said = parts.map((p) => p.text || '').join('');
    if (!want && said) return said;
    const end = (f) => got.map(f).filter(Boolean).pop();
    why = `没有${want ? '画出来' : '回答'}（${end((j) => j.candidates?.[0]?.finishReason) || end((j) => j.promptFeedback?.blockReason) || '没说为什么'}）`;
  }
  throw new Error(why);
}

// ── 要它画什么 ──

const SAME = 'Same framing, same size, every shape at its exact original position.';
const FLAT = 'Everything else is flat pure black. No outlines, no shading, no text, no gradients, no blending between colours.';
const ASK = {
  who: (list) =>
    `Make a segmentation map of this illustration. ${SAME} Paint each figure listed below as one flat solid silhouette in its colour, following its visible outline exactly (hair, hands, tails, things it holds included; its cast shadow not included; gaps where the background shows through stay black). Paint only the parts that are visible: where something stands in front of it, leave that out. If you cannot find a figure, paint nothing for it. ${FLAT}\n${list}`,
  shadow: (list) =>
    `Make a map of cast shadows in this illustration. ${SAME} For each figure listed below, find the shadow it casts on the ground, and paint that shadow as one flat solid shape in the colour given. Only the shadow on the ground, not the figure itself: where the figure stands in front of its shadow, leave black. If a figure casts no visible shadow, paint nothing for it. ${FLAT}\n${list}`,
  eyes: () =>
    `Make a map of the eyes in this illustration. ${SAME} The whole picture is flat pure black, except: every eye that is open and visible, on every person, animal, statue, portrait, mask or skeleton, however small, is painted as one flat solid pure white shape that covers exactly that eye (the opening between the eyelids, or the small dot or line that stands for an eye in a tiny face). Closed eyes are not painted. For a skeleton paint the eye socket. Nothing else is painted: no faces, no outlines, no text, no glow.`,
  heads: (name) =>
    `Make a map of the heads in one group of this illustration: ${name}. ${SAME} The whole picture is flat pure black, except: cover the head of every member of that group with one flat solid oval that spans from the top of the hair to the chin and from one side of the hair to the other. One oval per head, hair and face together under the same single colour. Use only pure red #ff0000, pure green #00ff00 and pure blue #0000ff, chosen so that neighbouring ovals never share a colour. Also cover heads that are half hidden (only the visible part). Nothing else is painted: no bodies, no outlines, no faces, no text.`,
  ground: () =>
    `Make a map of this illustration. ${SAME} Paint flat pure white exactly the open ground that a person could walk on (floor, carpet, grass, path, sand). Everything else is flat pure black: walls, furniture, display cases, stands, tables, statues, trees, rocks, water, sky, anything that stands on the ground. Shadows lying on the ground count as ground. No outlines, no shading, no text.`,
  empty: (ink, gone) =>
    `Parts of this illustration are covered by flat ${ink}. Replace all of it with the plain empty background that belongs there: continue the floor, wall, furniture, ground, water or sky from around each covered area, in exactly the same drawing style, line weight, texture, colours and light. What used to be there was taken away on purpose and must NOT come back, not even partly or as an outline: ${gone}. The outlines of the covered areas mean nothing: do not keep them as shapes. If something still visible ends at a covered area (a neck, a cord, a handle), let it end there and paint only background beyond it. Everything that is not covered stays exactly as it is: same position, size, framing and colours. Do not add any person, animal, object, shadow or text. Give me one full picture with none of the flat ${ink} left.`,
  again: (who) =>
    `\n\nYour last try was wrong: other figures were painted where ${who} used to be. The covered areas are not shaped like anyone and nobody belongs there, neither the ones who left nor anyone new in their place. This time those places are deserted.`,
  behind: (ink, gone, kept) =>
    `Parts of this illustration are covered by flat ${ink}. That is where these stood: ${gone}. They were taken away on purpose and must NOT come back, not even partly or as an outline. Replace all of the ${ink} with what was hidden behind them. First finish everyone and everything the covered areas cut into, above all: ${kept}. Continue their own clothes, body, hair, pattern and outlines straight across, so that each of them is whole down to the feet, as if nothing had ever stood in front; where a body goes on beyond the covered area, paint it there too, over the background. Around them, continue the floor, wall, furniture, ground, water or sky. Use exactly the same drawing style, line weight, texture, colours and light. The outlines of the covered areas mean nothing: do not keep them as shapes. Everything that is not covered stays exactly as it is: same position, size, framing and colours. Do not add any other person, animal, object, shadow or text. Give me one full picture with none of the flat ${ink} left.`,
};

/** 模型只画固定的几种长宽比：对不上就在四周垫一圈灰，画回来再裁掉 */
function frame(w, h) {
  let best = null;
  for (const ratio of RATIOS) {
    const [a, b] = ratio.split(':').map(Number);
    const k = Math.max(w / a, h / b);
    const lost = (a * k * b * k) / (w * h) - 1;
    if (!best || lost < best.lost) best = { ratio, lost, W: a * k, H: b * k };
  }
  if (best.lost < 0.012) [best.W, best.H] = [w, h]; // 差一点点就不垫了，对齐的时候会找回来
  return { ratio: best.ratio, W: best.W, H: best.H, x: (best.W - w) / 2, y: (best.H - h) / 2 };
}

/** 要改的地方只占一小块：连四周一起框出来，长宽比凑成模型画得了的。占了大半张就返回 null */
function close(mask, w, h) {
  let [l, t, r, b] = [w, h, 0, 0];
  for (let q = 0; q < mask.length; q++) if (mask[q]) (l = Math.min(l, q % w)), (r = Math.max(r, (q % w) + 1)), (t = Math.min(t, (q / w) | 0)), (b = Math.max(b, ((q / w) | 0) + 1));
  const pad = Math.max(0.6 * Math.max(r - l, b - t), 0.1 * Math.max(w, h));
  const [cw, ch] = [Math.min(w, r - l + pad * 2), Math.min(h, b - t + pad * 2)];
  let best = null;
  for (const ratio of RATIOS) {
    const [p, q] = ratio.split(':').map(Number);
    const k = Math.max(cw / p, ch / q);
    const [W, H] = [Math.round(p * k), Math.round(q * k)];
    if (W <= w && H <= h && (!best || W * H < best.W * best.H)) best = { ratio, W, H, x: 0, y: 0 };
  }
  if (!best || best.W * best.H > w * h * 0.6) return null;
  best.left = Math.round(clamp((l + r - best.W) / 2, 0, w - best.W));
  best.top = Math.round(clamp((t + b - best.H) / 2, 0, h - best.H));
  return best;
}

/** 缩放（缩小取平均，放大双线性）并垫边 */
function place(im, F, k) {
  const [W, H] = [Math.round(F.W * k), Math.round(F.H * k)];
  const px = new Uint8Array(W * H * 3).fill(128);
  const n = Math.max(1, Math.ceil(1 / k));
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const sum = [0, 0, 0];
      let t = 0;
      for (let v = 0; v < n; v++)
        for (let u = 0; u < n; u++) {
          const c = look(im, (x + (u + 0.5) / n) / k - F.x, (y + (v + 0.5) / n) / k - F.y);
          if (c) (t++, (sum[0] += c[0]), (sum[1] += c[1]), (sum[2] += c[2]));
        }
      if (t) for (let c = 0; c < 3; c++) px[(y * W + x) * 3 + c] = sum[c] / t;
    }
  return encodePNG(px, W, H, 3);
}
const LOOK = [0, 0, 0];
/** 双线性取一个点的颜色，画外面返回 null */
function look({ w, h, rgba }, x, y) {
  if (x < 0 || y < 0 || x >= w || y >= h) return null;
  const [fx, fy] = [clamp(x - 0.5, 0, w - 1), clamp(y - 0.5, 0, h - 1)];
  const [i, j] = [Math.floor(fx), Math.floor(fy)];
  const [u, v] = [fx - i, fy - j];
  const [a, b] = [(j * w + i) * 4, (j * w + Math.min(w - 1, i + 1)) * 4];
  const down = j < h - 1 ? w * 4 : 0;
  for (let c = 0; c < 3; c++) LOOK[c] = (rgba[a + c] * (1 - u) + rgba[b + c] * u) * (1 - v) + (rgba[a + down + c] * (1 - u) + rgba[b + down + c] * u) * v;
  return LOOK;
}

/** 画回来的图裁掉垫的边，缩放到 w×h（不写就是它自己的大小） */
function unplace(got, F, im, w = Math.round((got.w * im.w) / F.W), h = Math.round((got.h * im.h) / F.H)) {
  const rgba = new Uint8Array(w * h * 4).fill(255);
  const [kx, ky] = [((im.w / w) * got.w) / F.W, ((im.h / h) * got.h) / F.H];
  const [nx, ny] = [Math.max(1, Math.round(kx)), Math.max(1, Math.round(ky))];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sum = [0, 0, 0];
      for (let v = 0; v < ny; v++)
        for (let u = 0; u < nx; u++) {
          const c = look(got, clamp((x + (u + 0.5) / nx) * kx + (F.x / F.W) * got.w, 0, got.w - 0.01), clamp((y + (v + 0.5) / ny) * ky + (F.y / F.H) * got.h, 0, got.h - 0.01));
          for (let c3 = 0; c3 < 3; c3++) sum[c3] += c[c3];
        }
      for (let c = 0; c < 3; c++) rgba[(y * w + x) * 4 + c] = sum[c] / (nx * ny);
    }
  return { w, h, rgba };
}

// ── 色图 → 每个像素是谁 ──

/** 每个像素认成最近的颜色：0 是黑，也是擦成透明的，1… 是 inks 里的第几个。边上混出来的颜色归挨着的那一块，压缩留下的碎渣去掉 */
function sort({ w, h, rgba }, inks) {
  const n = w * h;
  const set = [[0, 0, 0], ...inks.map(rgbOf)];
  const id = new Uint8Array(n).fill(255);
  for (let i = 0; i < n; i++) {
    let best = 100 * 100;
    if (rgba[i * 4 + 3] < 128) id[i] = best = 0;
    for (let k = 0; k < set.length; k++) {
      const d = (rgba[i * 4] - set[k][0]) ** 2 + (rgba[i * 4 + 1] - set[k][1]) ** 2 + (rgba[i * 4 + 2] - set[k][2]) ** 2;
      if (d < best) [best, id[i]] = [d, k];
    }
  }
  // 夹在两种颜色中间的细条：两边混出来的，不是真有这么一块
  const [mark, size, deep] = parts(id, w, h);
  const most = new Map();
  size.forEach((v, k) => k && most.set(deep[k].id, Math.max(most.get(deep[k].id) || 0, v)));
  for (let i = 0; i < n; i++) {
    const k = mark[i];
    if (k && id[i] !== 255 && deep[k].far < 2 && size[k] < most.get(id[i]) * 0.03) id[i] = 255;
  }
  spread(id, w, h);
  return { w, h, id };
}

/**
 * 模型偶尔把男孩的蓝衣服涂成房子的蓝，或者漏了裙子没涂：
 * 离自己那一大块很远、又嵌在别人身上的小块，归那个人；同一个人断成几截，中间的空当记进 maybe，剪的时候再看颜色像不像他
 */
function mend(map, moved) {
  const { w, h, id } = map;
  const [mark, size, deep] = parts(id, w, h);
  const box = size.map(() => [1e9, 1e9, -1, -1]);
  for (let q = 0; q < id.length; q++) {
    const [b, x, y] = [box[mark[q]], q % w, (q / w) | 0];
    if (x < b[0]) b[0] = x;
    if (y < b[1]) b[1] = y;
    if (x > b[2]) b[2] = x;
    if (y > b[3]) b[3] = y;
  }
  const mine = new Map(); // 每种颜色有哪几块，大的在前
  size.forEach((n, k) => k && deep[k].id && mine.set(deep[k].id, [...(mine.get(deep[k].id) || []), k].sort((a, b) => size[b] - size[a])));
  const gap = (a, b) => Math.hypot(Math.max(0, a[0] - b[2], b[0] - a[2]), Math.max(0, a[1] - b[3], b[1] - a[3]));
  const stray = new Set();
  if (!moved) for (const [first, ...rest] of mine.values()) for (const k of rest) if (size[k] < 0.2 * size[first] && gap(box[k], box[first]) > 0.6 * Math.max(box[k][2] - box[k][0], box[k][3] - box[k][1])) stray.add(k);
  if (stray.size) {
    const edge = new Map([...stray].map((k) => [k, new Map([[0, 0]])]));
    const reach = Math.ceil(Math.max(w, h) / 400); // 两块颜色中间常留一道细黑边，隔着它也算挨着
    for (let q = 0; q < id.length; q++) {
      const e = edge.get(mark[q]);
      if (e)
        for (const [step, room] of [[-1, q % w], [1, w - 1 - (q % w)], [-w, (q / w) | 0], [w, h - 1 - ((q / w) | 0)]]) { // prettier-ignore
          if (!room || mark[q + step] === mark[q]) continue;
          let v = q + step;
          for (let t = 1; !id[v] && t < Math.min(reach, room); t++) v += step;
          const who = mark[v] === mark[q] ? 0 : id[v];
          e.set(who, (e.get(who) || 0) + 1);
        }
    }
    const to = new Map();
    for (const [k, e] of edge) {
      const all = [...e.values()].reduce((a, b) => a + b, 0);
      const [who, n] = [...e].filter(([v]) => v).sort((a, b) => b[1] - a[1])[0] || [];
      if (n > 0.3 * all && who !== deep[k].id) to.set(k, who);
    }
    for (let q = 0; q < id.length; q++) if (to.has(mark[q])) id[q] = to.get(mark[q]);
    if (to.size) return mend(map, true);
  }
  for (const [ink, list] of mine) {
    const all = list.reduce((t, k) => t + size[k], 0);
    if (size[list[0]] < 0.45 * all) continue; // 一排吊环、几朵云：本来就是好几样
    const most = 0.5 * Math.sqrt(all);
    const set = new Set([list[0]]);
    for (const k of list.slice(1)) if (size[k] > 0.04 * all && apart(mark, w, h, set, k, most)) set.add(k); // 隔得比自己还远的，本来就是两样东西
    if (set.size < 2) continue;
    const r = Math.ceil(most / 2);
    const [x0, y0, x1, y1] = [...set].map((k) => box[k]).reduce((p, q) => [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[2], q[2]), Math.max(p[3], q[3])]);
    const [W, H] = [x1 - x0 + 1 + 2 * r, y1 - y0 + 1 + 2 * r];
    const at = (i, j) => (i < x0 || j < y0 || i > x1 || j > y1 ? -1 : j * w + i);
    const mine = Uint8Array.from({ length: W * H }, (_, q) => (set.has(mark[at((q % W) + x0 - r, ((q / W) | 0) + y0 - r)]) ? 1 : 0));
    const full = shrunk(grown(mine, W, H, r), W, H, r);
    map.maybe ||= new Uint8Array(id.length);
    full.forEach((v, q) => {
      const p = v ? at((q % W) + x0 - r, ((q / W) | 0) + y0 - r) : -1;
      if (p >= 0 && !id[p]) map.maybe[p] = ink;
    });
  }
  return map;
}
/** 第 k 块离 from 那几块最近有多远，超过 most 返回 0 */
function apart(mark, w, h, from, k, most) {
  let front = [];
  const seen = new Uint8Array(mark.length);
  for (let q = 0; q < mark.length; q++) if (mark[q] === k) (seen[q] = 1), front.push(q);
  for (let d = 1; d <= most && front.length; d++) {
    const next = [];
    for (const q of front)
      for (const v of [q % w ? q - 1 : -1, q % w < w - 1 ? q + 1 : -1, q - w, q + w]) {
        if (v < 0 || v >= mark.length || seen[v]) continue;
        if (from.has(mark[v])) return d;
        seen[v] = 1;
        next.push(v);
      }
    front = next;
  }
  return 0;
}

/** 连成一片的同色块：[每个像素的块号, 每块多大, 每块是什么颜色、最厚的地方离边多远] */
function parts(id, w, h) {
  const n = w * h;
  const mark = new Int32Array(n);
  const size = [0];
  const deep = [null];
  const stack = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    if (mark[i]) continue;
    const k = size.length;
    let [top, count] = [0, 0];
    stack[top++] = i;
    mark[i] = k;
    while (top) {
      const q = stack[--top];
      count++;
      const x = q % w;
      for (const v of [x ? q - 1 : -1, x < w - 1 ? q + 1 : -1, q - w, q + w]) if (v >= 0 && v < n && !mark[v] && id[v] === id[i]) (mark[v] = k), (stack[top++] = v);
    }
    size.push(count);
    deep.push({ id: id[i], far: 0 });
  }
  // 离边多远：来回扫两遍的近似距离
  const d = new Uint16Array(n).fill(9999);
  for (const [from, to, step] of [[0, n, 1], [n - 1, -1, -1]]) // prettier-ignore
    for (let q = from; q !== to; q += step) {
      const x = q % w;
      for (const [ok, v] of [[x > 0, q - 1], [x < w - 1, q + 1], [q >= w, q - w], [q < n - w, q + w]]) d[q] = Math.min(d[q], !ok ? 9999 : mark[v] !== mark[q] ? 1 : d[v] + 1); // prettier-ignore
    }
  for (let q = 0; q < n; q++) if (d[q] < 9999 && d[q] > deep[mark[q]].far) deep[mark[q]].far = d[q];
  return [mark, size, deep];
}

/** 没认出来的（255）归最近的那块 */
function spread(id, w, h) {
  const n = w * h;
  let front = [];
  for (let q = 0; q < n; q++) if (id[q] !== 255) front.push(q);
  if (!front.length) return id.fill(0);
  front = front.filter((q) => (q % w && id[q - 1] === 255) || (q % w < w - 1 && id[q + 1] === 255) || (q >= w && id[q - w] === 255) || (q < n - w && id[q + w] === 255));
  while (front.length) {
    const next = [];
    for (const q of front) {
      const x = q % w;
      for (const v of [x ? q - 1 : -1, x < w - 1 ? q + 1 : -1, q - w, q + w]) if (v >= 0 && v < n && id[v] === 255) (id[v] = id[q]), next.push(v);
    }
    front = next;
  }
}

/** 色图和画差一点点（长宽比取整、整体挪了几个像素）：让色块的边压在画的边上最多，返回色图坐标怎么换算 */
function align(map, edge, w, h) {
  // 色块的左、右、上、下四种边分开算：左右都压上才算数，不然胖一圈的色图会往一边滑过去，贴住一边、漏掉另一边
  const side = [[], [], [], []];
  const [kx, ky] = [w / map.w, h / map.h];
  for (let y = 0; y < map.h; y++)
    for (let x = 0; x < map.w; x++) {
      const [q, a] = [y * map.w + x, map.id[y * map.w + x]];
      for (const [k, b, u, v] of [[0, x < map.w - 1 ? map.id[q + 1] : a, 1, 0.5], [2, y < map.h - 1 ? map.id[q + map.w] : a, 0.5, 1]]) {
        if (a === b) continue;
        const at = [(x + u) * kx - w / 2, (y + v) * ky - h / 2];
        if (b) side[k].push(...at);
        if (a) side[k + 1].push(...at);
      }
    } // prettier-ignore
  const many = side.map((p) => p.length);
  const skip = Math.max(1, Math.floor(Math.max(...many) / 5000)) * 2;
  const on = (p, [tx, ty, sx, sy]) => {
    let [s, n] = [0, 0];
    for (let i = 0; i < p.length; i += skip) {
      const X = Math.round(p[i] * (1 + sx) + tx + w / 2 - 0.5);
      const Y = Math.round(p[i + 1] * (1 + sy) + ty + h / 2 - 0.5);
      if (X >= 0 && Y >= 0 && X < w && Y < h) (s += edge[Y * w + X]), n++;
    }
    return n ? s / n : 0;
  };
  const far = Math.max(w, h) / 2;
  const score = (at) => {
    const m = side.map((p) => on(p, at));
    const both = (a, b) => (Math.min(many[a], many[b]) < Math.max(many[a], many[b]) * 0.12 ? m[many[a] > many[b] ? a : b] : Math.sqrt(m[a] * m[b])) * (many[a] + many[b]);
    // 差不多好的，挑挪得少的
    return (both(0, 1) + both(2, 3)) * (1 - 0.01 * Math.max(Math.abs(at[0]) + Math.abs(at[2]) * far, Math.abs(at[1]) + Math.abs(at[3]) * far));
  };
  const reach = Math.max(8, Math.round(far * 0.012));
  let at = [0, 0, 0, 0];
  const base = score(at);
  let best = base;
  const go = (to, more = 1) => {
    if (Math.max(Math.abs(to[0]), Math.abs(to[1]), Math.abs(to[2]) * far, Math.abs(to[3]) * far) > reach) return false;
    const v = score(to);
    if (v <= best * more) return false;
    [best, at] = [v, to];
    return true;
  };
  // 先一个像素一个像素扫一遍，再细调
  for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) go([x, y, 0, 0]);
  for (const step of [1.5, 0.75, 0.4])
    for (let again = true, n = 0; again && n < 12; n++) {
      again = false;
      for (let k = 0; k < 4; k++) for (const s of [-step, step]) again = go(at.map((v, i) => (i === k ? v + (k < 2 ? s : s / far) : v)), 1.003) || again; // prettier-ignore
    }
  return best > base * 1.04 ? at : [0, 0, 0, 0];
}

// ── 空景对齐、调色 ──

/** 空景对到画上：先照看得见的地方对齐，再让颜色和洞口（gap）四周接上。返回洞口一带对好的画，fit 是对得上几成（0 到 1） */
export function lay(im, gap, scene) {
  const { w, h } = im;
  const n = w * h;
  const near = Math.max(4, Math.round(Math.max(w, h) * 0.006));
  const L = (rgba) => {
    const [r, g, b] = [0, 1, 2].map((c) => Float32Array.from({ length: n }, (_, i) => rgba[i * 4 + c]));
    return toFeat(r, g, b)[0];
  };
  const [A, B] = [L(im.rgba), L(scene.rgba)];
  // 分成小格，每格在附近找最像的位置；平的地方说不准，不算。大图先在缩小的画上找个大概，再回原大小细找
  const T = clamp(Math.round(Math.max(w, h) / 40), 16, 64);
  const R = Math.max(3, Math.round(Math.max(w, h) * 0.008));
  const less = Math.max(1, Math.floor(Math.max(w, h) / 900));
  const [small, tiny] = less > 1 ? [shrink(A, w, h, less), shrink(B, w, h, less)] : [{ v: A, w, h }, { v: B, w, h }];
  /** 这些点在 b 里挪 (dx,dy) 以后差多少：先减去平均的明暗差 */
  const cost = (a, b, px, dx, dy) => {
    let [t, k, da] = [0, 0, 0];
    for (const q of px) {
      const [X, Y] = [(q % a.w) + dx, ((q / a.w) | 0) + dy];
      if (X >= 0 && Y >= 0 && X < a.w && Y < a.h) (da += a.v[q] - b.v[Y * a.w + X]), k++;
    }
    if (k < px.length * 0.6) return 1e9;
    da /= k;
    for (const q of px) {
      const [X, Y] = [(q % a.w) + dx, ((q / a.w) | 0) + dy];
      if (X >= 0 && Y >= 0 && X < a.w && Y < a.h) t += Math.abs(a.v[q] - b.v[Y * a.w + X] - da);
    }
    return t / k;
  };
  const votes = [];
  let [seen, good] = [0, 0];
  for (let y = 0; y + T <= h; y += T)
    for (let x = 0; x + T <= w; x += T) {
      const px = [];
      let [m, s] = [0, 0];
      for (let j = y; j < y + T; j++) for (let i = x; i < x + T; i++) if (!gap[j * w + i]) px.push(j * w + i), (m += A[j * w + i]);
      if (px.length < T * T * 0.6) continue;
      m /= px.length;
      for (const q of px) s += Math.abs(A[q] - m);
      s /= px.length;
      if (s < 1.2) continue;
      seen++;
      // 大概在哪：缩小的画上一个个试
      const coarse = less > 1 ? [...new Set(px.map((q) => ((((q / w) | 0) / less) | 0) * small.w + (((q % w) / less) | 0)))].filter((q) => q % small.w < small.w && q < small.v.length) : px.filter((_, e) => !(e & 1)); // prettier-ignore
      const far = Math.ceil(R / less);
      let best = [cost(small, tiny, coarse, 0, 0) * 0.97, 0, 0];
      for (let dy = -far; dy <= far; dy++) for (let dx = -far; dx <= far; dx++) {
          const c = cost(small, tiny, coarse, dx, dy);
          if (c < best[0]) best = [c, dx, dy];
        } // prettier-ignore
      if (less > 1) {
        const fine = px.filter((_, e) => !(e % Math.ceil(px.length / 700)));
        const [u, v] = [best[1] * less, best[2] * less];
        const [a, b] = [{ v: A, w, h }, { v: B, w, h }];
        best = [cost(a, b, fine, 0, 0) * 0.97, 0, 0];
        for (let dy = v - less; dy <= v + less; dy++) for (let dx = u - less; dx <= u + less; dx++) {
            const c = cost(a, b, fine, dx, dy);
            if (c < best[0]) best = [c, dx, dy];
          } // prettier-ignore
      }
      const fit = best[0] / s;
      if (fit < 0.75) good++, votes.push({ x: x + T / 2, y: y + T / 2, dx: best[1], dy: best[2] });
    }
  // 每个地方听附近几格的，隔得越远越不算数；中位数，不怕个别认错
  const G = T;
  const [cols, rows] = [Math.ceil(w / G) + 1, Math.ceil(h / G) + 1];
  const shift = new Float32Array(cols * rows * 2);
  if (votes.length >= 4)
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const close = votes.map((v) => ({ v, d: Math.hypot(v.x - i * G, v.y - j * G) })).sort((a, b) => a.d - b.d).slice(0, 9); // prettier-ignore
        for (const [c, k] of ['dx', 'dy'].entries()) shift[(j * cols + i) * 2 + c] = close.map((e) => e.v[k]).sort((a, b) => a - b)[close.length >> 1];
      }
  const from = (x, y, c) => {
    const [u, v] = [x / G, y / G];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const at = (a, b) => shift[(Math.min(rows - 1, b) * cols + Math.min(cols - 1, a)) * 2 + c];
    return (at(i, j) * (1 - u + i) + at(i + 1, j) * (u - i)) * (1 - v + j) + (at(i, j + 1) * (1 - u + i) + at(i + 1, j + 1) * (u - i)) * (v - j);
  };
  const pull = (x, y) => look(scene, clamp(x + 0.5 + from(x, y, 0), 0, w - 0.01), clamp(y + 0.5 + from(x, y, 1), 0, h - 0.01));

  // 洞口外面一圈，一小格一小格地比：画里和空景里差多少，就往洞里补多少，越往里越平缓。
  // 紧挨着洞口的两个像素不算，那里常有描边的毛刺；取中间值，个别画得不一样的地方也不作数
  const lip = halo(gap, w, h, 2);
  const zone = halo(gap, w, h, near * 2);
  const C = Math.max(4, near);
  const [cw, ch] = [Math.ceil(w / C), Math.ceil(h / C)];
  const some = new Map();
  for (let q = 0; q < n; q++) {
    if (!zone[q] || lip[q]) continue;
    const c = pull(q % w, (q / w) | 0);
    const at = (((q / w) | 0) / C | 0) * cw + (((q % w) / C) | 0);
    (some.get(at) || some.set(at, [[], [], []]).get(at)).forEach((v, k) => v.push(im.rgba[q * 4 + k] - c[k]));
  }
  const off = [0, 1, 2].map(() => new Float32Array(cw * ch));
  const sure = new Float32Array(cw * ch);
  const mid = (l) => l.sort((a, b) => a - b)[l.length >> 1];
  for (const [at, v] of some) {
    if (v[0].length <= C) continue;
    // 一格里忽多忽少的，是画的东西不一样，不是颜色偏了：少听它的
    const wild = Math.max(...v.map((l, k) => ((off[k][at] = mid(l)), mid(l.map((d) => Math.abs(d - off[k][at]))))));
    sure[at] = Math.min(1, (5 / Math.max(5, wild)) ** 2);
  }
  // 比整张画普遍的偏差还差出一大截的，也不听
  const whole = off.map((v) => mid([...v].filter((_, q) => sure[q] > 0.5)) || 0);
  for (let q = 0; q < cw * ch; q++) if (sure[q]) sure[q] *= Math.min(1, (10 / Math.max(10, Math.hypot(...whole.map((m, k) => off[k][q] - m)))) ** 3); // prettier-ignore
  const soft = blur(smooth(off, sure, cw, ch), cw, ch);
  const rgba = im.rgba.slice();
  const wide = halo(zone, w, h, near * 6); // 找伸出去的细丝要看得远一点
  for (let q = 0; q < n; q++) {
    if (!wide[q]) continue;
    const [x, y] = [q % w, (q / w) | 0];
    const c = pull(x, y);
    const [u, v] = [clamp((x + 0.5) / C - 0.5, 0, cw - 1), clamp((y + 0.5) / C - 0.5, 0, ch - 1)];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [a, b] = [Math.min(cw - 1, i + 1), Math.min(ch - 1, j + 1)];
    for (let k = 0; k < 3; k++) {
      const t = (soft[k][j * cw + i] * (1 - u + i) + soft[k][j * cw + a] * (u - i)) * (1 - v + j) + (soft[k][b * cw + i] * (1 - u + i) + soft[k][b * cw + a] * (u - i)) * (v - j);
      rgba[q * 4 + k] = clamp(c[k] + clamp(t, -36, 36), 0, 255);
    }
  }
  return { w, h, rgba, zone, fit: seen > 5 ? good / seen : 1 };
}

/** 缩小 k 倍，取平均 */
function shrink(v, w, h, k) {
  const [W, H] = [Math.floor(w / k), Math.floor(h / k)];
  const o = new Float32Array(W * H);
  for (let y = 0; y < H * k; y++) for (let x = 0; x < W * k; x++) o[((y / k) | 0) * W + ((x / k) | 0)] += v[y * w + x] / (k * k);
  return { v: o, w: W, h: H };
}

/** 抹匀一点：一格一格的数别看出格子来 */
const blur = (list, w, h) =>
  list.map((v) =>
    v.map((_, q) => {
      let [t, n] = [0, 0];
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const [x, y] = [(q % w) + i, ((q / w) | 0) + j];
          if (x >= 0 && y >= 0 && x < w && y < h) (t += v[y * w + x]), n++;
        }
      return t / n;
    }),
  );

/** 剪影外面没剪干净的：挨着洞口、画里有而空景里没有的那些像素（描边的外半截、影子的软边），还有从洞口伸出去老远的细丝（胡须、散开的头发）。返回蒙版 */
export function crumbs(im, scene, gap, free) {
  const { w, h } = im;
  const n = w * h;
  const ring = Math.max(4, Math.round(Math.max(w, h) * 0.006));
  const near = halo(gap, w, h, ring);
  const far = halo(gap, w, h, ring * 8);
  const gapOf = (q) => {
    // 挪一个像素就一样的，是边没对齐，不是剩下的
    let best = 1e9;
    for (const v of [q, q - 1, q + 1, q - w, q + w]) {
      if (v < 0 || v >= n) continue;
      const d = Math.hypot(im.rgba[q * 4] - scene.rgba[v * 4], im.rgba[q * 4 + 1] - scene.rgba[v * 4 + 1], im.rgba[q * 4 + 2] - scene.rgba[v * 4 + 2]);
      if (d < best) best = d;
    }
    return best;
  };
  const d = new Float32Array(n);
  const all = [];
  for (let q = 0; q < n; q++) if (near[q] && !gap[q] && free(q)) all.push((d[q] = gapOf(q)));
  const usual = all.sort((a, b) => a - b)[all.length >> 1] || 0; // 这张画平常就差这么多（草丛、纸纹）
  const least = Math.max(20, usual * 3);
  const low = Math.max(10, usual * 2); // 紧贴着剪影的一圈、细丝：差一点点也算，那里最容易留下一道边
  const lip = halo(gap, w, h, 3);
  const o = new Uint8Array(n);
  let front = [];
  for (let q = 0; q < n; q++) if (gap[q]) front.push(q);
  while (front.length) {
    const next = [];
    for (const q of front) for (const v of [q % w ? q - 1 : -1, (q + 1) % w ? q + 1 : -1, q - w, q + w]) if (v >= 0 && v < n && !o[v] && !gap[v] && d[v] > (lip[v] ? low : least)) (o[v] = 1), next.push(v); // prettier-ignore
    front = next;
  }
  // 细丝：不超过三四个像素宽，断开一两个像素也接着往外找
  const off = new Uint8Array(n);
  for (let q = 0; q < n; q++) if (far[q] && !gap[q] && free(q) && (near[q] ? d[q] : (d[q] = gapOf(q))) > low) off[q] = 1;
  const thick = grown(shrunk(off, w, h, 2), w, h, 2);
  for (let q = 0; q < n; q++) if (gap[q] || o[q]) front.push(q);
  while (front.length) {
    const next = [];
    for (const q of front)
      for (let j = -2; j <= 2; j++)
        for (let i = -2; i <= 2; i++) {
          const x = (q % w) + i;
          const v = q + j * w + i;
          if (x >= 0 && x < w && v >= 0 && v < n && !o[v] && off[v] && !thick[v]) (o[v] = 1), next.push(v);
        }
    front = next;
  }
  // 抗锯齿的边也带上：往外多认一个像素
  const all1 = grown(o, w, h, 1);
  for (let q = 0; q < n; q++) o[q] = all1[q] && far[q] && !gap[q] && free(q) ? 1 : 0;
  return o;
}

/** 蒙版缩小、放大 r 个像素（方的） */
const shrunk = (m, w, h, r) => grown(m.map((v) => (v ? 0 : 1)), w, h, r).map((v) => (v ? 0 : 1));
function grown(m, w, h, r) {
  const pass = (a, step, len, at) => {
    const o = new Uint8Array(a.length);
    for (let q = 0; q < a.length; q++) if (a[q]) for (let k = -r; k <= r; k++) if (at(q) + k >= 0 && at(q) + k < len) o[q + k * step] = 1;
    return o;
  };
  return pass(pass(m, 1, w, (q) => q % w), w, h, (q) => (q / w) | 0);
}

/** 洞口往外 r 个像素以内 */
export function halo(gap, w, h, r) {
  const n = w * h;
  const o = Uint8Array.from(gap, (v) => (v ? 1 : 0));
  let front = [];
  for (let q = 0; q < n; q++) if (gap[q]) front.push(q);
  for (let k = 0; k < r; k++) {
    const next = [];
    for (const q of front) {
      const x = q % w;
      for (const v of [x ? q - 1 : -1, x < w - 1 ? q + 1 : -1, q - w, q + w]) if (v >= 0 && v < n && !o[v]) (o[v] = 1), next.push(v);
    }
    front = next;
  }
  return o;
}

/** 只知道一部分点的值，其余照附近的补平：缩到很小，再一层层放大回来 */
function smooth(list, sure, w, h) {
  if (w < 3 || h < 3) return list.map((v) => v.map((a, i) => (sure[i] ? a : 0)));
  const [W, H] = [Math.ceil(w / 2), Math.ceil(h / 2)];
  const less = list.map(() => new Float32Array(W * H));
  const some = new Float32Array(W * H);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [q, Q] = [y * w + x, (y >> 1) * W + (x >> 1)];
      some[Q] += sure[q];
      list.forEach((v, k) => (less[k][Q] += v[q] * sure[q]));
    }
  for (let Q = 0; Q < W * H; Q++) if (some[Q]) less.forEach((v) => (v[Q] /= some[Q]));
  const far = smooth(less, some.map((v) => Math.min(1, v)), W, H); // prettier-ignore
  return list.map((v, k) => {
    const o = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const [u, t] = [clamp((x - 0.5) / 2, 0, W - 1), clamp((y - 0.5) / 2, 0, H - 1)];
        const [i, j] = [Math.floor(u), Math.floor(t)];
        const [a, b] = [Math.min(W - 1, i + 1), Math.min(H - 1, j + 1)];
        const g = (far[k][j * W + i] * (1 - u + i) + far[k][j * W + a] * (u - i)) * (1 - t + j) + (far[k][b * W + i] * (1 - u + i) + far[k][b * W + a] * (u - i)) * (t - j);
        const s = Math.min(1, sure[y * w + x]);
        o[y * w + x] = v[y * w + x] * s + g * (1 - s);
      }
    return o;
  });
}

// ── 图层文件夹 ──

/**
 * 空景里他原来站的地方（mask），是不是还站着谁。两种画错：
 * 又把他画回来了——身上的细节和原画对得上，挪几个像素也比一比；
 * 照着盖住的样子换了一个人——脸和衣服都不一样，细节对不上，可他的轮廓还在。
 */
export function ghost(im, scene, mask) {
  const { w, h } = im;
  const at = [];
  for (let q = 0; q < mask.length; q++) if (mask[q]) at.push(q);
  if (at.length < 60) return false;
  let [x0, y0, x1, y1] = [w, h, 0, 0];
  for (const q of at) (x0 = Math.min(x0, q % w)), (x1 = Math.max(x1, q % w)), (y0 = Math.min(y0, (q / w) | 0)), (y1 = Math.max(y1, (q / w) | 0));
  const R = clamp(Math.round(Math.sqrt(at.length) * 0.06), 2, 8);
  const T = clamp(Math.sqrt(at.length) * 0.04, 2.5, 12); // 轮廓可以差几个像素
  const pad = Math.ceil(Math.max(R + 6, T * 4 + 4));
  const [X, Y] = [Math.max(0, x0 - pad), Math.max(0, y0 - pad)];
  const [W, H] = [Math.min(w, x1 + pad + 1) - X, Math.min(h, y1 + pad + 1) - Y];
  const inn = at.map((q) => (((q / w) | 0) - Y) * W + (q % w) - X);
  const cut = ({ rgba }, tone) => {
    const v = new Float32Array(W * H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) v[j * W + i] = tone(rgba, ((Y + j) * w + X + i) * 4);
    return v;
  };
  const mean = (v, r) => {
    const s = new Float64Array((W + 1) * (H + 1));
    for (let j = 0; j < H; j++) for (let i = 0, t = 0; i < W; i++) (t += v[j * W + i]), (s[(j + 1) * (W + 1) + i + 1] = s[j * (W + 1) + i + 1] + t);
    return v.map((_, q) => {
      const [a, b, p, d] = [Math.max(0, (q % W) - r), Math.max(0, ((q / W) | 0) - r), Math.min(W, (q % W) + r + 1), Math.min(H, ((q / W) | 0) + r + 1)];
      return (s[d * (W + 1) + p] - s[b * (W + 1) + p] - s[d * (W + 1) + a] + s[b * (W + 1) + a]) / ((p - a) * (d - b));
    });
  };
  return same() >= 0.45 || outline() >= 0.65;

  /** 细节有多像，1 是一模一样。只看细节：减去四周的平均，大片的明暗不算 */
  function same() {
    const [A, B] = [im, scene].map((e) => {
      const v = cut(e, (c, q) => c[q] * 0.3 + c[q + 1] * 0.6 + c[q + 2] * 0.1);
      const m = mean(v, 4);
      return v.map((c, q) => c - m[q]);
    });
    let best = 0;
    for (let dy = -R; dy <= R; dy++)
      for (let dx = -R; dx <= R; dx++) {
        let [ab, aa, bb] = [0, 0, 0];
        for (let e = 0; e < inn.length; e += 1 + (inn.length > 20000)) {
          const [u, v] = [(inn[e] % W) + dx, ((inn[e] / W) | 0) + dy];
          if (u < 0 || v < 0 || u >= W || v >= H) continue;
          const [a, b] = [A[inn[e]], B[v * W + u]];
          ab += a * b;
          aa += a * a;
          bb += b * b;
        }
        best = Math.max(best, ab / Math.sqrt(aa * Math.max(bb, aa * 0.04) || 1));
      }
    return best;
  }

  /** 他的轮廓在空景里还剩几成。墙缝、地砖碰巧也有顺着他的边的：把轮廓挪开一段再量，比那多出来的才算 */
  function outline() {
    // 每一点颜色往哪边变、变多快，三个通道里取最快的
    const [A, B] = [im, scene].map((e) => {
      const g = [new Float32Array(W * H), new Float32Array(W * H)];
      for (let c = 0; c < 3; c++) {
        const v = mean(cut(e, (t, q) => t[q + c]), 1);
        for (let j = 1; j < H - 1; j++)
          for (let q = j * W + 1; q < j * W + W - 1; q++) {
            const [a, b] = [(v[q + 1] - v[q - 1]) / 2, (v[q + W] - v[q - W]) / 2];
            if (a * a + b * b > g[0][q] ** 2 + g[1][q] ** 2) (g[0][q] = a), (g[1][q] = b);
          }
      }
      return g;
    });
    /** (x,y) 朝 (u,v) 两边 r 个像素以内，横着的边有多陡 */
    const steep = (g, x, y, u, v, r) => {
      let most = -1;
      for (let d = -r; d <= r; d++) {
        const [i, j] = [Math.round(x + d * u), Math.round(y + d * v)];
        if (i > 0 && j > 0 && i < W - 1 && j < H - 1) most = Math.max(most, Math.abs(g[0][j * W + i] * u + g[1][j * W + i] * v));
      }
      return most;
    };
    const m = new Float32Array(W * H);
    for (const q of inn) m[q] = 1;
    const f = mean(m, 3);
    const rim = []; // 轮廓上的点、朝外的方向、原画里这条边有多陡。本来就看不清边的不算
    for (const q of inn) {
      const [x, y] = [q % W, (q / W) | 0];
      if (x < 2 || y < 2 || x >= W - 2 || y >= H - 2 || (m[q - 1] && m[q + 1] && m[q - W] && m[q + W])) continue;
      const [a, b] = [f[q - 1] - f[q + 1], f[q - W] - f[q + W]];
      const l = Math.hypot(a, b);
      const e = l > 0.02 ? steep(A, x, y, a / l, b / l, 2) : 0;
      if (e >= 12) rim.push([x, y, a / l, b / l, e]);
    }
    const left = (dx, dy) => {
      let [n, all] = [0, 0];
      for (const [x, y, u, v, e] of rim) {
        const s = steep(B, x + dx, y + dy, u, v, T);
        if (s >= 0) all++, (n += s >= Math.max(8, e * 0.4));
      }
      return all ? n / all : 0;
    };
    if (rim.length < 120) return 0; // 太小的说不准：车窗里的人，窗框正好就是他的轮廓
    let usual = 0;
    for (let k = 0; k < 8; k++) usual += left(Math.cos((k * Math.PI) / 4) * T * 3, Math.sin((k * Math.PI) / 4) * T * 3) / 8;
    return (left(0, 0) - usual) / Math.max(0.05, 1 - usual);
  }
}

/**
 * 一张画的图层，都放在 dir 里：问过的存着，下次不再问；想重来就删掉那张图，也可以改了再跑、换成自己做的。
 * im 是原尺寸的画，透明底的先垫好页面底色 page，clear 记着哪些是透明的；live 才联网，不然只用文件夹里有的。拿不到就返回 null，由用的人决定怎么办
 */
export function layers(dir, im, { live }) {
  if (!live && !fs.existsSync(dir)) return null;
  const file = (f) => path.join(dir, f);
  /** 有没有这张：自己做的存成 webp、jpg 也认 */
  const find = (name) => ['.png', '.webp', '.jpg', '.jpeg'].map((e) => file(name + e)).find((f) => fs.existsSync(f));
  let book = ledger(dir);
  if (book.look && !alike(book.look, im)) throw new Error(`${dir} 里的图层是另一张画的：换个 -o，或者把它挪走`);
  if (book.look) mark(dir);
  book = { look: glance(im), who: [], shadow: [], ...book };
  const missing = []; // 没联网、文件夹里也没有的
  const late = []; // 画空景的时候还不知道要走开的人
  const redone = []; // 没空出来、重画过的：{ title, who 原来是谁的地方, left 重画完还剩谁 }
  const failed = []; // 要重画、没画成的：{ title, why }
  const miss = (name) => (missing.includes(name) || missing.push(name), null);
  const F = frame(im.w, im.h);
  const long = Math.max(im.w, im.h);
  const sent = place(im, F, clamp(1, 1024 / long, 2048 / long));
  let edge = null;
  const asked = [];
  const size = (long, big) => (long > 2800 ? '4K' : big || long > 1400 ? '2K' : '1K');

  const put = (name, buf) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file(name), buf);
  };
  const note = () => (put('图层.json', JSON.stringify(book, null, 1)), mark(dir));
  /** 请模型画一张，解出来 */
  const draw = async (what, text, png = sent, big = true, ratio = F.ratio) => {
    const buf = await turn(() => tell(png, text, { size: size(long, big), ratio }));
    asked.push(what);
    const tmp = file(`.${process.pid}-${asked.length}.${buf[0] === 0x89 ? 'png' : 'jpg'}`);
    put(path.basename(tmp), buf);
    try {
      return await loadImage(tmp);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  };
  /** 存成只有几种纯色的 PNG：打开就能看，也能用画图软件改 */
  const save = (name, map, inks) => {
    const set = [[0, 0, 0], ...inks.map(rgbOf)];
    const px = new Uint8Array(map.w * map.h * 3);
    map.id.forEach((k, i) => px.set(set[k], i * 3));
    put(name, encodePNG(px, map.w, map.h, 3));
  };
  const load = async (name, inks) => {
    const f = find(name);
    return f ? sort(await read(f), inks) : null;
  };
  /** 读一张存着的图，自己改过的、换掉的也认；用不了就说清楚是哪一张 */
  const read = async (f) => {
    const got = await loadImage(f).catch(() => null);
    const bad = !got ? '打不开，不是完整的图片' : Math.abs(got.w / got.h / (im.w / im.h) - 1) > 0.02 ? `是 ${got.w}×${got.h}，和画的长宽比不一样` : '';
    if (bad) throw Object.assign(new Error(`${f} ${bad}。删掉它，加 --ai 再跑会重画一张`), { file: f });
    return got;
  };

  /** kind：who 剪影，shadow 影子。list：[{ name, without 不算哪些, laden 连放在上面的东西一起算 }]。返回 Map 名字 → { map, k, at }，没认出来的没有；never 是没联网、从来没问过的 */
  async function people(kind, list) {
    const [title, rows] = [{ who: '谁', shadow: '影子' }[kind], book[kind]];
    const out = new Map();
    for (const r of rows) {
      const names = Object.keys(r.inks).filter((n) => list.some((e) => e.name === n));
      const map = names.length && (await load(r.file, Object.values(r.inks)));
      if (map && kind === 'who') mend(map);
      if (map) for (const n of names) out.set(n, { map, k: Object.keys(r.inks).indexOf(n) + 1 });
    }
    const left = list.filter((e) => !out.has(e.name));
    out.never = live ? [] : left.map((e) => e.name);
    if (out.never.length && kind === 'shadow') miss('影子');
    const jobs = [];
    if (live) for (let i = 0; i < left.length; i += INKS.length) jobs.push(left.slice(i, i + INKS.length));
    await Promise.all(
      jobs.map(async (some) => {
        const inks = Object.fromEntries(some.map((e, i) => [e.name, INKS[i]]));
        const text = some.map((e) => `- ${e.name}${e.laden ? ' (one shape together with all the things that stand or lie on it, but no people or animals)' : ''}${e.without?.length ? ` (leave out: ${e.without.join(', ')})` : ''}: ${inks[e.name]}`).join('\n');
        const got = await draw(title, ASK[kind](text));
        const map = sort(unplace(got, F, im), Object.values(inks));
        let n = 1;
        while (rows.some((r) => r.file === `${title}-${n}`)) n++;
        const row = { file: `${title}-${n}`, inks };
        rows.push(row);
        save(row.file + '.png', map, Object.values(inks));
        if (kind === 'who') mend(map);
        some.forEach((e, i) => out.set(e.name, { map, k: i + 1 }));
      }),
    );
    if (jobs.length) note();
    // 哪些真的涂了
    for (const [name, o] of out) {
      let n = 0;
      for (const v of o.map.id) if (v === o.k) n++;
      o.size = (n * im.w * im.h) / o.map.id.length;
      if (o.size < 3) out.delete(name);
      else o.at = o.map.at ??= align(o.map, (edge ??= edges(im)), im.w, im.h);
    }
    return out;
  }

  /** 空景、身后那几张在账本上记的：{ gone, kept, hash, page, tries 第几次画的 }。没画过、自己做的、自己改过的没有 */
  const drawn = (title) => {
    const [f, row] = [find(title), title === '空景' ? book.scene : book.behind?.[title]];
    if (!f || !row || hash(fs.readFileSync(f)) !== row.hash) return null;
    row.tries ??= 1;
    return row;
  };

  /**
   * 把 gap 那些地方盖住，请它照 say 说的补上，存成 title.png。返回和原画一样大的画。from：别处用哪张画的像素，默认原画。
   * 盖住的样子像个人，它有时就照着画一个别人。所以画好先看：wrong 说出谁的地方没空出来，有就重画，一共最多 TRIES 张，留最干净的那张。was 是上次画的，先看它
   */
  async function patch(title, gap, gone, say, { from = im.rgba, kept, wrong = () => [], was } = {}) {
    let best = was && { scene: was, who: wrong(was) };
    for (let k = was ? drawn(title).tries : 0; k < TRIES && (!best || best.who.length); k++) {
      let scene;
      try {
        scene = await paint(title, gap, gone, say, from, k, best?.who);
      } catch (e) {
        if (!best) throw e;
        failed.push({ title, why: e.message }); // 先用手上这张
        break;
      }
      const who = wrong(scene);
      if (best) redone.push({ title, who: best.who, left: who });
      if (!best || who.length < best.who.length) {
        best = { scene, who };
        const f = find(title);
        const px = new Uint8Array(im.w * im.h * 3);
        for (let q = 0; q < im.w * im.h; q++) px.set(scene.rgba.subarray(q * 4, q * 4 + 3), q * 3);
        const png = encodePNG(px, im.w, im.h, 3);
        if (f) put(title + '-旧.png', fs.readFileSync(f));
        put(title + '.png', png);
        const row = { gone: gone.map((g) => g.name), ...(kept ? { kept: kept.map((g) => g.name) } : {}), hash: hash(png), page: im.page };
        if (kept) (book.behind ??= {})[title] = row;
        else book.scene = row;
      }
      drawn(title).tries = k + 1;
      note();
    }
    return best.scene;
  }

  /** 画一张。k 是第几次：重画的时候盖大一圈，别让它照着剪影画，再说一遍上次把谁（who）画错了 */
  async function paint(title, gap, gone, say, from, k, who) {
    // 盖住的地方比真正要补的大一圈：剪影的形状别透出来，多出来的那圈正好拿来对颜色
    const hide = halo(gap, im.w, im.h, Math.max(5, Math.round(long * 0.008 * (1 + 2 * k))));
    const ink = [['magenta', [255, 0, 255]], ['bright green', [0, 255, 0]], ['cyan', [0, 255, 255]]] // prettier-ignore
      .map(([say, c]) => {
        let n = 0;
        for (let q = 0; q < hide.length; q += 3) if (!hide[q] && Math.hypot(from[q * 4] - c[0], from[q * 4 + 1] - c[1], from[q * 4 + 2] - c[2]) < 90) n++;
        return { say, c, n };
      })
      .sort((a, b) => a.n - b.n)[0]; // 画里本来就有的颜色不能拿来盖
    // 人只占画里一小块的，只把那一块放大了给它看：补得更细，也对得更准
    const V = close(hide, im.w, im.h);
    const part = V ? { w: V.W, h: V.H, rgba: new Uint8Array(V.W * V.H * 4).fill(255) } : { ...im, rgba: from.slice() };
    const [X, Y] = V ? [V.left, V.top] : [0, 0];
    for (let y = 0; y < part.h; y++)
      for (let x = 0; x < part.w; x++) {
        const q = (Y + y) * im.w + X + x;
        part.rgba.set(hide[q] ? ink.c : from.subarray(q * 4, q * 4 + 3), (y * part.w + x) * 4);
      }
    const at = (list) => list.map((g) => `${g.name} (${Math.round(((g.x - X) / part.w) * 100)}% from the left, ${Math.round(((g.y - Y) / part.h) * 100)}% from the top)`).join(', ');
    const side = Math.max(part.w, part.h);
    const text = say(ink.say, at) + (who ? ASK.again(who.join(', ')) : '');
    const got = unplace(await draw(title, text, place(part, V || F, clamp(1, 1024 / side, 2048 / side)), false, (V || F).ratio), V || F, part, part.w, part.h);
    const scene = { ...im, rgba: from.slice() };
    for (let y = 0; y < part.h; y++) scene.rgba.set(got.rgba.subarray(y * part.w * 4, (y + 1) * part.w * 4), ((Y + y) * im.w + X) * 4);
    return scene;
  }

  /** 单色的色图：有就读，没有就问。返回 { w, h, id }，1 是涂了的地方 */
  async function plain(name, text, inks = ['#ffffff'], png = sent) {
    const old = await load(name, inks);
    if (old || !live) return old || miss(name);
    const map = sort(unplace(await draw(name, text, png), F, im), inks);
    save(name + '.png', map, inks);
    return map;
  }

  return {
    dir,
    live,
    asked,
    missing,
    late,
    redone,
    failed,
    /** 没空出来的，接下来怎么办 */
    redo: (title) => (drawn(title)?.tries < TRIES ? '加 --ai 再跑会重画' : `想重画就删掉 ${dir}/${title}.png，加 --ai 再跑`),
    save: (name, v) => put(name + '.json', JSON.stringify(v, null, 1)),
    /** 看着画回答一个 JSON，fit 收拾一下，存成 名字.json。下次照它来，改过的也算 */
    async json(name, text, fit = (v) => v) {
      const f = file(name + '.json');
      if (fs.existsSync(f)) {
        try {
          return JSON.parse(fs.readFileSync(f, 'utf8'));
        } catch (e) {
          throw new Error(`${f} 不是合法的 JSON：${e.message}`);
        }
      }
      if (!live) return miss(name);
      for (let k = 0; k < 3; k++) {
        const said = await turn(() => tell(sent, text));
        asked.push(name);
        try {
          const v = fit(JSON.parse(said.slice(said.indexOf('{'), said.lastIndexOf('}') + 1)));
          put(name + '.json', JSON.stringify(v, null, 1));
          return v;
        } catch {}
      }
      throw new Error('回答的不是 JSON');
    },
    who: (list) => people('who', list),
    shadows: (names) => people('shadow', names.map((name) => ({ name }))),
    /** 睁着的眼睛：[{ x, y, w, h, n }]，原图像素 */
    async eyes() {
      return blobs(await plain('眼睛', ASK.eyes()), im);
    },
    /** 一群人里每个头：[{ x, y, w, h, n, ink }] */
    async heads(name) {
      return blobs(await plain(`头-${safe(name)}`, ASK.heads(name), INKS.slice(0, 3)), im);
    },
    /** 能走的地面，照空景看：{ w, h, id }，1 是能走的 */
    ground: (scene) => plain('地面', ASK.ground(), undefined, scene ? place(scene, F, clamp(1, 1024 / long, 2048 / long)) : sent),
    /** 他们都走开以后的画，和原画一样大。gap：补哪里；gone：[{ name, x, y }] 拿走了什么、原来在哪；wrong 看一张空景，说出谁的地方没空出来。没有就返回 null */
    async empty(gap, gone, wrong) {
      const f = find('空景');
      if (!f && !live) return miss('空景');
      // 演员表里加了人，旧的空景上还留着他：它画的就重画一张，旧的留一份；自己改过的不动。只是把头、尾巴单独写出来的，主人早就不在空景里了，不用重画
      const been = new Set(f && book.scene ? book.scene.gone : []);
      const more = been.size ? gone.filter((g) => !been.has(g.name) && !been.has(g.of)).map((g) => g.name) : [];
      const own = live && drawn('空景'); // 它画的，没人改过：画错了可以重画
      const ask = (o) => patch('空景', gap, gone, (ink, at) => ASK.empty(ink, at(gone)), { wrong, ...o });
      if (!f || (more.length && own)) return ask();
      const scene = await read(f);
      late.push(...more);
      // 透明底的画换了页面底色：空景里旧底色的地方跟着换
      const old = book.scene?.page;
      if (old && im.page && old.some((v, c) => v !== im.page[c]))
        for (let q = 0; q < scene.w * scene.h; q++) {
          const t = clamp(1.5 - Math.hypot(...old.map((v, c) => scene.rgba[q * 4 + c] - v)) / 40, 0, 1);
          for (let c = 0; t && c < 3; c++) scene.rgba[q * 4 + c] = clamp(scene.rgba[q * 4 + c] + (im.page[c] - old[c]) * t, 0, 255);
        }
      // 擦成透明的地方垫上原画
      for (let q = 0; q < scene.w * scene.h; q++) {
        const t = scene.rgba[q * 4 + 3] / 255;
        if (t === 1) continue;
        const c = look(im, (((q % scene.w) + 0.5) * im.w) / scene.w, ((((q / scene.w) | 0) + 0.5) * im.h) / scene.h);
        for (let k = 0; k < 3; k++) scene.rgba[q * 4 + k] = scene.rgba[q * 4 + k] * t + c[k] * (1 - t);
      }
      const was = scene.w === im.w && scene.h === im.h ? scene : unplace(scene, { W: im.w, H: im.h, x: 0, y: 0 }, im, im.w, im.h);
      return own ? ask({ was }) : was;
    },
    /** 挡在前面的 gone 拿走了（from 是拿走以后的样子），把后面被挡住的 kept 在 gap 里画完整。一张画不完分几张，k 是第几张；wrong 看画好的，说出 gone 里谁的地方没空出来。没有就返回 null：不是非要不可的，用的人自己照花纹补 */
    async behind(gap, gone, kept, from, k, wrong) {
      const title = `身后${k ? `-${k + 1}` : ''}`;
      const f = find(title);
      const past = book.behind?.[title];
      const has = (names, list) => list.every((e) => names.includes(e.name));
      // 自己改过的、自己做的照用；它画的，换了要拿走的人、要画完整的人就得重画
      const own = drawn(title);
      const ask = (o) => patch(title, gap, gone, (ink, at) => ASK.behind(ink, at(gone), at(kept)), { from, kept, wrong, ...o });
      if (f && (!own || (has(past.gone, gone) && has(past.kept, kept)))) {
        const got = await read(f);
        const was = got.w === im.w && got.h === im.h ? got : unplace(got, { W: im.w, H: im.h, x: 0, y: 0 }, im, im.w, im.h);
        return own && live ? ask({ was }) : was;
      }
      return live ? ask() : null;
    },
  };
}

const hash = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 16);
/** 图层文件夹里的账本：哪张色图涂了谁，是哪张画拆的 */
function ledger(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, '图层.json'), 'utf8'));
  } catch {
    return {};
  }
}
/** 画的大概样子：分成 64 格，每格中间一片的明暗。重新描稿、放大缩小都差不多，换了画就不一样。透明的地方垫什么底色都算一样 */
const glance = ({ w, h, rgba, clear }) =>
  Array.from({ length: 64 }, (_, k) => {
    let t = 0;
    for (let v = 0; v < 16; v++)
      for (let u = 0; u < 16; u++) {
        const q = Math.floor((((k >> 3) + 0.25 + (v + 0.5) / 32) * h) / 8) * w + Math.floor((((k & 7) + 0.25 + (u + 0.5) / 32) * w) / 8);
        t += clear?.[q] ? 128 : rgba[q * 4 + 1];
      }
    return Math.round(t / 256);
  });
const alike = (look, im) => glance(im).every((v, k) => Math.abs(v - look[k]) <= 24);
/** 这张画以前拆好的图层在哪：先看 dir 旁边，再看这台机器上最近拆过的。不给 im 就是所有拆好的 */
export const beside = (dir, im) => {
  const home = path.dirname(path.resolve(dir));
  const near = fs.existsSync(home) ? fs.readdirSync(home).filter((f) => f.endsWith('-图层')).map((f) => path.join(home, f)) : []; // prettier-ignore
  return [...new Set([...near, ...recent()])]
    .filter((d) => {
      const { look } = d === path.resolve(dir) ? {} : ledger(d);
      return look && (!im || alike(look, im));
    })
    .map((d) => path.relative('', d) || d);
};
const TRAIL = path.join(os.tmpdir(), 'codimg-play', '拆过的图层.json');
/** 最近在哪些文件夹里拆过图层，新的在前 */
function recent() {
  try {
    return JSON.parse(fs.readFileSync(TRAIL, 'utf8')).filter((d) => typeof d === 'string');
  } catch {
    return [];
  }
}
function mark(dir) {
  const here = path.resolve(dir);
  const all = recent();
  if (all[0] === here) return;
  fs.mkdirSync(path.dirname(TRAIL), { recursive: true });
  fs.writeFileSync(TRAIL, JSON.stringify([here, ...all.filter((d) => d !== here)].slice(0, 40)));
}

const safe = (name) => name.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40);

/** 画里哪儿有边：亮度变化有多陡，抹开一点，差一两个像素也看得出往哪边挪 */
function edges({ w, h, rgba }) {
  const g = new Float32Array(w * h);
  const y = (i) => rgba[i * 4] * 0.3 + rgba[i * 4 + 1] * 0.6 + rgba[i * 4 + 2] * 0.1;
  for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) g[j * w + i] = Math.min(60, Math.hypot(y(j * w + i + 1) - y(j * w + i - 1), y((j + 1) * w + i) - y((j - 1) * w + i)));
  const o = new Float32Array(w * h);
  for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) {
      const q = j * w + i;
      o[q] = (g[q] * 4 + (g[q - 1] + g[q + 1] + g[q - w] + g[q + w]) * 2 + g[q - w - 1] + g[q - w + 1] + g[q + w - 1] + g[q + w + 1]) / 16;
    } // prettier-ignore
  return o;
}

/** 色图里的一块块，换成原图像素 */
function blobs(map, im) {
  if (!map) return null;
  const [mark, size, deep] = parts(map.id, map.w, map.h);
  const box = size.map(() => [1e9, 1e9, -1, -1, 0, 0]);
  for (let i = 0; i < mark.length; i++) {
    const [b, x, y] = [box[mark[i]], i % map.w, (i / map.w) | 0];
    b[0] = Math.min(b[0], x);
    b[1] = Math.min(b[1], y);
    b[2] = Math.max(b[2], x + 1);
    b[3] = Math.max(b[3], y + 1);
    b[4] += x + 0.5;
    b[5] += y + 0.5;
  }
  const [kx, ky] = [im.w / map.w, im.h / map.h];
  return box
    .map(([a, b, c, d, sx, sy], k) => ({ l: a * kx, t: b * ky, r: c * kx, b: d * ky, x: (sx / size[k]) * kx, y: (sy / size[k]) * ky, n: size[k] * kx * ky, ink: deep[k]?.id }))
    .filter((e) => e.ink && e.n > 0.5);
}
