// 拂花：说明和准备工作。认出画里的草木和花（plant.mjs），花连着杆抠出来、补上身后（bunch.mjs），草叶一根根分开（blade.mjs）、排好前后（pack.mjs），交给网页去弯
import { createHash } from 'node:crypto';
import { deserialize, serialize } from 'node:v8';
import zlib from 'node:zlib';
import { traceImage } from '../../scripts/lib/pipeline.mjs';
import { signedDistance } from '../../scripts/lib/layers.mjs';
import { Sheet } from '../../scripts/lib/sheet.mjs';
import { MATTE } from '../matte.mjs';
import { look, plants, spot } from './plant.mjs';
import { blades, root, share } from './blade.mjs';
import { sound, whole } from './leaf.mjs';
import { cling, gather, wrap } from './bunch.mjs';
import { encode, pack } from './pack.mjs';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const hash = (d) => createHash('sha1').update(d).digest('hex');

export default {
  order: 15,
  name: '拂花',
  line: '画里的花和草能摸：手拂过去，草叶一根根弯开、晃几下站回来，花在茎上点头，花瓣一片片颤着，在光里透亮，飘出一点花粉；停手以后还是原来那张画',
  suits: '有花、有草、有长叶子的画，油画、水墨、插画、照片都行',
  takes: [1, 1],
  look: '手拂过草叶和花',
  proof: ['花草', '左边一种颜色一样能动的东西，带号码的圈是花；右边是它们全搬走以后露出来的样子。不该动的（人、衣服、远山）写进 still，漏了的花写进 flowers，漏了的草木用 grass 圈'],
  sounds: ['bed'],
  words: {
    zh: { hint: '用手拂过花和草', wind: '来一阵风' },
    en: { hint: 'Brush the flowers and the grass', wind: 'Send a breeze' },
  },
  async prepare({ arts, die, settle, render, cache, note }) {
    const s = settle({ flowers: 'auto', grass: [], still: [], bend: 1, glow: 1, auto: 12, once: false, seed: 1, title: undefined });
    for (const [k, lo, hi, say] of [['bend', 0.3, 2, '弯多少（1 是平常）'], ['glow', 0, 2, '花透多亮（1 是平常，0 不亮）']]) if (!(s[k] >= lo && s[k] <= hi)) die(`${k} 是${say}，${lo} 到 ${hi}。收到「${s[k]}」`); // prettier-ignore
    const { w, h, meta } = arts[0];
    const [W, H] = meta.from || [w, h]; // 坐标都照原图写，图太大时描的是缩小了的
    const K = Math.sqrt(clamp(w * h, 1e6, 1.6e6) / (w * h)); // 在这么大的画上找，够细了，再大只会更慢
    const G = (K * w) / W;
    const numbers = (v) => String(v).trim().split(/\s+/).map((t) => t.split(',').map(Number)); // prettier-ignore
    /** "x,y,宽,高" 或者绕一圈的点，原图像素 */
    const area = (k) => (v) => {
      const say = () => die(`${k} 里的「${v}」不对：写 "x,y,宽,高"，或者绕一圈的点 "x,y x,y x,y …"，单位是原图像素（${W}×${H}）`);
      const p = numbers(v);
      const [x, y, a, b] = p[0];
      const ring = p.length > 2 ? p : p.length === 1 && a > 0 && b > 0 ? [[x, y], [x + a, y], [x + a, y + b], [x, y + b]] : say(); // prettier-ignore
      if (ring.some((q) => q.length !== 2 || q.some((n) => !Number.isFinite(n)))) say();
      return ring.map((q) => q.map((n) => n * G));
    };
    const [grass, still] = ['grass', 'still'].map((k) => [].concat(s[k]).map(area(k)));
    const auto = s.flowers === 'auto';
    /** "x,y,半径"，后面可以接着写杆：从花托到根的几个点；写 "-" 是没有杆 */
    const list = auto
      ? null
      : [].concat(s.flowers).map((v, i) => {
          const none = /\s-\s*$/.test(String(v));
          const [c, ...stem] = numbers(String(v).replace(/\s-\s*$/, ''));
          const on = ([x, y]) => x >= 0 && x <= W && y >= 0 && y <= H;
          if (c.length !== 3 || !on(c) || !(c[2] > 0) || stem.length === 1 || stem.some((p) => p.length !== 2 || !on(p)))
            die(`flowers 第 ${i + 1} 个「${v}」不对：写 "x,y,半径"，圈住整朵花；后面空一格接着写花杆，从花托到根点四到六下："x,y,半径 x,y x,y x,y x,y"，没有杆写 "x,y,半径 -"。单位是原图像素（${W}×${H}）`);
          const [x, y, r] = c.map((n) => n * G);
          return { x, y, r, stem: none ? null : stem.length ? stem.map((p) => p.map((n) => n * G)) : undefined };
        });
    const im = await render(0, { scale: K });
    const mask = (rings) => rings.length && fence(rings, im.w, im.h);
    const [on, off] = [mask(grass), mask(still)];
    // 抠花、补身后最费时，单独存一份：只改草木的设定不用重来
    const own = !list || list.some((f) => f.stem === undefined); // 有要自己找的，草木怎么圈就有关系
    const flowers = await cache(['bloom-花', 5, MATTE, s.flowers, own && [s.grass, s.still]], async () => {
      const V = look(im);
      const found = list || spot(V, plants(V, { grass: on, still: off, yellow: false }), { still: off }).map(([x, y, r]) => ({ x, y, r }));
      const told = [];
      try {
        const B = await gather(im, V, plants(V, { grass: on, still: off }), found, { note, tell: (i, k) => told.push([i, k]) });
        return zlib.deflateRawSync(serialize({ B, found, told }), { level: 1 });
      } catch (e) {
        if (/模型/.test(e.message)) die(e.message);
        throw e;
      }
    });
    const saved = await cache(['bloom', 52, hash(flowers), s.grass, s.still], async () => {
      const { B, found, told } = deserialize(zlib.inflateRawSync(flowers));
      const V = { w: im.w, h: im.h, U: Math.sqrt(im.w * im.h) / 1000 };
      /* 花都搬走以后的画：草叶在它上头找，被花挡断的也是整根 */
      const bare = Uint8Array.from(im.rgba, (v, i) => (i % 4 < 3 ? Math.round(v + (B.empty[i] - v) * B.hole[i >> 2]) : 255));
      const Z = look({ ...im, rgba: bare });
      const plant = plants(Z, { grass: on, still: off });
      let leaves = await whole({ ...im, rgba: bare }, Z, plant, blades(Z, plant), note);
      let leaf = share(Z, leaves, plant);
      const rough = leaves.map((o) => ({ ...o })); // 分根和梢会把中线抽稀，先拿一份试，留下的还照密的分
      const good = sound(Z, root(Z, rough, plant), leaf, plant);
      if (good.length < leaves.length) leaf = share(Z, (leaves = good.map((o) => ({ body: o.body, S: leaves[rough.indexOf(o)].S }))), plant);
      root(Z, leaves, plant);
      cling(leaves, B.flowers, V);
      const P = pack(Z, bare, leaves, leaf, (i) => B.lift[i]);
      for (let i = 0; i < Z.N; i++) if (P.cards[P.front[i] - 1]?.level) B.over[i] = 0; // 横过去的草叶自己会动，不用再盖一层
      const F = wrap(B, V);
      const E = encode(Z, P);
      const plate = B.flowers.length ? plain(im, B) : null;
      const levels = [0, 1, 2].map((k) => P.cards.filter((c) => c.level <= k).length);
      const all = { spec: { grid: [im.w, im.h], levels, ...F.spec }, blobs: { ...E.blobs, ...F.blobs, ...(plate ? { plate } : {}) }, found, told, leaves: leaves.length, U: V.U };
      const parts = B.flowers.map((f) => ({ no: f.no, x: f.x, y: f.y, r: f.r, stem: f.stem, head: { ...f.head, shift: 0 }, stalk: f.stalk && { ...f.stalk, from: 0 } }));
      return zlib.deflateRawSync(serialize({ ...all, parts, front: P.front, bare }), { level: 1 });
    });
    const got = deserialize(zlib.inflateRawSync(saved));
    const { found, told, leaves, parts } = got;
    if (!leaves && !parts.length) die('没认出花草。画里的草木不是绿的，就用 grass 圈出来：--set \'grass=["x,y,宽,高"]\'；花写进 flowers："x,y,半径"。写法见 --help');
    const say = (p) => p.map((n) => Math.round(n / G)).join(',');
    const line = (f) => [say([f.x, f.y, f.r]), ...(parts.find((p) => found[p.no] === f || (p.x === f.x && p.y === f.y))?.stem || []).map(say)].join(' ');
    if (auto) note(found.length ? `自己找到 ${found.length} 朵花，只认得出四周都是叶子的，画里显眼的花漏了就自己圈。要增减就抄下来改：--set 'flowers=${JSON.stringify(found.slice(0, 40).map(line))}'${found.length > 40 ? '（小的没列出来）' : ''}` : '没找到花，只有草和叶会动。有花没认出来就写 flowers："x,y,半径"');
    found.forEach((p, i) => auto && p.r > 170 * got.U && note(`⚠ 第 ${i + 1} 朵（${say([p.x, p.y, p.r])}）很大，像是几朵挤在一起：看检查图「花草」，要是几朵，就一朵一个圈写进 flowers`));
    const which = (k) => told.filter((t) => t[1] === k).map((t) => t[0] + 1).join('、'); // prettier-ignore
    if (which('none')) note(`⚠ 第 ${which('none')} 朵圈里没认出花：圆心要落在花瓣上，半径刚好圈住整朵`);
    if (which('wide')) note(`⚠ 第 ${which('wide')} 朵认出来的比圈大得多：是圈小了就把半径写大，是连着旁边的叶子或别的花就不用管，圈外的已经切掉`);
    if (which('bare')) note(`第 ${which('bare')} 朵没找到花杆，只原地点头。看得见杆的，在 flowers 里那一朵后面接着写，从花托到根点四到六下："x,y,半径 x,y x,y x,y x,y"；真没有杆就写 "x,y,半径 -"`);
    if (which('thin')) note(`⚠ 第 ${which('thin')} 朵的花杆没抠出来：点要落在杆上，头一个点在花托，最后一个在根或者画边`);
    note(`能动的：花 ${parts.length} 朵（带杆的 ${parts.filter((p) => p.stalk).length} 朵），草叶 ${leaves} 根${leaves < 12 && !grass.length ? '。草木有点少，不是绿的草木用 grass 圈出来才会动' : ''}`);
    return {
      title: s.title,
      spec: { ...got.spec, bend: s.bend, glow: s.glow, auto: s.auto, once: s.once, seed: s.seed },
      blobs: got.blobs,
      proof: async () => proof(await render(0, { scale: K }), got),
      sounds: ({ use }) => ({ breeze: use('wind/trees 3', '风过草叶', 'bed'), brush: use('snow/brush 2.8', '手拂过草', 'bed') }),
    };
  },
};

/** 补好的那几块描成矢量，网页里不带图。洞外涂成一色，几乎不占地方。补的本来就糊一点，不用放大了描，省一分钟 */
function plain({ w, h }, { empty, hole, over }) {
  const deep = signedDistance(Uint8Array.from(hole, (v, i) => (v > 0 || over[i] ? 1 : 0)), w, h);
  const sum = [0, 0, 0, 0];
  for (let i = 0; i < w * h; i++) if (deep[i] > 0) sum[3]++, [0, 1, 2].forEach((c) => (sum[c] += empty[i * 4 + c]));
  const mean = sum.map((v) => Math.round(v / (sum[3] || 1)));
  const rgba = Uint8Array.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? 255 : deep[i >> 2] > -6 ? empty[i] : mean[i % 4]));
  return zlib.inflateRawSync(Buffer.from(traceImage({ w, h, rgba }, { detail: 'high', unify: 1, closeup: true, q: w * h > 1e6 ? 1 : 2 }).data, 'base64'));
}

/** 几圈点围住的地方 */
function fence(rings, w, h) {
  const on = new Uint8Array(w * h);
  for (const p of rings)
    for (let y = 0; y < h; y++) {
      const cut = [];
      p.forEach(([ax, ay], i) => {
        const [bx, by] = p[(i + 1) % p.length];
        if (ay > y + 0.5 !== by > y + 0.5) cut.push(ax + ((y + 0.5 - ay) / (by - ay)) * (bx - ax));
      });
      cut.sort((a, b) => a - b);
      for (let i = 0; i + 1 < cut.length; i += 2) on.fill(1, y * w + clamp(Math.round(cut[i]), 0, w), y * w + clamp(Math.round(cut[i + 1]), 0, w));
    }
  return on;
}

/** 核对图：左边一样一种颜色，花上写着号码，杆描成亮线；右边是它们全搬走以后的样子 */
function proof({ w, h, rgba }, { front, bare, parts, found }) {
  const S = new Sheet(w * 2, h);
  const put = (x, y, c) => S.rect(Math.round(x), Math.round(y), 1, 1, c);
  const left = Float32Array.from({ length: w * h * 3 }, (_, i) => rgba[((i / 3) | 0) * 4 + (i % 3)] * 0.45);
  const dye = (i, k, a) => [0, 1, 2].forEach((n) => (left[i * 3 + n] += a * (rgba[i * 4 + n] * 0.5 + (128 + 127 * Math.cos(k * 2.4 + n * 2.094)) * 0.5 - left[i * 3 + n])));
  for (let i = 0; i < w * h; i++) if (front[i]) dye(i, front[i] + 40, 0.6);
  for (const p of parts) for (const o of [p.stalk, p.head]) if (o) for (let q = 0; q < o.w * o.h; q++) if (o.a[q]) dye((o.y + ((q / o.w) | 0)) * w + o.x + (q % o.w), p.no, o.a[q] / 255);
  for (let i = 0; i < w * h; i++) {
    put(i % w, (i / w) | 0, left.subarray(i * 3, i * 3 + 3));
    put((i % w) + w, (i / w) | 0, bare.subarray(i * 4, i * 4 + 3));
  }
  const big = Math.max(2, Math.round(Math.sqrt(w * h) / 500));
  found.forEach(({ x, y, r }, k) => {
    for (let a = 0; a < 6.283; a += 0.6 / r) for (let d = 0; d < 2; d++) put(Math.min(w - 1, x + Math.cos(a) * (r + d)), y + Math.sin(a) * (r + d), [255, 240, 120]);
    S.text(k + 1, clamp(Math.round(x - String(k + 1).length * 2 * big), big, w - 9 * big), clamp(Math.round(y - 3 * big), big, h - 7 * big), [255, 255, 255], big);
  });
  return S;
}
