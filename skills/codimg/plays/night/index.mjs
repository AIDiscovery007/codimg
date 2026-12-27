// 奇妙夜的准备工作：照演员表把画里的人和东西剪下来，补好他们身后的地方，量出腿在哪、能弯的地方在哪。
// 交给网页的只有轮廓曲线、补画的矢量数据和一张演员表，画面还是从描稿现取
import { createHash } from 'node:crypto';
import zlib from 'node:zlib';
import { curves, islands, table } from '../cutout.mjs';
import { fill } from '../fill.mjs';
import { polygons, signedDistance } from '../../scripts/lib/layers.mjs';
import { crumbs, ghost, halo, lay } from '../../scripts/lib/split.mjs';
import { traceImage } from '../../scripts/lib/pipeline.mjs';
import { player, unpack } from '../../scripts/lib/render.mjs';
import { Sheet } from '../../scripts/lib/sheet.mjs';
import { arcs, encode, loops } from '../../scripts/lib/vec.mjs';

const ACTS = {
  walk: '自己走动',
  hop: '一蹦一跳',
  fly: '飞一圈',
  swim: '游一圈',
  ride: '开着走',
  float: '浮起来',
  lift: '抬头张望',
  sway: '来回摆',
  chew: '一张一合',
  turn: '转头看你',
  spin: '转圈',
  shake: '抖一抖',
  sleep: '睡觉',
  breathe: '微微起伏',
  still: '不动，只挡住从后面经过的人',
  crowd: '一群人，散开乱跑',
};
const BENT = new Set(['lift', 'sway', 'chew']); // 从 from 那里弯的
const FREE = new Set(['walk', 'hop', 'ride', 'crowd']); // 踩着地面走的
const ROAM = new Set(['walk', 'hop', 'ride', 'fly', 'swim']); // 会离开原地的，一群人另算
const SIDES = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] }; // from 可以只写哪一边
const WEAR = ['skirt', 'shorts', 'trousers', 'robe'];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const hex = (c) => '#' + c.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
const round = (v, n = 1) => Math.round(v * 10 ** n) / 10 ** n;

// 没写演员表就请模型看着画写一份。能选的动作和 ACTS 一样，说法照着「什么样的人合适」来写
const CASTING = `This picture is going to come alive like "Night at the Museum": when the lights go out, the figures in it move about; when the lights come back on, they are all in place again. Cast it. Answer with one JSON object and nothing else, no picture: {"kind", "cast": [{"name", "pose", "free", "faces", "atop", "act", "on", "from", "by", "lamp", "wear", "tall"}, …]}

kind: "people" for a photograph with real people in it, "photo" for any other photograph, "child" for a small child's drawing, "art" for anything else.

cast: what should move, the 18 most interesting ones at most: people and animals first, those who sit or lie included, then things. If any of them walks, hops or rides, add up to 8 more: the big things that stand on the same ground and could hide them (a sofa, a table together with what lies on it, a cart, a tree), as "still". List all of them from the back of the scene to the front: whatever covers part of something else, or lies on top of it, comes after it.
- name: a short description in Chinese that picks out exactly one thing by its look and its place in the picture (e.g. "戴红帽子的男孩（画面中下）"). Everything it holds, carries, wears or sits on (a book, a bag, a hat, a broom) belongs to it and gets no entry of its own, but a statue comes without its base and a portrait without its frame: say so in the name ("大理石雕像，不含底座（画面左侧）", "油画里的人，不含画框（画面左上）"). Every name is different.
- pose: only for a whole living person or animal, just what you see: "standing" (walking and running too), "crouching" (squatting, kneeling), "sitting" or "lying". Leave it out for statues, toys, portraits, heads and things.
- free: only with a pose: true if you can see all of it down to the feet, nothing is in front of it, the picture edge does not cut it, and it is not leaning on, holding on to or standing behind something that stays; otherwise false.
- faces: only for an entry with a head: "front", "half" (three-quarter view), "side" (profile) or "back".
- atop: if it sits, lies or stands on a thing rather than on the ground (a cat on a pile of books, a child on a bench): the exact name of that thing, which must be listed too, as "still" and before it.
- act, choose the one that fits:
  "walk": a person or animal whose whole body and feet are visible and who stands free on open ground (not seated, crouching or kneeling, not leaning, not holding on to something, not standing on a base, not cut off by the picture edge, not half hidden behind furniture, not taller than about 60% of the picture)
  "hop": a small creature, toy or little skeleton that could hop; also a cat, dog or other pet that sits or lies on open ground
  "ride": a small car, scooter, bicycle or cart together with its rider, whole, on an open road, seen from the side or from above
  "fly" / "swim": birds, insects, dragons in the air / fish and the like in water
  "float": balloons, lanterns, clouds, the sun or moon, small things that could hover
  "turn": a face, bust, portrait or statue that turns to look, seen from the front or nearly so
  "lift": a head that looks up, best for a head seen from the side; the head must be its own entry with "on" set to the name of its body
  "sway": something that hangs or grows or waves: flags, plants, hanging lamps, tails, an arm; add "from": "top" if it hangs from above, "bottom" if it grows from below; not for things fixed to a wall
  "chew": a lower jaw, with "on" set to the head
  "breathe": a body that stays where it is: seated, leaning, lying, cut off by the picture edge, or too large to walk
  "sleep": someone seated or lying who could doze off
  "crowd": eight or more small people standing close together on open ground, their bodies visible down to the feet: one entry for the whole group
  "still": something that never moves but stands in front of a mover, or that a walker could pass behind (a stall, cart, table, counter, pillar, tree, parked car), or a fixed light (candles, a fireplace, flames, a lit window)
- on: only for a moving part (head, arm, tail, jaw, flag in a hand): the exact name of the figure it belongs to, which must be listed too.
- by: only for "turn", how many degrees: 16 in a photo, 20 for a face that is already turned halfway to the side; otherwise leave it out.
- lamp: true for a thing that still glows when the lights are off (candle, lantern, street lamp, fire, glowing sign, lit window seen from outside), otherwise leave it out. The room's own lamps go out: leave it out for them.
- wear: only for a crowd, what most of them wear below the waist: "skirt", "shorts", "trousers" or "robe" (long dresses, kimonos, gowns).
- tall: only for a crowd, how many heads tall they are drawn, hair and feet included (small children 4, adults 7).

A figure that stays in its place gets two entries if its head is taller than about 8% of the picture: the body with "breathe" and the head (hair, face and neck) with "turn" or "lift" and "on". Do this for every such figure, not only for the main one. Smaller figures get one entry each, and a person or animal that walks, runs or hops about gets one entry, not two. Only list what is clearly visible; leave out parts smaller than about 3% of the picture's height.`;
const PLACE = `Look at the space in this picture. Answer with one JSON object and nothing else, no picture: {"indoor": true or false, "horizon": number or null}
indoor: whether the scene is inside a room.
horizon: how far down the picture the horizon line is, as a percentage of its height (0 = top edge, 100 = bottom edge; it may lie outside, e.g. -20), judged from how people and things shrink with distance. null if things far away are drawn as large as near ones (isometric or flat drawings).`;

export default {
  order: 2,
  name: '奇妙夜',
  line: '灯一关，画里的人和东西就活过来；手电筒照到谁，谁就装作没动；开灯，全都慌忙跑回原位',
  suits: '画里有几个人、动物、雕像、玩具的；只有一个主角、没有人的静物和风景也行',
  takes: [1, 1],
  cast: '写一份演员表最好看',
  proof: ['剪影', '上面左边标出剪了什么，右边是他们走开以后；下面一个个单看，紫红是没剪进来的。剪错了：自己圈的改坐标，--ai 找的改名字、改图层或自己圈'],
  poses: ['动作', '开着灯、镜头不动，每个演员往两头各动到最大，下面逐个放大。看接缝裂没裂、身后补得好不好'],
  files: ['shards.js'],
  words: {
    zh: { off: '关灯', on: '开灯', start: '关灯看看', night: '用手电筒照照看', after: '刚才什么都没发生。……对吧？', busy: '正在叫醒大家…' },
    en: { off: 'Lights off', on: 'Lights on', start: 'Try turning the lights off.', night: 'Look around with the torch.', after: 'Nothing happened. …Right?', busy: 'Waking everyone up…' },
  },
  split: '谁在哪、影子、眼睛、地面、空景',
  sounds: ['bed', 'step', 'off', 'on', 'voices'],
  /** 先剪一遍；和空景一比，发现谁手里还拿着东西没剪进来，就带上它再剪一遍 */
  async prepare(o) {
    const told = new Set();
    const once = { ...o, note: (s) => told.has(s) || (told.add(s), o.note(s)) };
    const got = await this.stage(once);
    return got.held ? this.stage(once, got.held) : got;
  },
  async stage({ arts, small, bg, given, die, settle, note, cache, layers }, held) {
    const art = arts[0];
    const BASE = {
      cast: [], floor: null, block: [], horizon: undefined, eyes: [], lamps: [], prank: null, moon: null, light: 1, night: 1, ink: null, line: null, auto: 8, seed: 1, title: undefined, want: '',
    }; // prettier-ignore
    const s = settle(BASE);
    // 拆好的图层：只告诉剪刀谁在哪、地面是哪一片，和人都走开以后是什么样。剪影照描稿的边剪，颜色也是描稿的
    const pic = { w: art.w, h: art.h, rgba: player.codimgRaster({ ...art, grain: null }, 1, 0, 0, art.w, art.h) };
    if (art.open) {
      // 透明底的画：人走开以后露出来的就是页面，先垫上页面底色
      const page = [1, 3, 5].map((c) => parseInt(bg.slice(c, c + 2), 16));
      Object.assign(pic, { page, clear: Uint8Array.from({ length: art.w * art.h }, (_, q) => (pic.rgba[q * 4 + 3] < 128 ? 1 : 0)) });
      for (let q = 0; q < pic.rgba.length; q += 4) for (let c = 0, t = pic.rgba[q + 3] / 255; c < 3; c++) pic.rgba[q + c] = pic.rgba[q + c] * t + page[c] * (1 - t);
    }
    const S = layers?.(pic);
    const began = Date.now();
    // 没写演员表：请模型看着画写一份，存在图层文件夹里。draft 是还没对过号的草稿，对完号再存一遍；以后就当成自己写的，
    // 想改就改，场景的设定也能写在里面（命令行里写的优先）
    let loose = false;
    let unseen = [];
    let file = {};
    if (S && Array.isArray(s.cast) && !s.cast.length) {
      const wish = s.want ? `\n\nThe person who asked for this said, in their own words: 「${s.want}」. Cast it so that they get what they ask for: whoever they name must be in it and do that, if the picture allows it.` : '';
      const { draft: raw, ...v } = (await S.json('演员表', CASTING + wish, draft).catch((e) => die(`演员表没有：${e.message}`))) || {};
      file = settle(BASE, `${S.dir}/演员表.json `, v) && v;
      for (const k of Object.keys(v)) if (k === 'cast' || !(k in given)) s[k] = v[k];
      loose = !!raw;
      if (s.want && !held && !S.asked.includes('演员表')) note(`  want 这次没用上，${S.dir}/ 里已经有演员表：想照它重新挑，删掉那里的 演员表.json，加 --ai 再跑`);
      if (loose && !s.cast.length) none();
    }
    /** 对过号的演员表存好，以后照它来 */
    function record() {
      const kept = s.cast.flatMap((c) => {
        const a = list.find((b) => b.name === c.name);
        const { on, ...rest } = c;
        return a ? [{ ...rest, act: a.act, ...(a.parent === undefined ? {} : { on }) }] : [];
      });
      if (!kept.length) return none();
      S.save('演员表', { ...file, cast: kept });
      note(`演员表（照着画写的，存在 ${S.dir}/演员表.json，想改就改它再跑）：${kept.map((c) => `${c.name} ${ACTS[c.act]}`).join('；')}${unseen.length ? `。画里没对上号、没用的：${unseen.join('、')}` : ''}`);
    }
    function none() {
      note(`画里没找到能动的人和东西，改成整张画碎成片飘起来。想再找一遍，就删掉 ${S.dir}/ 再跑`);
    }

    if (!Array.isArray(s.cast)) die('cast 要写成数组：[{ "name": …, "poly": …, "act": … }, …]');
    /** 该写数字的地方写了别的，网页里会悄悄变成 NaN，人就不见了 */
    const num = (v, where) => {
      const n = typeof v === 'string' && v.trim() ? +v : v;
      return typeof n === 'number' && Number.isFinite(n) ? n : die(`${where} 要写一个数，收到「${v}」`);
    };
    if (s.auto === false) s.auto = 0;
    for (const k of ['light', 'night', 'auto', 'seed', 'horizon', 'line']) if (s[k] !== null && s[k] !== undefined) s[k] = num(s[k], k);
    if (!(s.light > 0.3 && s.light < 3)) die('light 是手电筒的光圈大小，1 是默认，0.4 到 2.5');
    if (!['window', 'sky', null].includes(s.moon)) die('moon 只能写 window（屋里，窗格的影子）或 sky（屋外，云的影子）');
    const who = (c, i) => `第 ${i + 1} 个演员${c.name ? `「${c.name}」` : ''}`;
    const pts = (v, where, least = 1) => {
      const list = (Array.isArray(v) ? v.join(' ') : String(v)).trim().split(/[\s;]+/).map((p) => p.split(',').map(Number)); // prettier-ignore
      if (list.length < least || list.some((p) => p.length < 2 || !p.every(Number.isFinite))) die(`${where}的格式是 "x,y x,y …"，单位是原图像素，收到「${v}」`);
      return list;
    };
    const poly = (v, where) => {
      try {
        return polygons(v);
      } catch (e) {
        die(`${where}：${e.message}`);
      }
    };

    // 核对演员表
    const SHAPE = { name: '', act: 'shake', poly: null, minus: null, keep: null, loose: undefined, from: null, by: null, eyes: null, on: null, mirror: null, lamp: null, inside: null, face: null, foot: null, shadow: true, speed: 1, range: null, lit: null, voice: null, heads: null, tall: null, wear: null }; // prettier-ignore
    const list = s.cast.map((c, i) => {
      if (!c || typeof c !== 'object') die(`cast 的第 ${i + 1} 项要写成 { "name": …, "poly": …, "act": … }，收到「${c}」`);
      const at = who(c, i);
      const a = { ...SHAPE, ...c };
      for (const k of Object.keys(c)) if (!(k in SHAPE)) die(`${at}里不认识「${k}」，能写的是：${Object.keys(SHAPE).join('、')}`);
      if (!(a.act in ACTS)) die(`${at}的 act「${a.act}」不认识，能写的是：${Object.keys(ACTS).join('、')}`);
      if (a.poly) {
        poly(a.poly, at);
        if (BENT.has(a.act) && !a.from) die(`${at}要写 from：从哪里开始弯，"x,y"，或 "起点 终点"（起点不动，终点往外整个跟着转）`);
        if (a.act === 'crowd' && !a.heads?.length && !(S && a.name)) die(`${at}要写 heads：每个人的头，["左,上,右,下", …]`);
      } else if (!S) die(`${at}缺少 poly：沿着他的边粗略圈一圈，"x,y x,y …"。不想量坐标，就在 name 里写清楚是谁，再加 --ai，让 Nano Banana 3 照名字在画上找`);
      else if (!a.name) die(`${at}没写 poly，那就要写 name：是谁、在哪、长什么样，照着名字在画上找`);
      else if (s.cast.some((b, j) => j < i && b?.name === c.name)) die(`${at}和前面的人重名了，照名字找会分不清，换个说法`);
      if (a.lit !== null && !['freeze', 'home', 'keep', 'flee'].includes(a.lit)) die(`${at}的 lit 只能是 freeze（僵住）、home（恢复原样）、keep（照样动）、flee（逃开），收到「${a.lit}」`);
      if (a.face !== null && !['left', 'right'].includes(a.face)) die(`${at}的 face 只能是 left 或 right，收到「${a.face}」`);
      for (const k of ['by', 'mirror', 'speed', 'range', 'tall']) if (a[k] !== null) a[k] = num(a[k], `${at}的 ${k}`);
      return a;
    });
    for (const [i, a] of list.entries())
      if (a.on) {
        const p = list.findIndex((b) => b.name === a.on);
        if (p < 0 || p === i) die(`${who(a, i)}的 on 写的是「${a.on}」，${p < 0 ? '演员表里没有这个名字' : '就是他自己'}`);
        if (list.some((b, j) => j > p && b.name === a.on)) die(`${who(a, i)}长在「${a.on}」身上，可是有两个演员都叫这个名字`);
        a.parent = p;
      } else if (a.mirror !== null) die(`${who(a, i)}写了 mirror（倒影的水面在哪），还要用 on 写是谁的倒影`);
    // 恶作剧：开灯以后，有一样东西没放回原处。它也是个部件，平时长在 from 身上
    if (s.prank) {
      const c = { name: '', poly: null, minus: null, keep: null, loose: undefined, from: null, to: null, turn: 0, size: 1, on: null, ...s.prank };
      if (!(c.poly || (S && c.name)) || !c.to) die(`prank 要写 ${S ? 'name（拿走哪样东西，照名字找）或 ' : ''}poly（拿走哪样东西，圈一圈）和 to（放到哪，"x,y"）`);
      const find = (k) => {
        const p = c[k] ? list.findIndex((b) => b.name === c[k]) : undefined;
        if (p < 0) die(`prank 的 ${k} 写的是「${c[k]}」，演员表里没有这个名字`);
        if (k === 'from' && list[p]?.act === 'crowd') die('prank 的 from 不能是一群人，从单独写的演员身上拿');
        return p;
      };
      s.prank = { on: find('on'), to: pts(c.to, 'prank 的 to')[0], turn: c.turn, size: c.size, who: list.length };
      list.push({ ...SHAPE, name: c.name || '恶作剧', act: 'still', poly: c.poly, minus: c.minus, keep: c.keep, loose: c.loose, parent: find('from'), prop: true });
    }
    for (const [i, a] of list.entries())
      for (let k = a.parent, n = 0; k !== undefined; k = list[k].parent) if (n++ > list.length) die(`${who(a, i)}的 on 绕成了一圈，互相长在对方身上`);
    /** j 长在 i 身上（隔几层都算） */
    const below = (j, i) => {
      for (let k = list[j].parent; k !== undefined; k = list[k].parent) if (k === i) return true;
      return false;
    };
    /** 长在谁身上：一直找到主人 */
    const host = (k) => (list[k].parent === undefined ? k : host(list[k].parent));

    const D = table(art);
    const { K, U, W, H, L } = D;
    const N = W * H;
    // 每个像素归谁：0 是背景，之后按演员编号
    const owner = new Uint8Array(N);
    const soft = new Uint8Array(N); // 是他的影子，不是他：第几号影子
    const muls = [null, null]; // 每号影子比地面暗多少，照着除回去就是没影子的地面。1 号是剪影外面的碎渣，只能补
    const actors = [];
    const add = (o) => {
      actors.push(o);
      if (actors.length > 250) die('演员太多了，最多 250 个（一群人里每个头算一个）');
      return actors.length;
    };
    const claim = (p, id, over = true) => {
      if (!p) return;
      const k = over ? 0 : p.mul ? muls.push(p.mul) - 1 : 1;
      for (let j = 0; j < p.h; j++)
        for (let i = 0; i < p.w; i++) {
          const q = (p.y + j) * W + p.x + i;
          if (p.mask[j * p.w + i] && (over || !owner[q])) (owner[q] = id), (soft[q] = k);
        }
    };
    const area = (p) => p.mask.reduce((t, v) => t + v, 0) / (K * K);

    const ask = async (what, job) => {
      try {
        return await job;
      } catch (e) {
        note(`⚠ ${what}没拆成，这次用不联网的老办法：${e.message}`);
        return null;
      }
    };
    const casts = (a) => a.name && a.shadow === true && (FREE.has(a.act) || a.act === 'fly'); // 影子要跟着走的；浮在半空的，影子本来就留在原处
    const [shadows, looks] = S && list.length ? await found() : [];

    // 剪。写在后面的在前面，挂在别人身上的（下巴）归自己
    const pieces = list.map((a, i) => {
      const p = D.cut(a);
      for (const e of held || []) {
        if (!p || e.name !== a.name) continue;
        Object.assign(p, join(p, e.p));
        const [id, size] = islands(p.w, p.h, (q) => !p.mask[q]); // 夹在里面的几条细缝也是他的
        const open = new Set([0]);
        for (let q = 0; q < p.mask.length; q++) if (q % p.w === 0 || (q + 1) % p.w === 0 || q < p.w || q >= p.mask.length - p.w) open.add(id[q]);
        for (let q = 0; q < p.mask.length; q++) if (!open.has(id[q]) && size[id[q]] < 0.05 * area(e.p) * K * K) p.mask[q] = 1;
      }
      if (!p || area(p) < (a.shape ? 3 : 10) * U * U) die(a.shape ? `${who(a, i)}在画里太小了，剪不出来` : `${who(a, i)}的圈里没剪出东西，看看坐标对不对`);
      return p;
    });
    // 照名字找来的部件只该有一块：同样肤色的手常常被一起算进头里，零碎的还给主人。
    // 要走开的人，离得远的小碎块是多涂的，留在原地：不然窗角会跟着他满屏飞
    list.forEach((a, i) => {
      if (!a.shape || (a.parent === undefined && !ROAM.has(a.act))) return;
      const p = pieces[i];
      const [id, size] = islands(p.w, p.h, (q) => p.mask[q]);
      const most = Math.max(...size.slice(1));
      if (a.parent === undefined && most < 0.7 * size.reduce((t, n) => t + n)) return; // 本来就是好几样
      const off = size.map((n, k) => k > 0 && n < (a.parent === undefined ? 0.15 : 0.4) * most);
      if (a.parent === undefined && off.some(Boolean)) {
        const box = size.map(() => [1e9, 1e9, -1e9, -1e9]);
        id.forEach((k, q) => k && [q % p.w, (q / p.w) | 0].forEach((v, c) => ((box[k][c] = Math.min(box[k][c], v)), (box[k][c + 2] = Math.max(box[k][c + 2], v)))));
        const [x, y, X, Y] = box[size.indexOf(most, 1)];
        off.forEach((v, k) => (off[k] = v && Math.max(box[k][0] - X, x - box[k][2], box[k][1] - Y, y - box[k][3]) > 0.3 * Math.max(X - x, Y - y)));
      }
      if (!off.some(Boolean)) return;
      const only = (keep) => D.trim({ ...p, mask: p.mask.map((v, q) => (v && !off[id[q]] === keep ? 1 : 0)) });
      if (a.parent !== undefined) pieces[a.parent] = { ...pieces[a.parent], ...join(pieces[a.parent], only(false)) };
      pieces[i] = { ...p, ...only(true) };
    });
    // 两个名字在画里找到的是同一块：只留写在后面的
    for (let i = list.length - 1; i >= 0; i--) {
      if (!list[i].shape || list[i].act === 'crowd' || beneath(i, pieces)) continue;
      const lent = list.some((b) => b.prop) && beneath(i, pieces.map((p, j) => (list[j].prop ? { ...p, mask: new Uint8Array(p.mask.length) } : p)));
      note(lent ? `  「${list[i].name}」拿去做 prank 了，夜里自己不动` : `  「${list[i].name}」和写在后面的人在画里是同一块，只留一个`);
      list.splice(i, 1);
      pieces.splice(i, 1);
      const next = (k) => (k === i ? undefined : k > i ? k - 1 : k);
      for (const a of list) a.parent = next(a.parent);
      if (s.prank) for (const k of ['who', 'on']) s.prank[k] = next(s.prank[k]);
    }
    // 主人身上紧挨着部件的零星碎块（尾巴边的一撮毛、头饰伸在圈外的尖）是那个部件的：不然部件一动，它还留在原地
    list.forEach((a, i) => {
      const kids = list.map((_, k) => k).filter((k) => list[k].parent === i);
      if (!kids.length || a.act === 'crowd') return;
      const p = pieces[i];
      const own = p.mask.slice();
      for (const k of kids) stamp(own, p, pieces[k], 0);
      const [id, size] = islands(p.w, p.h, (q) => own[q]);
      const most = Math.max(...size.slice(1), 0);
      const near = size.map(() => new Map());
      const r = Math.ceil(1.5 * U * K);
      for (const k of kids) {
        const q = pieces[k];
        const tiny = Math.min(0.05 * most, 0.12 * area(q) * K * K);
        const has = (X, Y) => X >= q.x && Y >= q.y && X < q.x + q.w && Y < q.y + q.h && q.mask[(Y - q.y) * q.w + X - q.x];
        for (let j = Math.max(0, q.y - r - p.y); j < Math.min(p.h, q.y + q.h + r - p.y); j++)
          for (let u = Math.max(0, q.x - r - p.x); u < Math.min(p.w, q.x + q.w + r - p.x); u++) {
            const n = id[j * p.w + u];
            if (!n || size[n] > tiny) continue;
            const [X, Y] = [p.x + u, p.y + j];
            if (has(X - r, Y) || has(X + r, Y) || has(X, Y - r) || has(X, Y + r)) near[n].set(k, (near[n].get(k) || 0) + 1);
          }
      }
      const to = near.map((m) => [...m].sort((a, b) => b[1] - a[1])[0]?.[0]);
      for (const k of new Set(to.filter((k) => k !== undefined))) {
        const bit = D.trim({ ...p, mask: own.map((v, q) => (v && to[id[q]] === k ? 1 : 0)) });
        pieces[k] = { ...pieces[k], ...join(pieces[k], bit) };
        stamp(p.mask, p, bit, 0);
      }
    });
    // 部件压着主人，写在后面的压着前面的：被压住的像素归上面那个，下面那个该露出身子的地方另外补
    const whole = pieces.map((p) => ({ ...p, mask: p.mask.slice() }));
    list.forEach((a, i) => {
      if (a.act !== 'crowd') pieces[i] = beneath(i, whole);
      const prop = list.findIndex((b) => b.prop);
      if (!pieces[i] && prop >= 0 && beneath(i, whole.map((p, j) => (j === prop ? { ...p, mask: new Uint8Array(p.mask.length) } : p)))) die(`${who(a, i)}整个被 prank 拿走了：prank 只能拿他身上的一样东西（帽子、扇子、玩具），圈小一点`); // prettier-ignore
      if (!pieces[i]) die(`${who(a, i)}整个被写在后面的人盖住了，看看两个人的圈是不是重了`);
    });
    const taken = new Uint8Array(N); // 被哪个演员剪走了
    for (const p of whole) for (let j = 0; j < p.h; j++) for (let u = 0; u < p.w; u++) if (p.mask[j * p.w + u]) taken[(p.y + j) * W + p.x + u] = 1;
    // 被前面的人挡住一大截：两个里谁走开，都会露出一道断口。模型挑的动作就换成留在原处的，自己写的提醒一句
    list.forEach((a, i) => {
      if (a.parent !== undefined || a.act === 'crowd') return;
      const [n, j] = bitten(i);
      const gone = n > 0.2 ? [i, j].filter((k) => ROAM.has(list[k].act)) : [];
      if (loose) for (const k of gone) list[k].act = 'breathe';
      else if (gone.length && !(S && a.shape)) note(`⚠ ${who(a, i)}有 ${Math.round(n * 100)}% 的边被「${list[j].name || `第 ${j + 1} 个演员`}」挡着，${gone.length > 1 ? '谁' : `「${list[gone[0]].name || `第 ${gone[0] + 1} 个演员`}」`}走开都会露出断口：留在原处（breathe、turn、lift），或者两个圈成一个演员`);
    });
    if (loose) record();
    list.forEach((a, i) => check(a, i, pieces[i]));
    const big = list.flatMap((a, i) => (a.eyes && s.eyes !== false && !FREE.has(a.act) && pts(a.eyes, who(a, i))[0].length < 3 && Math.min(pieces[i].w, pieces[i].h) / K > 0.24 * Math.min(art.w, art.h) ? [a.name || who(a, i)] : []));
    if (big.length) note(`  脸大的（${big.join('、')}）：eyes 写成 "x,y,眼睛的半宽"，黑里亮起来的就是画里那双眼睛`);

    const skins = []; // 被压住的地方要补身子的演员
    const lights = [].concat(s.lamps).map((l) => (typeof l === 'string' ? bulb(l, 'lamps') : { ...bulb(l.at, 'lamps'), ...(l.color ? { color: l.color } : {}) }));
    const cells = []; // 图集里的格子：剪影和影子
    const cell = (p) => {
      cells.push(p.all ? { ...p, mask: p.all } : p);
      return cells.length - 1;
    };
    const home = (p) => [p.x / K, p.y / K, p.w / K, p.h / K].map((v) => round(v, 3));
    const ids = new Map(); // 演员表里的第几个 → actors 里的第几个
    list.forEach((a, i) => {
      const p = pieces[i];
      if (a.act === 'crowd') return crowd(a, i, p);
      const box = home(p);
      const foot = a.foot ? pts(a.foot, `${who(a, i)}的 foot`)[0] : soles(p);
      const o = {
        name: a.name,
        act: a.act,
        cell: cell(p),
        home: box,
        foot: foot.map((v) => round(v)),
        speed: a.speed,
        bulk: round(Math.sqrt(area(p))),
      };
      const id = add(o);
      ids.set(i, id - 1);
      if (p.all && !(a.shape && a.act === 'still')) skins.push({ id: id - 1, p }); // 不动的，被挡住的地方空景里有
      claim(p, id);
      claim(p.scrap, id, false);
      if (a.by !== null) o.by = a.by;
      if (a.range !== null) o.range = a.range;
      if (a.lit) o.lit = a.lit;
      if (a.face) o.face = a.face === 'left' ? -1 : 1;
      const near = (list, k, far) => {
        const [x, y, w, h] = box;
        const out = list.find(([u, v]) => Math.max(x - u, u - x - w, y - v, v - y - h) > far * Math.max(w, h));
        if (out) note(`⚠ ${who(a, i)}的 ${k}「${out.slice(0, 2)}」离他很远（他在 ${box.map(Math.round).slice(0, 2)} 到 ${[x + w, y + h].map(Math.round)}），坐标多半看错了`);
        return list;
      };
      if (a.foot) near([foot], 'foot', 0.6);
      if (a.from in SIDES) o.from = [rim(p, a.from)];
      else if (a.from) o.from = near(pts(a.from, `${who(a, i)}的 from（也能写 top、bottom、left、right）`), 'from', 0.8);
      else if (BENT.has(a.act)) o.from = [hinge(a, p) || rim(p, 'bottom')];
      if (a.eyes) o.eyes = near(pts(a.eyes, `${who(a, i)}的 eyes`), 'eyes', 0.08);
      if (a.mirror !== null) o.mirror = +a.mirror;
      if (a.lamp) lights.push({ ...(a.lamp === true ? shine(p) : bulb(a.lamp, `${who(a, i)}的 lamp`)), on: id - 1 });
      if (a.inside) {
        const all = poly(a.inside, `${who(a, i)}的 inside`);
        if (all.length > 1) die(`${who(a, i)}的 inside 只能圈一块，收到 ${all.length} 块`);
        o.inside = all[0];
        if (o.inside.length > 24) die(`${who(a, i)}的 inside 有 ${o.inside.length} 个点，最多 24 个，圈粗一点就行`);
      }
      if (a.parent !== undefined) o.on = a.parent;
      if (FREE.has(a.act)) o.legs = legs(p);
      if (a.shadow !== false && (FREE.has(a.act) || a.act === 'fly' || typeof a.shadow === 'string')) {
        const q = typeof a.shadow === 'string' ? lasso(a.shadow) : fall(shadows?.get(a.name), p) || shade(p, soles(p));
        if (q) {
          const t = neat(q, p, FREE.has(a.act));
          const [w, h] = [t.w + 2, t.h + 2];
          const m = new Uint8Array(w * h);
          for (let j = 0; j < t.h; j++) m.set(t.mask.subarray(j * t.w, (j + 1) * t.w), (j + 1) * w + 1);
          const thick = signedDistance(m, w, h).reduce((r, v) => Math.max(r, v), 0) / K; // 最粗的地方有多粗：傍晚斜着的长影子很细，边化开太多就没了
          let [all, under] = [0, 0];
          for (let k = 0; k < t.mask.length; k++) if (t.mask[k]) all++, (under += t.x + (k % t.w) >= p.x && t.x + (k % t.w) < p.x + p.w);
          o.shade = { cell: cell(t), home: home(t), mul: t.mul.map((v) => round(v, 3)), soft: round(clamp(thick * 0.32, 1.5, 16)), ...(under > all * 0.55 ? {} : { cast: 1 }) }; // cast：斜斜拖在一边的，他转身时影子还朝着老方向，光没有动
          claim(q, id, false);
        }
      }
    });
    // 谁在谁前面，平时看脚站在哪。可是蛋糕上的蜡烛、抱在怀里的猫，脚比身后的人高，照样挡着他：
    // 补出来的身子有一截在谁底下，谁就得画在上面，deep 是为这个要往前挪多少
    const stack = () =>
      list.forEach((a, i) => {
        if (a.parent !== undefined || a.act === 'crowd') return;
        const o = actors[ids.get(i)];
        let deep = 0;
        list.forEach((b, j) => {
          if (j >= i || b.parent !== undefined || b.act === 'crowd' || !covers(j, i)) return;
          const q = actors[ids.get(j)];
          deep = Math.max(deep, q.foot[1] + (q.deep || 0) + 0.1 - o.foot[1]);
        });
        o.deep = deep ? round(deep) : undefined;
      });
    stack();
    // 斜着放的房子、推车，底边一头高一头低，站在它前面还是后面要看脚下那一处的底边。画里就和这条底边对不上的，还是只看脚
    list.forEach((a, i) => {
      if (a.act !== 'still' || a.parent !== undefined || a.prop) return;
      const o = actors[ids.get(i)];
      const base = !o.deep && sill(pieces[i]);
      if (!base) return;
      const low = (x) => { const k = base.findIndex((p) => p[0] >= x); if (k < 1) return (k ? base.at(-1) : base[0])[1]; const [p, q] = [base[k - 1], base[k]]; return p[1] + ((q[1] - p[1]) * (x - p[0])) / (q[0] - p[0]); }; // prettier-ignore
      if (list.some((b, j) => j < i && b.parent === undefined && b.act !== 'crowd' && covers(j, i) && actors[ids.get(j)].foot[1] > low(actors[ids.get(j)].foot[0]))) return;
      o.base = base;
    });
    for (const o of actors) if (o.on !== undefined) o.on = ids.get(o.on);
    if (s.prank) {
      s.prank.who = ids.get(s.prank.who);
      s.prank.on = ids.get(s.prank.on);
    }
    // 提着的灯：灯走了，画在墙上的那圈光也要跟着没
    for (const l of lights) if (l.on !== undefined && actors[l.on].act !== 'still') glow(l);
    lights.sort((a, b) => (b.on !== undefined) - (a.on !== undefined) || b.r - a.r);
    if (lights.length > 16) note(`  灯最多亮 16 盏，最小的 ${lights.splice(16).length} 盏没点`);

    // 眼睛：归长着它的那个人。写了 eyes 的照写的，写 false 的不要
    if (looks) {
      const mine = new Map();
      for (const e of looks) {
        const id = owner[clamp(Math.floor(e.y * K), 0, H - 1) * W + clamp(Math.floor(e.x * K), 0, W - 1)];
        const fit = (e.r - e.l) / Math.max(0.1, e.b - e.t);
        if (id && fit < 6 && fit > 0.2) (mine.get(id) || mine.set(id, []).get(id)).push(e);
      }
      for (const [id, all] of mine) {
        const o = actors[id - 1];
        const i = [...ids].find(([, n]) => n === id - 1)?.[0];
        if (o.act === 'sleep' || (i !== undefined && list[i].eyes !== null)) continue;
        if (o.head && all.length < 2) continue; // 一群人里的小脸只看清一只，不如照脸的位置估
        all.sort((a, b) => b.n - a.n);
        const two = all.slice(0, 2).filter((e) => e.n > all[0].n * 0.2);
        if (two[1] && Math.hypot(two[0].x - two[1].x, two[0].y - two[1].y) > 7 * Math.max(...two.map((e) => e.r - e.l))) two.pop(); // 一群鸽子算一个演员，这是两只鸽子的
        const big = Math.max(...two.map((e) => e.r - e.l)) / 2;
        o.eyes = two.map((e) => [round(e.x), round(e.y), ...(big > 6 * U && !o.head ? [round((e.r - e.l) / 2)] : [])]);
      }
    }

    /** 照名字拆：没写 poly 的是谁、他们的影子、眼睛、一群人里每个头 */
    async function found() {
      const need = list.filter((a) => !a.poly);
      const inside = (a) => list.filter((b) => b.parent !== undefined && list[b.parent] === a && b.name).map((b) => b.name);
      const [shape, dark, looks, place, ...tops] = await Promise.all([
        need.length ? S.who(need.map((a) => ({ name: a.name, without: inside(a), laden: a.act === 'still' && !a.lamp }))).catch((e) => die(`剪影没拆成：${e.message}${e.file ? '' : '。再跑一次会接着做，拆好的不用重来'}`)) : null,
        ask('影子', S.shadows([...new Set(list.filter(casts).map((a) => a.name))])),
        s.eyes === false ? null : ask('眼睛', S.eyes()),
        s.horizon === undefined || !s.moon ? ask('地平线', S.json('场景', PLACE)) : null,
        ...list.map((a) => (a.act === 'crowd' && !a.heads?.length ? S.heads(a.name).catch((e) => (loose ? null : die(`「${a.name}」里每个头在哪没拆成：${e.message}`))) : null)),
      ]);
      if (s.horizon === undefined && Number.isFinite(place?.horizon) && Math.abs(place.horizon) <= 200) s.horizon = round((place.horizon / 100) * art.h);
      if (typeof place?.indoor === 'boolean') s.moon ??= place.indoor ? 'window' : 'sky';
      for (const a of need) a.shape = shape.get(a.name);
      const lost = need.filter((a) => !a.shape);
      const never = lost.filter((a) => shape.never.includes(a.name)); // 这次没联网，图层里也没有
      if (never.length) die(loose ? `上次没拆完，${S.dir} 里只有演员表的草稿：加 --ai 接着拆` : `${who(never[0], list.indexOf(never[0]))}没写 poly，${S.dir} 里也没有他的剪影：加 --ai 再跑一次，只会去认没认过的；或者自己写 poly`); // prettier-ignore
      if (lost.length && !loose) die(`${who(lost[0], list.indexOf(lost[0]))}在画里没认出来：name 换个说法，写清楚在哪、长什么样，加 --ai 再跑；或者自己写 poly`);
      if (loose) {
        // 模型自己写的演员表，自己对不上的就不要了；站不住脚的改成原地动
        list.forEach((a, i) => (a.tops = tops[i]));
        for (let i = list.length - 1; i >= 0; i--) if (!list[i].shape) list.splice(i, 1);
        tops.length = 0;
        for (const a of list) {
          const p = list.findIndex((b) => b.name === a.on);
          a.parent = p < 0 ? undefined : p;
          if (a.act === 'crowd' && (a.tops?.length || 0) < 4) (a.act = 'breathe'), (a.tops = null);
          tops.push(a.tops);
          delete a.tops;
          const [x, y, X, Y] = D.extent(a.shape);
          const cut = x < 2 * U || y < 2 * U || X > art.w - 2 * U || Y > art.h - 2 * U;
          if ((ROAM.has(a.act) && cut) || (FREE.has(a.act) && a.act !== 'crowd' && Y - y > art.h * 0.6)) a.act = 'breathe';
        }
        unseen = lost.map((a) => a.name);
      }
      list.forEach((a, i) => {
        if (!tops[i]) return;
        const high = tops[i].map((e) => e.b - e.t).sort((x, y) => x - y)[tops[i].length >> 1];
        a.heads = tops[i].filter((e) => e.b - e.t > high * 0.4 && e.r - e.l > high * 0.25).map((e) => [e.l, e.t, e.r, e.b].map((v) => round(v)).join(','));
        if (!a.heads.length) die(`${who(a, i)}里没找到头：自己写 heads，["左,上,右,下", …]`);
      });
      const bare = list.find((a) => a.act === 'crowd' && !a.heads?.length);
      if (bare) die(`${who(bare, list.indexOf(bare))}里每个头在哪，${S.dir} 里没有：加 --ai 再跑一次，或者自己写 heads，["左,上,右,下", …]`);
      if (S.asked.length) note(`拆图层：Nano Banana 3 看了 ${S.asked.length} 遍（${S.asked.join('、')}），${Math.round((Date.now() - began) / 1000)} 秒`);
      return [dark, looks];
    }

    /** 立在地上的东西底边什么走向：剪影下面三成半，从左脚到右脚最靠下的那条折线。平的就不用写 */
    function sill(p) {
      const line = [];
      for (let u = 0; u < p.w; u++)
        for (let j = p.h - 1; j >= p.h * 0.65; j--)
          if (p.mask[j * p.w + u]) {
            while (line.length > 1 && (line.at(-1)[0] - line.at(-2)[0]) * (j - line.at(-2)[1]) - (line.at(-1)[1] - line.at(-2)[1]) * (u - line.at(-2)[0]) >= 0) line.pop();
            line.push([u, j]);
            break;
          }
      // 两头陡得立起来的是桌腿、树干自己的边，不是底边：只露一条腿的桌子，底边就到这条腿的脚下为止
      const steep = ([u, j], [v, k]) => Math.abs(k - j) > 1.5 * Math.abs(v - u);
      while (line.length > 1 && steep(line[0], line[1])) line.shift();
      while (line.length > 1 && steep(line.at(-1), line.at(-2))) line.pop();
      const high = line.map(([, j]) => j);
      if (line.length < 2 || Math.max(...high) - Math.min(...high) < 0.06 * p.h) return null;
      const keep = line.filter(([u], i) => !i || i === line.length - 1 || u - line[i - 1][0] > 0.03 * p.w);
      return keep.map(([u, j]) => [round((p.x + u) / K), round((p.y + j + 1) / K)]);
    }

    /** 第 j 个（连同长在他身上的）补出来的身子，有没有一截在第 i 个（连同长在他身上的）底下 */
    function covers(j, i) {
      const kin = (r) => list.map((_, k) => k).filter((k) => k === r || below(k, r));
      const under = kin(j).map((k) => pieces[k]).filter((p) => p?.all); // prettier-ignore
      const over = kin(i).map((k) => whole[k]);
      return under.some((p) =>
        over.some((q) => {
          for (let y = Math.max(p.y, q.y); y < Math.min(p.y + p.h, q.y + q.h); y++)
            for (let x = Math.max(p.x, q.x); x < Math.min(p.x + p.w, q.x + q.w); x++) {
              const at = (y - p.y) * p.w + x - p.x;
              if (p.all[at] && !p.mask[at] && q.mask[(y - q.y) * q.w + x - q.x]) return true;
            }
          return false;
        }),
      );
    }

    /** 剪影最靠哪一边的那个点 */
    function rim(p, side) {
      const [dx, dy] = SIDES[side];
      const deep = 0.06 * (dx ? p.w : p.h);
      let [n, sx, sy] = [0, 0, 0];
      for (let j = 0; j < p.h; j++)
        for (let i = 0; i < p.w; i++) {
          const far = dx > 0 ? p.w - 1 - i : dx < 0 ? i : dy > 0 ? p.h - 1 - j : j;
          if (p.mask[j * p.w + i] && far <= deep) (sx += i), (sy += j), n++;
        }
      return [round((p.x + sx / n) / K), round((p.y + sy / n) / K)];
    }

    /** 没写 from 的部件：从他和主人挨着的地方弯。下巴张开的那头在外面，合页在挨着主人最里面的那头 */
    function hinge(a, p) {
      if (a.parent === undefined) return null;
      const q = whole[a.parent];
      const r = Math.ceil(2 * U * K);
      const at = [];
      for (let j = 0; j < p.h; j++)
        for (let i = 0; i < p.w; i++) {
          if (!p.mask[j * p.w + i]) continue;
          const [u, v] = [p.x + i - q.x, p.y + j - q.y];
          if ([[r, 0], [-r, 0], [0, r], [0, -r]].some(([a, b]) => u + a >= 0 && v + b >= 0 && u + a < q.w && v + b < q.h && q.mask[(v + b) * q.w + u + a])) at.push([p.x + i, p.y + j]); // prettier-ignore
        }
      if (at.length < 2) return null;
      let use = at;
      if (a.act === 'chew') {
        const root = list[a.parent].parent === undefined ? q : whole[list[a.parent].parent];
        const [cx, cy] = [root.x + root.w / 2, root.y + root.h / 2];
        use = at.map((e) => ({ e, d: Math.hypot(e[0] - cx, e[1] - cy) })).sort((m, n) => m.d - n.d).slice(0, Math.ceil(at.length * 0.12)).map((m) => m.e); // prettier-ignore
      }
      return [0, 1].map((c) => round(use.reduce((t, e) => t + e[c], 0) / use.length / K));
    }

    /** 拆出来的影子：照描稿的边剪，人身上的不算。模型有时照着人影想象一块，画里那儿并不暗、不只是暗还变了色、也不挨着脚的不要 */
    function fall(shape, p) {
      const q = shape && D.cut({ shape, loose: 2.4 * U });
      if (!q) return null;
      const r = Math.ceil(4 * U * K);
      let near = false;
      for (let j = 0; j < q.h; j++)
        for (let i = 0; i < q.w; i++) {
          const [X, Y] = [q.x + i, q.y + j];
          const [u, v] = [X - p.x, Y - p.y];
          if (owner[Y * W + X] || (u >= 0 && v >= 0 && u < p.w && v < p.h && p.mask[v * p.w + u])) q.mask[j * q.w + i] = 0;
          else if (q.mask[j * q.w + i] && v > p.h * 0.75) near ||= [[0, 0], [r, 0], [-r, 0], [0, -r]].some(([a, b]) => u + a >= 0 && v + b >= 0 && u + a < p.w && v + b < p.h && p.mask[(v + b) * p.w + u + a]); // prettier-ignore
        }
      const t = near && D.trim(q);
      const mul = t && dusk(t, null);
      if (!mul || mul[0] * 0.3 + mul[1] * 0.6 + mul[2] * 0.1 >= 0.95) return null;
      const tint = Math.max(...mul) / Math.min(...mul);
      return tint < 2.2 ? { ...t, mul, flat: tint > 1.3 && plain(t) } : null;
    }

    /** 平涂的影子：整块差不多一个颜色 */
    function plain(q) {
      const n = new Map();
      for (let j = 0; j < q.h; j++)
        for (let i = 0; i < q.w; i++) {
          const k = q.mask[j * q.w + i] ? L[(q.y + j) * W + q.x + i] : -1;
          if (k >= 0) n.set(k, (n.get(k) || 0) + 1);
        }
      const all = [...n].sort((a, b) => b[1] - a[1]);
      const [r, g, b] = D.rgb.subarray(all[0][0] * 3);
      const same = all.reduce((t, [k, v]) => t + (Math.hypot(D.rgb[k * 3] - r, D.rgb[k * 3 + 1] - g, D.rgb[k * 3 + 2] - b) < 16 ? v : 0), 0);
      return same > 0.6 * all.reduce((t, [, v]) => t + v, 0);
    }

    /**
     * 跟着他走的影子。画里那块整整齐齐的照用；被砖缝、石头切碎的，离开原地就像一摊污渍跟着跑，换成脚下的一个椭圆。
     * 颜色也收一收：草地上发青的影子，走到石板路上就成了紫的；平涂的画，影子就是那个颜色，照用。天上飞的没有脚下，形状照用
     */
    function neat(q, p, afoot) {
      const mid = q.mul[0] * 0.3 + q.mul[1] * 0.6 + q.mul[2] * 0.1;
      const mul = q.flat ? q.mul : q.mul.map((v) => clamp(v, mid * 0.94, mid * 1.06));
      if (!afoot) return { ...q, mul };
      const r = Math.max(2, Math.sqrt(p.w * p.h) * 0.04);
      const pad = Math.ceil(r * 2) + 1;
      const [w, h] = [q.w + pad * 2, q.h + pad * 2];
      const m = new Uint8Array(w * h);
      let [n, sx, sy, xx, yy] = [0, 0, 0, 0, 0];
      for (let j = 0; j < q.h; j++)
        for (let i = 0; i < q.w; i++) {
          if (!q.mask[j * q.w + i]) continue;
          m[(j + pad) * w + i + pad] = 1;
          n++, (sx += q.x + i), (sy += q.y + j), (xx += (q.x + i) ** 2), (yy += (q.y + j) ** 2);
        }
      const move = (m, d) => signedDistance(m, w, h).map((v) => (v > d ? 1 : 0));
      const even = move(move(move(move(m, -r), r), r), -r); // 小缝填上，再把细的磨掉
      let [both, any] = [0, 0];
      for (let k = 0; k < m.length; k++) (both += m[k] & even[k]), (any += m[k] | even[k]);
      const [, size] = islands(w, h, (k) => m[k]);
      const main = Math.max(...size.slice(1)) / n;
      if (both / any > 0.7 && main > 0.8) return { ...q, mul };
      const [, body] = islands(p.w, p.h, (k) => p.mask[k]);
      if (body.filter((v) => v > 0.2 * Math.max(...body)).length > 1) return { ...q, mul }; // 几只鸽子算一个演员的，一只一块影子
      // 脚踩在哪：剪影每一列最低的那一点，离脚底不远的才算
      const feet = [];
      for (let i = 0; i < p.w; i++) for (let j = p.h - 1; j > p.h * 0.72; j--) if (p.mask[j * p.w + i]) { feet.push([p.x + i, p.y + j]); break; } // prettier-ignore
      const [fx, fy] = [0, 1].map((c) => feet.reduce((t, v) => t + v[c], 0) / feet.length);
      [sx, sy] = [sx / n, sy / n];
      const a = clamp(2 * Math.sqrt(Math.max(0, xx / n - sx * sx)), p.w * 0.36, p.w * 0.6);
      const b = clamp(2 * Math.sqrt(Math.max(0, yy / n - sy * sy)), a * 0.26, a * 0.42);
      const [cx, cy] = [fx + clamp((sx - fx) * 0.5, -a * 0.4, a * 0.4), fy + clamp((sy - fy) * 0.5, -b * 0.4, b * 0.4)];
      const [x, y] = [Math.max(0, Math.floor(cx - a)), Math.max(0, Math.floor(cy - b))];
      const [W1, H1] = [Math.min(W, Math.ceil(cx + a) + 1) - x, Math.min(H, Math.ceil(cy + b) + 1) - y];
      const mask = new Uint8Array(W1 * H1);
      for (let j = 0; j < H1; j++) for (let i = 0; i < W1; i++) mask[j * W1 + i] = ((x + i - cx) / a) ** 2 + ((y + j - cy) / b) ** 2 <= 1 ? 1 : 0;
      const ink = clamp(n / (Math.PI * a * b), 0.55, 1); // 自行车的影子是几根细条，换成一整块就太黑了
      return { x, y, w: W1, h: H1, mask, mul: mul.map((v) => 1 - (1 - v) * ink) };
    }

    /** 影子比旁边的地面暗多少：里面的中间色比外面一圈的中间色。比它还暗的（线、别的影子）和颜色差得远的不算地面 */
    function dusk(q, unsure = [0.82, 0.8, 0.82]) {
      const r = Math.ceil(9 * U * K);
      const [x, y] = [Math.max(0, q.x - r), Math.max(0, q.y - r)];
      const [w, h] = [Math.min(W, q.x + q.w + r) - x, Math.min(H, q.y + q.h + r) - y];
      const m = new Uint8Array(w * h);
      for (let j = 0; j < q.h; j++) for (let i = 0; i < q.w; i++) m[(q.y - y + j) * w + q.x - x + i] = q.mask[j * q.w + i];
      const d = signedDistance(m, w, h);
      const [inn, out] = [new Map(), new Map()];
      for (let k = 0; k < w * h; k++) {
        const at = (y + ((k / w) | 0)) * W + x + (k % w);
        if (L[at] < 0 || (!m[k] && (owner[at] || d[k] < -r))) continue;
        const t = m[k] ? inn : out;
        t.set(L[at], (t.get(L[at]) || 0) + 1);
      }
      const mid = (t, only = () => true) => {
        const all = [...t].filter(([k]) => only(D.tone(k))).sort((a, b) => D.tone(a[0])[0] - D.tone(b[0])[0]);
        let n = all.reduce((s, [, v]) => s + v, 0) / 2;
        for (const [k, v] of all) if ((n -= v) <= 0) return k;
      };
      const a = mid(inn);
      const T = a === undefined ? null : D.tone(a);
      const b = T && mid(out, (t) => t[0] > T[0] + 1.5 && t[0] < T[0] + 40 && Math.hypot(t[1] - T[1], t[2] - T[2]) < 6 + (t[0] - T[0]) * 0.5);
      return b === undefined || !T ? unsure : [0, 1, 2].map((c) => clamp(D.rgb[a * 3 + c] / Math.max(1, D.rgb[b * 3 + c]), 0.3, 1));
    }

    /** 灯："x,y,多大 #颜色" */
    function bulb(v, where) {
      const [at, ...more] = String(v).trim().split(/\s+/);
      const [x, y, r = Math.min(art.w, art.h) * 0.1] = pts(at, where)[0];
      const [color = '#ffc46b'] = more;
      if (!/^#[0-9a-f]{6}$/i.test(color)) die(`${where} 里「${v}」的颜色要写成 #rrggbb，格式是 "x,y,光照多远 #颜色"`);
      return { x, y, r, color };
    }

    /** 只说了他是灯：最亮的那一小片就是火苗，颜色也照它 */
    function shine(p) {
      const all = [];
      for (let j = 0; j < p.h; j++) for (let i = 0; i < p.w; i++) if (p.mask[j * p.w + i] && L[(p.y + j) * W + p.x + i] >= 0) all.push([D.tone(L[(p.y + j) * W + p.x + i])[0], i, j]);
      all.sort((a, b) => b[0] - a[0]);
      const top = all.slice(0, Math.max(1, Math.ceil(all.length * 0.08)));
      const [x, y] = [1, 2].map((c) => top.reduce((t, e) => t + e[c], 0) / top.length);
      const c = [0, 1, 2].map((c) => top.reduce((t, [, i, j]) => t + D.rgb[L[(p.y + j) * W + p.x + i] * 3 + c], 0) / top.length);
      const warm = Math.max(...c) - Math.min(...c) > 40;
      return { x: round((p.x + x) / K), y: round((p.y + y) / K), r: round(clamp(Math.sqrt(area(p)) * 1.6, 0.06 * Math.min(art.w, art.h), 0.18 * Math.min(art.w, art.h))), color: warm ? hex(c) : '#ffc46b' }; // prettier-ignore
    }

    /** 灯的四周比远一点的地方亮，就是画出来的光晕：和影子一样算他的，他走开以后照没有光的样子补 */
    function glow({ x, y, r, on }) {
      const [inn, out] = [[0, 0, 0, 0], [0, 0, 0, 0]]; // 近处、远处：颜色的和、几个像素
      const [cx, cy, R] = [x * K, y * K, r * K];
      const each = (far, f) => {
        for (let j = Math.max(0, Math.floor(cy - far)); j < Math.min(H, cy + far); j++)
          for (let i = Math.max(0, Math.floor(cx - far)); i < Math.min(W, cx + far); i++) {
            const d = Math.hypot(i - cx, j - cy);
            if (d < far && !owner[j * W + i] && L[j * W + i] >= 0) f(j * W + i, d / R);
          }
      };
      each(R * 1.2, (q, d) => {
        const t = d < 0.5 ? inn : d > 0.85 ? out : null;
        if (t) D.tone(L[q]).forEach((v, c) => (t[c] += v)), t[3]++;
      });
      const far = [0, 1, 2].map((c) => inn[c] / inn[3] - out[c] / out[3]);
      if (inn[3] < 30 || out[3] < 30 || far[0] < 1 || Math.hypot(...far) < 5) return;
      each(R * 0.6, (q) => {
        owner[q] = on + 1;
        soft[q] = 1;
      });
    }

    /** 被压住的地方：八个方向里多半看得见自己，就当作底下还有身子；部件和身子挨着的那条边也多留一条，转起来才不裂 */
    function beneath(i, whole) {
      const p = whole[i];
      const seen = list[i].shape; // 照名字找来的只有露在外面的部分，挡在前面的人底下多半还有
      const tops = whole.map((q, j) => ({ q, j, kin: j !== i && below(j, i) })).filter(({ j, kin }) => kin || (j > i && !below(i, j)));
      const hit = tops.filter(({ q }) => q.x < p.x + p.w + 2 * K && q.y < p.y + p.h + 2 * K && q.x + q.w > p.x - 2 * K && q.y + q.h > p.y - 2 * K);
      if (!hit.length) return p;
      const mine = hit.filter((t) => t.kin).map((t) => t.q);
      const x = Math.min(p.x, ...mine.map((q) => q.x));
      const y = Math.min(p.y, ...mine.map((q) => q.y));
      const w = Math.max(p.x + p.w, ...mine.map((q) => q.x + q.w)) - x;
      const h = Math.max(p.y + p.h, ...mine.map((q) => q.y + q.h)) - y;
      const own = new Uint8Array(w * h);
      for (let j = 0; j < p.h; j++) own.set(p.mask.subarray(j * p.w, (j + 1) * p.w), (p.y + j - y) * w + p.x - x);
      const hid = new Int16Array(w * h); // 被谁压着：hit 里的第几个 + 1
      hit.forEach(({ q, kin }, n) => {
        for (let j = Math.max(0, y - q.y); j < Math.min(q.h, y + h - q.y); j++)
          for (let u = Math.max(0, x - q.x); u < Math.min(q.w, x + w - q.x); u++) {
            const at = (q.y + j - y) * w + q.x + u - x;
            if (q.mask[j * q.w + u] && (own[at] || kin || seen)) hid[at] = n + 1;
          }
      });
      if (!hid.some(Boolean)) return p;
      for (let q = 0; q < own.length; q++) if (hid[q]) own[q] = 0;
      if (!own.some(Boolean)) return null;
      const sees = ring8(own, w, h);
      const d = signedDistance(own, w, h);
      const all = own.slice();
      // 照名字找来的：夹在他露出来的两截中间的，就是他还有的（鹤身后的裙摆）。多出来的比他自己的三成五还多，那是一排吊环、几根灯杆之间的空当，得横竖都夹着才算
      let [more, bulk] = [0, 0];
      for (let at = 0; at < own.length; at++) if (own[at]) bulk++; else if (hid[at] && !hit[hid[at] - 1].kin && sees[at] >> 4) more++; // prettier-ignore
      const pairs = more > bulk * 0.35 ? 2 : 1;
      const far = seen && S && list[i].act !== 'still' ? new Uint8Array(own.length) : null; // 被别人挡住的地方：2 照上面猜是他的，1 说不准，等请它画出来再看
      const front = new Set(); // 挡在他前面的，算到主人头上
      hit.forEach(({ q, j, kin }, n) => {
        const a = list[j];
        const big = Math.sqrt(area(q));
        const strip = kin ? clamp(big * 0.08, 1.5 * U, 9 * U) * K : 0;
        const pin = a.act === 'chew' && a.from ? pts(a.from, 'from')[0].map((v, c) => v * K - [x, y][c]) : null;
        const cap = a.prop ? hood(q) : null; // 帽子底下是头发，比帽子小一圈
        for (let at = 0; at < own.length; at++) {
          if (hid[at] !== n + 1) continue;
          const [u, v] = [at % w, (at / w) | 0];
          const joint = d[at] > -strip && (!pin || Math.hypot(u - pin[0], v - pin[1]) < big * 0.35 * K);
          if (cap?.[(y + v - q.y) * q.w + x + u - q.x]) all[at] = 2;
          else if ((seen && !kin ? sees[at] >> 4 >= pairs : (sees[at] & 15) >= 5) || joint) all[at] = cap ? 3 : 1;
          if (far && host(j) !== host(i)) (far[at] = all[at] ? 2 : 1), front.add(host(j)); // 自己手里的扇子挡着自己的脸，不算别人
        }
      });
      const t = D.trim({ x, y, w, h, mask: front.size ? all.map((v, q) => v || far[q]) : all });
      const cut = (m) => {
        const o = new Uint8Array(t.w * t.h);
        for (let j = 0; j < t.h; j++) o.set(m.subarray((t.y - y + j) * w + t.x - x, (t.y - y + j) * w + t.x - x + t.w), j * t.w);
        return o;
      };
      const any = front.size || all.some((v, q) => v && !own[q]);
      return { ...p, x: t.x, y: t.y, w: t.w, h: t.h, mask: cut(own), all: any ? cut(all) : undefined, ...(front.size ? { far: cut(far), tops: [...front] } : {}) };
    }

    /** 帽子去掉帽檐，再缩小一圈 */
    function hood(q) {
      const r = Math.sqrt(area(q)) * K;
      const pad = Math.ceil(r * 0.2) + 1;
      const [w, h] = [q.w + pad * 2, q.h + pad * 2];
      const big = new Uint8Array(w * h);
      for (let j = 0; j < q.h; j++) big.set(q.mask.subarray(j * q.w, (j + 1) * q.w), (j + pad) * w + pad);
      const core = signedDistance(big, w, h).map((v) => (v > r * 0.17 ? 1 : 0));
      const grown = signedDistance(core, w, h);
      return Uint8Array.from({ length: q.w * q.h }, (_, i) => (grown[(((i / q.w) | 0) + pad) * w + (i % q.w) + pad] > -r * 0.1 ? 1 : 0));
    }

    /** 从每个像素往八个方向看，有几个方向看得到 mask；高四位是几对正反方向两头都看得到（夹在他身子中间） */
    function ring8(mask, w, h) {
      const n = new Uint8Array(w * h);
      let last;
      for (const [k, [dx, dy]] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [-1, 1], [1, -1]].entries()) {
        const seen = new Uint8Array(w * h);
        for (let v = 0; v < h; v++)
          for (let u = 0; u < w; u++) {
            const [X, Y] = [dx > 0 ? w - 1 - u : u, dy > 0 ? h - 1 - v : v];
            const [a, b] = [X + dx, Y + dy];
            if (a < 0 || b < 0 || a >= w || b >= h) continue;
            const q = b * w + a;
            if (mask[q] || seen[q]) (seen[Y * w + X] = 1), (n[Y * w + X] += k & 1 && last[Y * w + X] ? 17 : 1);
          }
        last = seen;
      } // prettier-ignore
      return n;
    }

    /** 他露出来的那圈边，有几成是被挡在前面的人切出来的：[几成, 谁切得最多]。走开了，那儿就是一道断口 */
    function bitten(i, only) {
      const p = whole[i];
      const over = whole.map((q, j) => ({ q, j })).filter(({ j }) => j > i && !below(j, i) && !below(i, j) && (only ? only.has(host(j)) : list[j].act !== 'crowd'));
      const at = (q, x, y) => x >= q.x && y >= q.y && x < q.x + q.w && y < q.y + q.h && q.mask[(y - q.y) * q.w + x - q.x];
      const cuts = new Map();
      let all = 0;
      for (let y = p.y; y < p.y + p.h; y++)
        for (let x = p.x; x < p.x + p.w; x++) {
          if (!at(p, x, y) || over.some(({ q }) => at(q, x, y))) continue;
          for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const cut = over.find(({ q }) => at(q, x + u, y + v));
            if (!cut && at(p, x + u, y + v)) continue;
            all++;
            if (cut) cuts.set(cut.j, (cuts.get(cut.j) || 0) + 1);
          }
        } // prettier-ignore
      const [most] = [...cuts].sort((a, b) => b[1] - a[1]);
      return most ? [[...cuts.values()].reduce((t, n) => t + n, 0) / all, most[0]] : [0];
    }

    /** 剪得可疑的，当场说出来，不用等人在图上找 */
    function check(a, i, p) {
      const at = who(a, i);
      if (FREE.has(a.act) || a.act === 'fly' || a.act === 'swim') {
        let n = 0;
        for (let j = 0; j < p.h; j++) for (const X of [0, W - 1]) if (X >= p.x && X < p.x + p.w && p.mask[j * p.w + X - p.x]) n++;
        for (let u = 0; u < p.w; u++) for (const Y of [0, H - 1]) if (Y >= p.y && Y < p.y + p.h && p.mask[(Y - p.y) * p.w + u]) n++;
        if (n > 0.18 * Math.sqrt(area(p)) * K && !a.inside) note(`⚠ ${at}被画边切掉了一截，${a.act} 起来会露出断口；让他留在原处：lift、turn、breathe、float`);
      }
      if (a.act === 'crowd') return;
      if (p.leak > 0.14) note(`⚠ ${at}里大约 ${Math.round(p.leak * 100)}% 像是背景：贴着他的边圈，或用 minus 圈掉`);
      // 圈里不像背景、又没人要的：手里的东西、胡须、细线常常这样丢掉
      const his = typeof a.shadow === 'string' ? D.stamp(poly(a.shadow, at), 0, 0, W, H) : []; // 写明了是影子的
      const spare = (all) => all.map((px) => px.filter((q) => !taken[q] && !his[q])).filter((px) => px.length > 14 * U * U * K * K).slice(0, 2); // prettier-ignore
      const where = (all) =>
        all
          .map((px) => {
            let [x, y, X, Y] = [W, H, 0, 0];
            for (const q of px) (x = Math.min(x, q % W)), (X = Math.max(X, q % W)), (y = Math.min(y, (q / W) | 0)), (Y = Math.max(Y, (q / W) | 0));
            return `${Math.round(x / K)},${Math.round(y / K)} 到 ${Math.round(X / K)},${Math.round(Y / K)}`;
          })
          .join('；');
      const [lost, blank] = [spare(p.lost), spare(p.blank)];
      if (lost.length) note(`  ${at}的圈里有 ${lost.length} 块没剪进来：${where(lost)}。是他的（手里的东西、胡须、细线）就写进 keep`);
      if (blank.length) note(`  ${at}围住的这${blank.length > 1 ? '几' : ''}块和背景一个颜色，当成了空当：${where(blank)}。是他身上的（白衣服、白肚皮）就写进 keep`);
      const wide = Math.min(p.w, p.h) / K / Math.min(art.w, art.h);
      if (a.act === 'turn' && wide > 0.12 && a.eyes && pts(a.eyes, at).length === 1) note(`⚠ ${at}只写了一只眼睛，多半是侧脸：turn 会把侧脸拉宽，用 lift 更自然`);
    }

    /** 圈里不属于任何演员的像素 */
    function lasso(v) {
      const g = poly(v, 'shadow');
      const [xs, ys] = [g.flat().map((p) => p[0] * K), g.flat().map((p) => p[1] * K)];
      const x = clamp(Math.floor(Math.min(...xs)), 0, W - 1);
      const y = clamp(Math.floor(Math.min(...ys)), 0, H - 1);
      const w = clamp(Math.ceil(Math.max(...xs)), x + 1, W) - x;
      const h = clamp(Math.ceil(Math.max(...ys)), y + 1, H) - y;
      const mask = D.stamp(g, x, y, w, h);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (owner[(y + j) * W + x + i]) mask[j * w + i] = 0;
      const q = D.trim({ x, y, w, h, mask });
      return q && { ...q, mul: dusk(q) };
    }

    /** 脚底：最下面几排的中点 */
    function soles(p) {
      let [n, sx] = [0, 0];
      for (let j = Math.floor(p.h * 0.94); j < p.h; j++) for (let i = 0; i < p.w; i++) if (p.mask[j * p.w + i]) (sx += i), n++;
      return [(p.x + (n ? sx / n : p.w / 2)) / K, (p.y + p.h) / K];
    }

    /**
     * 腿：从脚底一排排往上看，剪影分成几股，两股并到一起的地方就是胯。
     * 落了地、够长、粗细差不多的才是腿：拐杖、尾巴、包带太细，袍子底下露的脚尖太短，都不算。
     * 返回每条腿的胯、脚、左右两边的界线 [[y, x], …]（走在露着地面的地方）。不是正好两条、四条就是拿不准，不返回，那就不摆腿
     */
    function legs(p) {
      const rows = Array.from({ length: p.h }, (_, j) => {
        const o = [];
        for (let i = 0, from = -1; i <= p.w; i++) {
          const on = i < p.w && p.mask[j * p.w + i];
          if (on && from < 0) from = i;
          if (!on && from >= 0) {
            if (i - from > 1.1 * U * K) o.push([from, i]);
            from = -1;
          }
        }
        return o;
      });
      let found = [];
      /** 几股在第 j 排并到一起 */
      const join = (list, j) => {
        const old = list.flatMap((s) => s.legs || []);
        // 斜着看过去，远的那条腿落脚高一点；短的一股得真的踩在最下面
        const long = list.filter((s) => !s.legs && s.low - j > p.h * 0.16 && s.low > p.h * (s.low - j > p.h * 0.3 ? 0.74 : 0.88));
        for (const s of long) s.wide = s.sum / (s.low - j);
        const most = Math.max(0, ...[...old, ...long].map((s) => s.wide));
        const fit = long.filter((s) => s.wide > most * 0.5);
        const s = { low: Math.max(...list.map((s) => s.low)), sum: list.reduce((t, s) => t + s.sum, 0), span: [] };
        if (old.length || fit.length > 1) {
          for (const s of fit) {
            s.hip = Math.max(j + 1, Math.round(p.h * 0.42));
            while (s.hip < s.low && s.span[s.hip][1] - s.span[s.hip][0] > s.wide * 1.7) s.hip++; // 肚皮、衣摆不跟着腿摆
          }
          s.legs = [...old, ...fit];
          if (s.legs.length > found.length) found = s.legs;
        } // 还没到胯：脚趾、裤脚、贴着腿的尾巴和拐杖，都算这一股的
        else for (const q of list) q.span.forEach(([a, b], k) => (s.span[k] = [Math.min(a, s.span[k]?.[0] ?? a), Math.max(b, s.span[k]?.[1] ?? b)]));
        return s;
      };
      let live = [];
      for (let j = p.h - 1; j >= 0; j--) {
        let groups = [];
        for (const r of rows[j]) {
          const from = live.filter((s) => s.at.some(([a, b]) => a < r[1] && b > r[0]));
          const same = groups.filter((g) => g.from.some((s) => from.includes(s)));
          groups = [...groups.filter((g) => !same.includes(g)), { at: [...same.flatMap((g) => g.at), r], from: [...new Set([...same.flatMap((g) => g.from), ...from])] }];
        }
        live = groups.map(({ at, from }) => {
          const s = from.length > 1 ? join(from, j) : from[0] || { low: j, sum: 0, span: [] };
          s.at = at;
          s.span[j] = [at[0][0], at.at(-1)[1]];
          s.sum += at.reduce((t, [a, b]) => t + b - a, 0);
          return s;
        });
      }
      if (found.length !== 2 && found.length !== 4) return undefined;
      found.sort((a, b) => a.span[a.hip][0] - b.span[b.hip][0]);
      const wide = Math.max(...found.map((s) => s.wide));
      const sure = found.every((s, i) => {
        const b = found[i - 1];
        let gap = 0; // 和左边那条之间露着多宽的地面
        for (let j = s.hip; b && j < s.low; j++) if (b.span[j] && j >= b.hip) gap += s.span[j][0] - b.span[j][1];
        return s.wide > wide * 0.45 && s.low - s.hip > s.wide * 1.2 && (!b || gap > wide * 0.1 * (s.low - s.hip));
      });
      if (!sure) return undefined;
      /** 腿和隔壁之间的界线：能直就直，直着走会切到东西才拐一下 */
      const edge = (s, side) => {
        const room = [];
        for (let j = s.hip; j <= s.low; j++) {
          const [a, b] = s.span[j];
          room.push(side < 0 ? [Math.max(-K, ...rows[j].filter((r) => r[1] <= a).map((r) => r[1])), a] : [b, Math.min(p.w + K, ...rows[j].filter((r) => r[0] >= b).map((r) => r[0]))]);
        }
        const mid = room.map(([a, b]) => (a + b) / 2);
        const keep = [0];
        const cut = (i, k) => {
          let [worst, at] = [0, 0];
          for (let j = i + 1; j < k; j++) {
            const x = mid[i] + ((mid[k] - mid[i]) * (j - i)) / (k - i);
            const slack = Math.min(K, (room[j][1] - room[j][0]) / 3);
            const bad = Math.max(room[j][0] + slack - x, x - room[j][1] + slack);
            if (bad > worst) [worst, at] = [bad, j];
          }
          if (at) cut(i, at), cut(at, k);
          else keep.push(k);
        };
        cut(0, room.length - 1);
        return keep.map((i) => [round((p.y + s.hip + i) / K), round((p.x + mid[i]) / K)]);
      };
      const mid = (list) => round((p.x + list.reduce((t, [a, b]) => t + (a + b) / 2, 0) / list.length) / K);
      const some = Math.ceil(p.h * 0.04);
      return found.map((s) => ({ hip: [mid(s.span.slice(s.hip, s.hip + some)), round((p.y + s.hip) / K)], foot: [mid(s.span.slice(s.low - some, s.low)), round((p.y + s.low + 1) / K)], l: edge(s, -1), r: edge(s, 1) }));
    }

    /** 画在地上的影子：挨着脚、和地面同一个色调、只是暗一点的那几块 */
    function shade(p, foot, wide = 1.5) {
      const reach = Math.max(p.w, p.h * 0.7) * wide;
      const x = clamp(Math.floor(p.x - reach), 0, W);
      const y = clamp(Math.floor(p.y + p.h * 0.45), 0, H);
      const w = clamp(Math.ceil(p.x + p.w + reach), 0, W) - x;
      const h = clamp(Math.ceil(p.y + p.h + p.h * 0.35), 0, H) - y;
      if (w < 4 || h < 4) return null;
      const mine = (X, Y) => X >= p.x && Y >= p.y && X < p.x + p.w && Y < p.y + p.h && p.mask[(Y - p.y) * p.w + X - p.x];
      const size = new Map();
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          const q = (y + j) * W + x + i;
          if (!owner[q] && L[q] >= 0 && !mine(x + i, y + j)) size.set(L[q], (size.get(L[q]) || 0) + 1);
        }
      // 地面：这一带最多的那种亮色
      const tones = [...size].sort((a, b) => b[1] - a[1]).slice(0, 60);
      const like = (a, b, t) => Math.hypot(...D.tone(a).map((v, c) => v - D.tone(b)[c])) < t;
      let floor = -1;
      let best = 0;
      for (const [r] of tones.slice(0, 20)) {
        const n = tones.reduce((t, [q, k]) => t + (like(r, q, 3) ? k : 0), 0);
        if (n > best) [best, floor] = [n, r];
      }
      if (floor < 0 || best < w * h * 0.12) return null;
      const F = D.tone(floor);
      const dark = (r) => {
        const t = D.tone(r);
        const d = F[0] - t[0];
        return d > 2.2 && d < 26 && Math.hypot(t[1] - F[1], t[2] - F[2]) < 2.5 + d * 0.35;
      };
      let mask = new Uint8Array(w * h);
      const todo = [];
      const hop = Math.max(2, Math.round(2.3 * U * K)); // 影子被一根墨线隔开，跨过去接着找
      const go = (X, Y, from) => {
        const [i, j] = [X - x, Y - y];
        if (i < 0 || j < 0 || i >= w || j >= h || mask[j * w + i]) return;
        const q = Y * W + X;
        if (owner[q] || L[q] < 0 || mine(X, Y) || !dark(L[q]) || (from >= 0 && !like(from, L[q], 1.6))) return;
        mask[j * w + i] = 1;
        todo.push([X, Y]);
      };
      for (let j = Math.floor(p.h * 0.72); j < p.h; j++)
        for (let i = 0; i < p.w; i++) if (p.mask[j * p.w + i]) for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) go(p.x + i + u * K * U * 0.64 | 0, p.y + j + v * K * U * 0.64 | 0); // prettier-ignore
      while (todo.length) {
        const [X, Y] = todo.pop();
        for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) go(X + u, Y + v), go(X + u * hop, Y + v * hop, L[Y * W + X]); // prettier-ignore
      }
      mask = thick(mask, w, h, 1.6 * U * K); // 影子会顺着地板缝、瓷砖线漫出去，细的不算
      // 太小是描边的碎屑；顶到窗口边的、比他自己还大的，是别处的大片阴影，不是他的
      let n = 0;
      let rim = 0;
      const sum = [0, 0, 0];
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++)
          if (mask[j * w + i]) {
            n++;
            if (!i || !j || i === w - 1 || j === h - 1) rim++;
            const r = L[(y + j) * W + x + i];
            for (let c = 0; c < 3; c++) sum[c] += D.rgb[r * 3 + c];
          }
      if (n < area(p) * K * K * 0.02 || n < 8.5 * U * U * K * K || n > area(p) * K * K || rim > Math.sqrt(n) * 0.5) return null;
      const q = D.trim({ x, y, w, h, mask });
      const mul = sum.map((v, c) => clamp(v / n / Math.max(1, D.rgb[floor * 3 + c]), 0.3, 1));
      if (mul[0] * 0.3 + mul[1] * 0.6 + mul[2] * 0.1 > 0.92) return null; // 暗得几乎看不出来的，是墙皮、纸纹的深浅
      return q && { ...q, mul };
    }

    /** 把 q 盖住的地方，在 p 那么大的 mask 里写成 v */
    function stamp(mask, p, q, v) {
      for (let j = Math.max(p.y, q.y); j < Math.min(p.y + p.h, q.y + q.h); j++)
        for (let i = Math.max(p.x, q.x); i < Math.min(p.x + p.w, q.x + q.w); i++) if (q.mask[(j - q.y) * q.w + i - q.x]) mask[(j - p.y) * p.w + i - p.x] = v;
    }

    /** 两块剪影合成一块 */
    function join(a, b) {
      const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
      const [w, h] = [Math.max(a.x + a.w, b.x + b.w) - x, Math.max(a.y + a.h, b.y + b.h) - y];
      const mask = new Uint8Array(w * h);
      for (const p of [a, b]) for (let j = 0; j < p.h; j++) for (let i = 0; i < p.w; i++) if (p.mask[j * p.w + i]) mask[(p.y - y + j) * w + p.x - x + i] = 1;
      return { x, y, w, h, mask };
    }

    /** 去掉伸在外面的细线：旁边的人的描边常常连在头发上。only 圈里的不动 */
    function tidy(p, only) {
      const r = Math.max(1, Math.round(0.83 * U * K));
      const disc = [];
      for (let v = -r; v <= r; v++) for (let u = -r; u <= r; u++) if (u * u + v * v <= r * r + 0.5) disc.push([u, v]);
      const { w, h } = p;
      const at = (m, x, y) => x >= 0 && y >= 0 && x < w && y < h && m[y * w + x];
      const thin = new Uint8Array(w * h);
      const back = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) thin[y * w + x] = p.mask[y * w + x] && disc.every(([u, v]) => at(p.mask, x + u, y + v)) ? 1 : 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (thin[y * w + x]) for (const [u, v] of disc) if (x + u >= 0 && y + v >= 0 && x + u < w && y + v < h) back[(y + v) * w + x + u] = 1; // prettier-ignore
      const core = D.stamp([only], p.x, p.y, w, h);
      const mask = p.mask.map((v, i) => (v && (back[i] || core[i]) ? 1 : 0));
      const [id, size] = islands(w, h, (i) => mask[i]);
      const main = size.indexOf(Math.max(...size.slice(1)));
      for (let i = 0; i < mask.length; i++) if (id[i] !== main) mask[i] = 0;
      return D.trim({ ...p, mask }) || p;
    }

    /** 一群人有多高：从前排的下巴往下量到脚底。被别人挡住的、顶到画边的不算，量出来不齐就不返回 */
    function stature(heads, high, p) {
      const found = [];
      for (const k of heads) {
        const w = k.r - k.l;
        let low = 0;
        for (let x = Math.round((k.l + w * 0.3) * K); x < (k.r - w * 0.3) * K; x++) {
          let end = 0;
          for (let y = Math.round(k.b * K); y < Math.min(H, end ? end + high * 0.3 * K : (k.b + high * 0.5) * K); y++) {
            const [u, v] = [x - p.x, y - p.y];
            if (u >= 0 && v >= 0 && u < p.w && v < p.h && p.mask[v * p.w + u]) end = y + 1;
          }
          const q = Math.min(H - 1, end + Math.ceil(2 * U * K)) * W + x;
          if (!end || end > H - 2 * U * K || (taken[q] && !(p.mask[(((q / W) | 0) - p.y) * p.w + x - p.x] > 0))) continue;
          low = Math.max(low, end / K);
        }
        if (low && !heads.some((e) => e !== k && e.l < k.r && e.r > k.l && e.b > k.b && e.t < low)) found.push(low - k.b);
      }
      found.sort((x, y) => x - y);
      const [low, mid, top] = [0.25, 0.5, 0.75].map((v) => found[Math.floor(v * found.length)]);
      return found.length > 2 && top - low < mid * 0.2 && mid > high * 1.2 && mid < high * 8 ? mid : undefined;
    }

    /** 一群人：头照原样剪，身子大多被前排挡着，跑起来时现画。每个像素归离它最近、最靠前的那个人 */
    function crowd(a, i, p) {
      const at = who(a, i);
      const heads = [].concat(a.heads).map((v) => {
        const [box, ...more] = String(v).trim().split(/\s+/);
        const b = box.split(',').map(Number);
        if (b.length !== 4 || !b.every(Number.isFinite) || b[2] <= b[0] || b[3] <= b[1]) die(`${at}的 heads 里「${v}」格式不对，要 "左,上,右,下"（下是下巴）`);
        return { l: b[0], t: b[1], r: b[2], b: b[3], top: more.find((m) => m[0] === '#'), wear: more.find((m) => m[0] !== '#'), raw: v };
      });
      const high = heads.map((k) => k.b - k.t).sort((x, y) => x - y)[heads.length >> 1];
      // 下巴到脚底多高：写了听写的（小数目是几头身，大的是像素），没写从前排量，量不准按小孩算
      const tall = a.tall !== null ? (a.tall < 12 ? high * (a.tall - 1) : a.tall) : (a.shape && stature(heads, high, p)) || high * 3.3;
      const deep = Number.isFinite(s.horizon); // 近大远小的画，头小的人整个都小
      const first = actors.length;
      const kids = heads.map((k, n) => {
        const [cx, cy, rx, ry] = [(k.l + k.r) / 2, (k.t + k.b) / 2, (k.r - k.l) / 2 + 0.92 * U, (k.b - k.t) / 2 + 0.92 * U];
        const oval = (f) => Array.from({ length: 24 }, (_, j) => [cx + Math.cos((j / 24) * 6.2832) * rx * f, cy + Math.sin((j / 24) * 6.2832) * ry * f]);
        const cut = D.cut({ poly: [oval(1)], keep: [oval(0.62)], loose: Math.max(1.47 * U, rx * 0.16) });
        if (!cut) die(`${at}的第 ${n + 1} 个头「${k.raw}」里没剪出东西，看看这个框对不对`);
        const h = tidy(cut, oval(0.8));
        k.tall = tall * (deep ? clamp((k.b - k.t) / high, 0.35, 3) : 1);
        const o = {
          name: '', act: 'crowd', cell: cell(h), home: home(h), foot: [round(cx, 2), round(k.b + k.tall, 2)], chin: round(k.b, 2), head: [round(k.r - k.l), round(k.b - k.t)], tall: round(k.tall), speed: a.speed,
          eyes: [-1, 1].map((e) => [round(cx + (k.r - k.l) * (0.06 + e * 0.15)), round(k.b - (k.b - k.t) * 0.42)]),
        }; // prettier-ignore
        if (a.lit) o.lit = a.lit;
        Object.defineProperty(o, 'of', { value: i }); // 是演员表里的哪一群，不写进网页
        const id = add(o);
        return { ...k, cx, h, o, id };
      });
      const line = kids.slice().sort((x, y) => y.b - x.b); // 前排在先
      const g = fall(shadows?.get(a.name), p) || shade(p, soles(p), 0.4);
      const wide = kids.reduce((t, k) => t + k.r - k.l, 0) / kids.length;
      const inHead = (k, X, Y) => {
        const [u, v] = [X - k.h.x, Y - k.h.y];
        return u >= 0 && v >= 0 && u < k.h.w && v < k.h.h && k.h.mask[v * k.h.w + u];
      };
      const take = (q, shadow) => {
        const mark = !shadow ? 0 : q.mul ? muls.push(q.mul) - 1 : 1;
        for (let j = 0; j < q.h; j++)
          for (let u = 0; u < q.w; u++) {
            if (!q.mask[j * q.w + u]) continue;
            const [X, Y] = [q.x + u, q.y + j];
            const [x, y] = [X / K, Y / K];
            let best = 1e9;
            let id = 0;
            for (const k of line) {
              const dx = Math.abs(x - k.cx);
              if (!shadow && (inHead(k, X, Y) || (dx < wide * (y > k.b + k.tall * 0.6 ? 0.42 : y < k.b + high * 0.15 ? 0.25 : 0.55) && y > k.b && y < k.b + k.tall + 2.8 * U))) {
                id = k.id;
                break;
              }
              const d = Math.hypot(dx, Math.max(0, k.t - y, y - k.b - k.tall) * (shadow ? 1.4 : 1));
              if (d < best) [best, id] = [d, k.id];
            }
            const at = Y * W + X;
            if (!shadow || !owner[at]) (owner[at] = id), (soft[at] = mark);
          }
      };
      take(p, false);
      if (g) take(g, true);
      if (p.scrap) take(p.scrap, true);
      // 衣服的颜色从画里取：下巴下面那一片是上衣，露得出来的裤子、裙子取一个大家共用的
      const near = (x0, y0, x1, y1, id) => {
        const n = new Map();
        for (let y = Math.max(0, Math.floor(y0 * K)); y < Math.min(H, y1 * K); y++)
          for (let x = Math.max(0, Math.floor(x0 * K)); x < Math.min(W, x1 * K); x++) {
            const r = L[y * W + x];
            if (r >= 0 && (!id || owner[y * W + x] === id)) n.set(r, (n.get(r) || 0) + 1);
          }
        return [...n].map(([r, c]) => ({ r, n: c, t: D.tone(r), c: [0, 1, 2].map((v) => D.rgb[r * 3 + v]) }));
      };
      const main = (v, skip) => {
        // 把相近的颜色并在一起，取最多的那种；墨线和 skip 说的不要
        const list = v.filter((e) => e.t[0] > 32 && !(skip && skip(e))).sort((x, y) => y.n - x.n);
        let best = null;
        for (const e of list.slice(0, 12)) {
          const same = list.filter((q) => Math.hypot(...q.t.map((x, c) => x - e.t[c])) < 6);
          const n = same.reduce((t, q) => t + q.n, 0);
          if (!best || n > best.n) best = { n, t: e.t, c: [0, 1, 2].map((c) => same.reduce((t, q) => t + q.c[c] * q.n, 0) / n) };
        }
        return best;
      };
      const lows = [];
      for (const k of kids) {
        const [w, h] = [k.r - k.l, k.b - k.t];
        const face = main(near(k.cx - w * 0.22, k.b - h * 0.45, k.cx + w * 0.3, k.b - h * 0.08, 0), (e) => e.t[0] < 38);
        k.o.skin = hex(face?.c || [220, 180, 150]);
        const cloth = main(near(k.cx - w * 0.45, k.b + h * 0.25, k.cx + w * 0.45, k.b + k.tall * 0.34, k.id), (e) => face && Math.hypot(...e.t.map((v, c) => v - face.t[c])) < 5);
        k.o.top = k.top || hex(cloth?.c || [127, 160, 170]);
        const low = main(near(k.cx - w * 0.5, k.b + k.tall * 0.42, k.cx + w * 0.5, k.b + k.tall * 0.6, k.id));
        if (low) lows.push(low);
      }
      const low = lows.sort((x, y) => x.t[0] - y.t[0])[lows.length >> 1];
      kids.forEach((k, j) => {
        const w = k.wear || [].concat(a.wear || ['trousers'])[j % [].concat(a.wear || ['trousers']).length];
        k.o.wear = WEAR.indexOf(w);
        if (k.o.wear < 0) die(`${at}穿的只能是 ${WEAR.join('、')}，收到「${w}」`);
        k.o.low = w === 'robe' ? k.o.top : hex(low?.c || [110, 105, 130]); // 袍子从上到下一个颜色
      });
      // 墨线：头边上最深的颜色有多深、多粗，画身子时照着用
      const dark = main(near(kids[0].l, kids[0].t, kids[0].r, kids[0].b, 0).map((e) => ({ ...e, t: [e.t[0] + 33, e.t[1], e.t[2]] })), (e) => e.t[0] > 33 + 42); // prettier-ignore
      s.ink ??= dark ? hex(dark.c) : '#2a2224';
      s.line ??= dark ? round(high * 0.05, 2) : 0;
      ids.set(i, first);
    }

    // 演员走开以后露出来的地方：连影子一起挖掉，照四周补上，再描成矢量
    const spread = Math.ceil(1.1 * Math.max(1, U) * K); // 比剪影大一圈，边上的抗锯齿才盖得住
    // 圈切在墨线里面的，线的外半截没人认领：挨着他的深色再往外认几个像素，不然人走了，几截线还挂在空中
    const hold = owner.slice();
    let edge = [];
    for (let q = W; q < N - W; q++) if (hold[q] && !soft[q] && (!hold[q - 1] || !hold[q + 1] || !hold[q - W] || !hold[q + W])) edge.push(q);
    for (let n = Math.ceil(4 * Math.max(0.5, U) * K); n > 0 && edge.length; n--) {
      const next = [];
      for (const q of edge)
        for (const v of [q % W ? q - 1 : -1, (q + 1) % W ? q + 1 : -1, q - W, q + W]) if (v >= 0 && v < N && !hold[v] && L[v] >= 0 && D.tone(L[v])[0] < 30) (hold[v] = hold[q]), next.push(v);
      edge = next;
    }
    const fat = new Uint8Array(N);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const id = hold[y * W + x];
        if (!id) continue;
        fat[y * W + x] = id;
        if (!x || !y || x === W - 1 || y === H - 1 || hold[y * W + x - 1] !== id || hold[y * W + x + 1] !== id || hold[(y - 1) * W + x] !== id || hold[(y + 1) * W + x] !== id)
          for (let v = -spread; v <= spread; v++)
            for (let u = -spread; u <= spread; u++) {
              const [X, Y] = [x + u, y + v];
              if (u * u + v * v > spread * spread || X < 0 || Y < 0 || X >= W || Y >= H || hold[Y * W + X]) continue;
              // 影子挨着别人的墨线：线是别人的，别盖掉
              if (soft[y * W + x] > 1 && L[Y * W + X] >= 0 && L[y * W + x] >= 0 && D.tone(L[Y * W + X])[0] < D.tone(L[y * W + x])[0] - 7) continue;
              fat[Y * W + X] = id;
            }
      }
    const used = actors.length;
    let plate = null;
    let ground = s.floor && [].concat(s.floor).length ? poly(s.floor, 'floor') : null;
    if (used) {
      const pixel = (x, y) => Math.min(art.h - 1, (y / K) | 0) * art.w + Math.min(art.w - 1, (x / K) | 0);
      let gap; // 要补的
      let wide; // 要换掉的：补的和亮回来的
      const fitted = new Map(); // 空景 → 对到画上以后的，和谁原来的地方没空出来
      const bright = new Map();
      // 拆出来的空景：盖住要走开的，不动的（still）还画在上面，照着接着画它被挡住的地方
      const stays = (id) => id && actors[id - 1].act === 'still' && !(s.prank && s.prank.who === id - 1);
      const scene = S && (await empty());
      if (!scene) {
        const hole = new Uint8Array(art.w * art.h);
        // 影子底下的地面不用猜：照暗下去的倍数亮回来就是。只有影子的边和人身后才要补
        const near = Math.ceil(1.5 * Math.max(1, U) * K);
        const inside = (x, y, k) => x >= near && y >= near && x < W - near && y < H - near && [[near, 0], [-near, 0], [0, near], [0, -near]].every(([u, v]) => soft[(y + v) * W + x + u] === k); // prettier-ignore
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            const q = y * W + x;
            if (!fat[q]) continue;
            if (muls[soft[q]] && inside(x, y, soft[q])) bright.set(pixel(x, y), soft[q]);
            else hole[pixel(x, y)] = 1;
          }
        gap = grow(hole, art.w, art.h);
        wide = gap.slice();
        for (const at of bright.keys()) wide[at] = 1;
      }
      let laid = null;
      if (scene) {
        const { rgba, still } = fit(scene, gap);
        const there = still.filter((i) => list[i].act !== 'breathe'); // 留在原地喘气的，身后露不出来
        laid = { rgba: there.length ? mend(rgba, there) : rgba };
        const more = held ? [] : forgot();
        if (more.length) return { held: more };
        const [late, back] = [true, false].map((v) => there.map(called).filter((n) => S.late.includes(n) === v).map((n) => `「${n}」`).join('')); // prettier-ignore
        if (back) note(`⚠ 空景里${back}原来的地方没空出来（他还在，或者换成了别人），那一块改用四周的花纹补。${S.redo('空景')}`);
        if (late) note(`⚠ 空景是加${late}以前画的，上面还有他，那一块改用四周的花纹补。加 --ai 再跑会重画；空景是自己改过的，就先删掉 ${S.dir}/空景.png`);
        // 剪影外面没剪干净的（描边的外半截、影子的软边），和空景一比就露出来：也算他的
        const rest = crumbs(pic, laid, gap, (q) => !wide[q]);
        const edge = [];
        // 垫在他身后、不动的那件东西上，挨着他的两个像素（猫坐过的扶手上那道黑边）也算他的。挡在他前面的不算：那是它自己的边
        const lip = grow(grow(gap, art.w, art.h), art.w, art.h);
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            const q = y * W + x;
            const at = pixel(x, y);
            if (fat[q] ? stays(fat[q]) && lip[at] : rest[at] || gap[at]) edge.push(q);
          }
        for (let left = edge; left.length; ) {
          const wait = [];
          const now = [];
          for (const q of left) {
            const id = [q - 1, q + 1, q - W, q + W].map((v) => fat[v]).find((v) => v > fat[q] && !stays(v));
            id ? now.push([q, id]) : wait.push(q);
          }
          for (const [q, id] of now) fat[q] = id;
          if (!now.length) break;
          left = wait;
        }
        for (let q = 0; q < rest.length; q++) if (rest[q]) gap[q] = wide[q] = 1;
      }
      const full = laid ? await unveil() : [];
      const key = createHash('sha1').update(gap).update(wide);
      if (laid) key.update(laid.rgba);
      for (const { rgba } of full) key.update(rgba);
      for (const { p } of skins) key.update(JSON.stringify([p.x, p.y, p.w, p.h])).update(p.mask).update(p.all);
      const raw = await cache(['plate', 19, art.open ? bg : '', key.digest('hex')], async () => {
        const im = { ...pic, rgba: pic.rgba.slice() };
        for (const [at, k] of bright) if (!gap[at]) for (let c = 0; c < 3; c++) im.rgba[at * 4 + c] = Math.min(255, im.rgba[at * 4 + c] / muls[k][c]);
        const first = im.rgba.slice(); // 补之前的画
        if (laid) paste(im.rgba, laid.rgba, gap);
        else fill(im, gap);
        // 每片补丁一个格子，排进一张图里描
        const [id, size] = islands(art.w, art.h, (i) => wide[i]);
        const box = size.map(() => [1e9, 1e9, -1, -1]);
        for (let i = 0; i < id.length; i++)
          if (id[i]) {
            const b = box[id[i]];
            const [x, y] = [i % art.w, (i / art.w) | 0];
            b[0] = Math.min(b[0], x);
            b[1] = Math.min(b[1], y);
            b[2] = Math.max(b[2], x + 1);
            b[3] = Math.max(b[3], y + 1);
          }
        const reach = brim(id, art.w, art.h);
        const list = box.slice(1).map(([a, b, c, d]) => {
          const [x, y] = [Math.max(0, a - BRIM), Math.max(0, b - BRIM)];
          return { x, y, w: Math.min(art.w, c + BRIM) - x, h: Math.min(art.h, d + BRIM) - y };
        });
        const back = list.length;
        for (const { id, p } of skins) list.push(...body(id, p, first));
        const at = pack(list, 4);
        const sheet = new Uint8Array(at.w * at.h * 4);
        list.forEach((c, n) => {
          for (let j = 0; j < c.h; j++)
            for (let u = 0; u < c.w; u++) {
              const q = (c.y + j) * art.w + c.x + u;
              if (c.hole ? !c.hole[j * c.w + u] : reach[q] !== n + 1) continue;
              const from = laid && !id[q] ? laid.rgba : im.rgba;
              const o = ((c.v + j) * at.w + c.u + u) * 4;
              for (let k = 0; k < 3; k++) sheet[o + k] = c.hole ? c.rgba[(j * c.w + u) * 4 + k] : from[q * 4 + k];
              sheet[o + 3] = 255;
            }
        });
        const t = traceImage({ w: at.w, h: at.h, rgba: sheet }, { detail: 'high', unify: 1, closeup: true }); // 补丁小，别当成 logo 去简化
        return Buffer.from(JSON.stringify({ data: t.data, cells: list.map((c, n) => [c.u, c.v, c.w, c.h, c.x, c.y, ...(n < back ? [] : [c.on])]) }));
      });
      plate = JSON.parse(raw.toString());
      if (S && !ground && s.floor !== false && list.some((a) => FREE.has(a.act) && !a.inside)) ground = terrain(await ask('地面', S.ground(scene)));

      /** 手里拿的（花束、书）没算进谁的剪影：多半圈都贴着人，画里有、空景里没有。返回 [{ name, p }]，是谁的、哪一块 */
      function forgot() {
        const n = art.w * art.h;
        const out = Uint8Array.from(gap, (v) => (v ? 0 : 1));
        const off = Float32Array.from({ length: n }, (_, q) => (gap[q] ? 0 : Math.hypot(...[0, 1, 2].map((c) => pic.rgba[q * 4 + c] - laid.rgba[q * 4 + c]))));
        const diff = even(off, art.w, art.h, Math.max(1, Math.round(1.5 * U)), out);
        const [id, size] = islands(art.w, art.h, (q) => out[q] && diff[q] > 40);
        const rim = size.map(() => ({ all: 0, by: new Map() }));
        const fine = (q) => Math.min(H - 1, Math.floor((((q / art.w) | 0) + 0.5) * K)) * W + Math.min(W - 1, Math.floor(((q % art.w) + 0.5) * K));
        for (let q = 0; q < n; q++) {
          if (size[id[q]] < (12 * U) ** 2) continue;
          for (const v of [q % art.w ? q - 1 : -1, (q + 1) % art.w ? q + 1 : -1, q - art.w, q + art.w]) {
            if (v >= 0 && v < n && id[v] === id[q]) continue;
            const e = rim[id[q]];
            e.all++;
            if (v < 0 || v >= n || !gap[v]) continue;
            // 洞口比剪影大一圈，往里找两步看是谁
            const at = [1, 2, 3, 4].map((t) => q + (v - q) * t).filter((t) => t >= 0 && t < n).map(fine).find((t) => fat[t] && !soft[t]); // prettier-ignore
            if (at !== undefined) e.by.set(fat[at], (e.by.get(fat[at]) || 0) + 1);
          }
        }
        return rim.flatMap(({ all, by }, k) => {
          const [most] = [...by].sort((a, b) => b[1] - a[1]);
          const near = [...by.values()].reduce((t, v) => t + v, 0);
          if (!k || !most || near < all * 0.5) return [];
          const i = [...ids].find(([, v]) => v === most[0] - 1)?.[0];
          if (i === undefined || !list[i].shape || list[i].act === 'still') return [];
          const to = most[1] > near * 0.6 ? i : host(i);
          if (list[to].act === 'still' || size[k] > 0.5 * list.reduce((t, _, j) => t + (host(j) === host(i) ? area(pieces[j]) : 0), 0)) return [];
          const p = D.cut({ shape: { map: { w: art.w, h: art.h, id: Uint8Array.from(id, (v) => (v === k ? 1 : 0)) }, k: 1, at: [0, 0, 0, 0], size: size[k] }, loose: 2.4 * U });
          return p ? [{ name: list[to].name, p }] : [];
        });
      }

      /** 他们都走开以后的画，和要用它补的地方 */
      async function empty() {
        const hole = new Uint8Array(art.w * art.h);
        const all = new Uint8Array(art.w * art.h);
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            const id = fat[y * W + x];
            if (!id) continue;
            all[pixel(x, y)] = 1;
            if (!stays(id)) hole[pixel(x, y)] = 1;
          }
        if (!hole.some(Boolean)) return null;
        gap = grow(hole, art.w, art.h);
        wide = grow(all, art.w, art.h);
        const gone = list.map((a, i) => ({ a, p: pieces[i] })).filter(({ a }) => a.act !== 'still' || a.prop);
        const host = (a) => (a.parent === undefined ? undefined : host(list[a.parent]) || list[a.parent].name); // 长在谁身上
        const t = Date.now();
        const n = S.asked.length;
        const people = gone.map(({ a, p }) => ({ name: a.name || 'a figure', of: host(a), x: (p.x + p.w / 2) / K, y: (p.y + p.h / 2) / K }));
        const got = await ask('空景', S.empty(gap, people, (scene) => fit(scene, gap).still.map(called)));
        if (S.asked.length > n) note(`空景：Nano Banana 3 画好了，${Math.round((Date.now() - t) / 1000)} 秒`);
        retold();
        return got;
      }

      /**
       * 被前面的人挡住的身子（鹤身后的裙摆、合影里的后排）：挡着他的会走开，或者他自己会走开，就请它把前面的拿走、把后面的画完整，再和空景比，不一样的就是他的。
       * 挡着别人的也可能正让更前面的人挡着，一张画不完就分几张。拿不到的，照两头夹着猜的形状、抄他自己的花纹。返回用上的几张
       */
      async function unveil() {
        const leaves = (i) => ROAM.has(list[i].act) || list[i].act === 'crowd';
        const men = new Map(); // 主人 → 他和长在他身上的里，被别人挡着的那几块 parts；挡着他的都有谁 tops
        for (const { id, p } of skins) {
          if (!p.far) continue;
          const i = nth(id);
          const m = men.get(host(i)) || men.set(host(i), { i: host(i), parts: [], tops: new Set() }).get(host(i));
          m.parts.push({ i, p });
          for (const k of p.tops) if (!stays(ids.get(k) + 1)) m.tops.add(k); // 不动的东西空景里也有，拿不走
        }
        for (const m of men.values()) {
          const by = [...m.tops].filter((k) => leaves(m.i) || leaves(k)); // 他自己不走、前面也不走的，挡着就挡着
          const some = m.parts.some(({ p }) => p.far.reduce((t, v) => t + (v === 2 ? 1 : 0), 0) / K / K > Math.max(0.015 * area(p), (8 * U) ** 2));
          m.want = by.length > 0 && (some || bitten(m.i, new Set(by))[0] > 0.12);
          for (const k of (m.gone = new Set(by))) for (const t of men.get(k)?.tops || []) if (t !== m.i && leaves(t)) m.gone.add(t);
        }
        const rounds = [];
        for (const m of [...men.values()].filter((m) => m.want).sort((a, b) => b.i - a.i)) {
          let r = rounds.find((r) => !r.gone.has(m.i) && !r.kept.some((o) => m.gone.has(o.i)));
          if (!r && rounds.length < 3) rounds.push((r = { gone: new Set(), kept: [] }));
          if (!r) continue;
          r.kept.push(m);
          for (const k of m.gone) r.gone.add(k);
        }
        const names = (all) => all.map((m) => `「${list[m.i].name}」`).join('');
        const t = Date.now();
        const n = S.asked.length;
        const got = await Promise.all(rounds.map((r, k) => ask('身后', behind(r, k))));
        if (S.asked.length > n) note(`身后：${names(rounds.flatMap((r) => r.kept))}被挡住的身子，Nano Banana 3 画好了，${Math.round((Date.now() - t) / 1000)} 秒`);
        retold();
        const lost = rounds.filter((_, k) => !got[k]).flatMap((r) => r.kept);
        if (lost.length) note(`  ${names(lost)}被前面的人挡住的身子，是照自己的花纹猜的；加 --ai 再跑，会请 Nano Banana 3 画出来`);
        const out = [];
        for (const [k, r] of rounds.entries()) {
          if (!got[k]) continue;
          const full = fit(got[k], r.veil, [...r.gone]);
          if (full.still.length) note(`⚠ 身后那张，${names(full.still.map((i) => ({ i })))}原来的地方没空出来（他还在，或者换成了别人），这次不用它。${S.redo(`身后${k ? `-${k + 1}` : ''}`)}`);
          else dress(r, full), out.push(full);
        }
        if (out.length) stack();
        return out;

        /** 请它画一张：gone 都拿走，kept 都画完整 */
        function behind(r, k) {
          r.top = new Int16Array(art.w * art.h).fill(-1); // 这里挡着的是谁
          for (let y = 0; y < H; y++)
            for (let x = 0; x < W; x++) {
              const id = fat[y * W + x];
              if (id && r.gone.has(host(nth(id - 1)))) r.top[pixel(x, y)] = host(nth(id - 1));
            }
          r.veil = grow(Uint8Array.from(r.top, (v) => (v >= 0 ? 1 : 0)), art.w, art.h);
          // 只盖住挨着他的那一截，别处已经有空景了：照着空景接，两张的背景才对得上
          const near = new Uint8Array(art.w * art.h);
          for (const { p } of r.kept.flatMap((m) => m.parts)) {
            const band = Math.max(10 * U, 0.15 * Math.sqrt(area(p))) * K;
            const d = signedDistance(p.mask, p.w, p.h);
            for (let q = 0; q < p.far.length; q++) {
              const at = p.far[q] && (p.far[q] === 2 || d[q] > -band) ? pixel(p.x + (q % p.w), p.y + ((q / p.w) | 0)) : -1;
              if (at >= 0 && r.veil[at]) near[at] = 1;
            }
          }
          const bare = pic.rgba.slice();
          paste(bare, laid.rgba, r.veil);
          const spot = (i) => ({ name: list[i].name || 'a figure', x: (pieces[i].x + pieces[i].w / 2) / K, y: (pieces[i].y + pieces[i].h / 2) / K });
          return S.behind(near, [...r.gone].map(spot), r.kept.map((m) => spot(m.i)), bare, k, (scene) => fit(scene, r.veil, [...r.gone]).still.map(called));
        }

        /** full 是画完整的：从每个人露着的地方往被挡住的地方漫，和空景不一样的才过得去，先到的算谁的 */
        function dress({ kept, veil, top }, full) {
          const n = art.w * art.h;
          const off = Float32Array.from({ length: n }, (_, q) => (veil[q] ? Math.hypot(...[0, 1, 2].map((c) => full.rgba[q * 4 + c] - laid.rgba[q * 4 + c])) : 0));
          const diff = even(off, art.w, art.h, Math.max(1, Math.round(1.5 * U)), veil);
          const whose = new Int16Array(n);
          let line = [];
          kept.forEach((m, e) => {
            for (const [k, p] of pieces.entries()) {
              if (host(k) !== m.i) continue;
              for (let q = 0; q < p.mask.length; q++) {
                const at = p.mask[q] ? pixel(p.x + (q % p.w), p.y + ((q / p.w) | 0)) : -1;
                if (at >= 0 && !whose[at]) (whose[at] = e + 1), line.push(at);
              }
            }
          });
          const bare = whose.slice(); // 本来就露着的
          while (line.length) {
            const next = [];
            for (const q of line)
              for (const v of [q % art.w ? q - 1 : -1, (q + 1) % art.w ? q + 1 : -1, q - art.w, q + art.w]) {
                if (v < 0 || v >= n || whose[v] || !veil[v] || diff[v] < 24) continue;
                if (top[v] >= 0 && top[v] < kept[whose[q] - 1].i) continue; // 那里原来站着的在他身后，挡不着他
                whose[v] = whose[q];
                next.push(v);
              }
            line = next;
          }
          kept.forEach((m, e) => {
            const his = Uint8Array.from(whose, (v, q) => (v === e + 1 && !bare[q] ? 1 : 0));
            // 里面的小洞是衣服和背景的颜色碰巧差不多，填上；前面的人身上没剪干净的几点也填上
            const [id, size] = islands(art.w, art.h, (q) => whose[q] !== e + 1);
            const open = new Uint8Array(size.length);
            for (let q = 0; q < n; q++) if (id[q] && ((!veil[q] && size[id[q]] > (6 * U) ** 2) || q % art.w === 0 || (q + 1) % art.w === 0 || q < art.w || q >= n - art.w)) open[id[q]] = 1;
            const big = his.reduce((t, v) => t + v, 0) * 0.1;
            for (let q = 0; q < n; q++) if (id[q] && !open[id[q]] && size[id[q]] < Math.max(big, (14 * U) ** 2)) his[q] = 1;
            wear(m, his, Uint8Array.from(bare, (v) => (v === e + 1 ? 1 : 0)), full, veil);
          });
        }

        /** 找出来的身子 his 安到他身上：挨着头、手的一小圈归头、手，别的都归身子。bare 是他露着的 */
        function wear({ i, parts }, his, bare, full, veil) {
          const root = pieces[i];
          const whole = his.slice();
          for (const { i: k, p } of parts) {
            if (k === i) continue;
            const body = new Uint8Array(p.w * p.h);
            stamp(body, p, root, 1);
            const [d, far] = [signedDistance(p.mask, p.w, p.h), signedDistance(body, p.w, p.h)];
            const band = Math.max(10 * U, 0.15 * Math.sqrt(area(p))) * K;
            const strip = clamp(Math.sqrt(area(p)) * 0.08, 1.5 * U, 9 * U) * K; // 挨着身子的一条两边都要有，转头才不露缝
            for (let q = 0; q < p.far.length; q++) {
              const at = p.far[q] ? pixel(p.x + (q % p.w), p.y + ((q / p.w) | 0)) : 0;
              if (!p.far[q] || !veil[at]) continue;
              p.all[q] = p.far[q] = his[at] && d[q] > -band && d[q] > far[q] ? 1 : 0;
              if (p.far[q] && far[q] < -strip) whole[at] = 0;
            }
            p.drawn = full;
            reshape(k, p);
          }
          let [x, y, X, Y] = [root.x / K, root.y / K, (root.x + root.w) / K, (root.y + root.h) / K].map((v, c) => (c < 2 ? Math.floor(v) : Math.ceil(v)));
          for (let q = 0; q < whole.length; q++) if (whole[q]) (x = Math.min(x, q % art.w)), (X = Math.max(X, (q % art.w) + 1)), (y = Math.min(y, (q / art.w) | 0)), (Y = Math.max(Y, ((q / art.w) | 0) + 1));
          const [w, h] = [Math.min(W, X * K) - x * K, Math.min(H, Y * K) - y * K];
          const o = { x: x * K, y: y * K, w, h, mask: new Uint8Array(w * h), all: new Uint8Array(w * h), far: new Uint8Array(w * h), drawn: full };
          stamp(o.mask, o, root, 1);
          if (root.all) stamp(o.all, o, { ...root, mask: root.all.map((v, q) => (v && !(root.far?.[q] && veil[pixel(root.x + (q % root.w), root.y + ((q / root.w) | 0))]) ? v : 0)) }, 1);
          // 一个像素里再分细一点，边才是顺的
          const soft = even(Float32Array.from(whole, (v, q) => v || bare[q]), art.w, art.h, 1);
          for (let q = 0; q < o.mask.length; q++) {
            const [u, v] = [(o.x + (q % w) + 0.5) / K - 0.5, (o.y + ((q / w) | 0) + 0.5) / K - 0.5];
            const [a, b] = [clamp(Math.floor(u), 0, art.w - 2), clamp(Math.floor(v), 0, art.h - 2)];
            const at = b * art.w + a;
            const has = (soft[at] * (1 - u + a) + soft[at + 1] * (u - a)) * (1 - v + b) + (soft[at + art.w] * (1 - u + a) + soft[at + art.w + 1] * (u - a)) * (v - b);
            if (o.mask[q]) o.all[q] = 1;
            else if (has > 0.5 && [veil, whole].some((m) => m[Math.round(clamp(v, 0, art.h - 1)) * art.w + Math.round(clamp(u, 0, art.w - 1))])) o.all[q] = o.far[q] = 1;
          }
          if (!root.all) skins.push({ id: ids.get(i), p: root });
          reshape(i, Object.assign(root, o));
        }

        /** 身子变大了，图集里的格子、占的地方跟着变；自己会走的，脚和腿也重新量 */
        function reshape(i, p) {
          const o = actors[ids.get(i)];
          const body = { ...p, mask: p.all };
          cells[o.cell] = body;
          o.home = home(p);
          if (!FREE.has(o.act)) return;
          if (!list[i].foot) o.foot = soles(body).map((v) => round(v));
          o.legs = legs(body);
        }
      }
      /** 空景（或身后）对到画上，hole 是要补的地方；still 是拿走的那些（some）里谁原来的地方没空出来：演员表里的第几个 */
      function fit(scene, hole, some = [...list.keys()].filter((i) => list[i].act !== 'still' || list[i].prop)) {
        if (!fitted.has(scene)) {
          const { rgba } = lay(pic, hole, scene);
          fitted.set(scene, { rgba, still: some.filter((i) => ghost(pic, { ...pic, rgba }, spots(i))) });
        }
        return fitted.get(scene);
      }
      /** 谁原来的地方没空出来，那一块当没有空景：洞里照四周的花纹补，洞外还是原画。不然他一走开，原地还站着一个 */
      function mend(rgba, who) {
        const his = actors.map((_, k) => who.includes(nth(k)));
        const hole = new Uint8Array(art.w * art.h);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (his[fat[y * W + x] - 1]) hole[pixel(x, y)] = 1;
        const im = { ...pic, rgba: paste(pic.rgba.slice(), rgba, gap) };
        fill(im, grow(hole, art.w, art.h).map((v, q) => v & gap[q]));
        return paste(rgba.slice(), im.rgba, halo(hole, art.w, art.h, Math.round(Math.max(art.w, art.h) * 0.05)));
      }
      /** actors 里的第几个 → 演员表里的第几个，一群人里的头都算那一群 */
      function nth(n) {
        return [...ids].reduce((t, [i, k]) => (k <= n && (t === null || k > ids.get(t)) ? i : t), null);
      }
      /** from 里 hole 那些地方贴到 to 上 */
      function paste(to, from, hole) {
        for (let q = 0; q < hole.length; q++) if (hole[q]) for (let c = 0; c < 3; c++) to[q * 4 + c] = from[q * 4 + c];
        return to;
      }
      /** 他在原图上占着哪些像素 */
      function spots(i) {
        const p = pieces[i];
        const m = new Uint8Array(art.w * art.h);
        for (let j = 0; j < p.h; j++) for (let u = 0; u < p.w; u++) if (p.mask[j * p.w + u]) m[pixel(p.x + u, p.y + j)] = 1;
        return m;
      }
      function called(i) {
        return list[i].name || `第 ${i + 1} 个演员`;
      }
      /** 重画过的说一声 */
      function retold() {
        const those = (who) => who.map((v) => `「${v}」`).join('');
        for (const { title, who, left } of S.redone.splice(0)) note(`  ${title}里${those(who)}原来的地方没空出来，重画了一张，${left.length ? `还剩${those(left)}` : '空出来了'}`);
        for (const { title, why } of S.failed.splice(0)) note(`  ${title}要重画，没画成：${why}`);
      }
    }

    /** 地面的色图 → 几个多边形：里面有柜子、桌子的地方挖掉，挖掉的洞用一条缝连到外圈，还是一个多边形 */
    function terrain(map) {
      if (!map) return null;
      const c = Math.max(2, Math.max(art.w, art.h) / 240); // 一格多大
      const [w, h] = [Math.ceil(art.w / c), Math.ceil(art.h / c)];
      let on = new Uint8Array(w * h);
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          let n = 0;
          for (let v = 0; v < 4; v++)
            for (let u = 0; u < 4; u++) {
              const X = Math.min(map.w - 1, Math.floor((((i + (u + 0.5) / 4) * c) / art.w) * map.w));
              const Y = Math.min(map.h - 1, Math.floor((((j + (v + 0.5) / 4) * c) / art.h) * map.h));
              if (map.id[Y * map.w + X] === 1) n++;
            }
          on[j * w + i] = n > 9 ? 1 : 0;
        }
      // 碎的小洞填上，离墙、柜子留一格，太小的一片不算
      const [hole, room] = islands(w, h, (i) => !on[i]);
      on = on.map((v, i) => (v || room[hole[i]] < 6 ? 1 : 0));
      const slim = on.map((v, i) => (v && (i % w === 0 || on[i - 1]) && (i % w === w - 1 || on[i + 1]) && (i < w || on[i - w]) && (i >= w * (h - 1) || on[i + w]) ? 1 : 0));
      const [id, size] = islands(w, h, (i) => slim[i]);
      const out = [];
      const stood = new Set(); // 有人站着的那几片
      for (const o of actors) {
        if (!FREE.has(o.act)) continue;
        const [x, y] = o.foot.map((v) => Math.floor(v / c));
        for (let j = Math.max(0, y - 2); j <= Math.min(h - 1, y + 2); j++) for (let i = Math.max(0, x - 2); i <= Math.min(w - 1, x + 2); i++) stood.add(id[j * w + i]);
      }
      size.forEach((n, k) => {
        if (!k || n < w * h * 0.004) return;
        if (!stood.has(k) && Math.floor(id.lastIndexOf(k) / w) * c < s.horizon) return; // 整片都在地平线上面，又没人站着：把天涂成地了
        out.push(keyhole(contour(w, h, (i) => id[i] === k)).map(([x, y]) => [round(Math.min(art.w, x * c)), round(Math.min(art.h, y * c))]));
      });
      if (out.length) note(`  能走的地面从画里认出来了（${S.dir}/地面.png），走错地方就自己写 floor`);
      return out.length ? out : null;
    }

    /** 被压住的那块身子：只照他自己身上的颜色和花纹补，补到边线外一点，贴上去才没有缝 */
    function body(on, p, rgba) {
      const pad = 3 + BRIM;
      const [x, y] = [Math.max(0, Math.floor(p.x / K) - pad), Math.max(0, Math.floor(p.y / K) - pad)];
      const [w, h] = [Math.min(art.w, Math.ceil((p.x + p.w) / K) + pad) - x, Math.min(art.h, Math.ceil((p.y + p.h) / K) + pad) - y];
      const im = { w, h, rgba: new Uint8ClampedArray(w * h * 4) };
      for (let j = 0; j < h; j++) im.rgba.set(rgba.subarray(((y + j) * art.w + x) * 4, ((y + j) * art.w + x + w) * 4), j * w * 4);
      const [need, mine, given] = [new Uint8Array(w * h), new Uint8Array(w * h), new Uint8Array(w * h)]; // given：请它画出来的
      for (let j = 0; j < p.h; j++)
        for (let u = 0; u < p.w; u++) {
          const q = j * p.w + u;
          if (!p.all[q]) continue;
          const at = (((p.y + j) / K) | 0) * w - y * w + (((p.x + u) / K) | 0) - x;
          if (p.mask[q]) mine[at] = 1;
          else if (p.drawn && p.far?.[q]) given[at] = 1;
          else need[at] = p.all[q];
        }
      // 帽子底下（2，帽檐是 3）：挨着的那圈里最多的颜色，一般就是头发。四周全是他自己的（树上的苹果、胸前的徽章）不是帽子，照花纹补
      const hair = new Map();
      let [own, ring] = [0, 0];
      for (let q = 0; q < need.length; q++) {
        if (need[q] !== 2) continue;
        const r = Math.ceil(3 * U);
        for (let v = -r; v <= r; v++)
          for (let u = -r; u <= r; u++) {
            const [X, Y] = [(q % w) + u, ((q / w) | 0) + v];
            if (X < 0 || Y < 0 || X >= w || Y >= h || need[Y * w + X]) continue;
            ring++;
            if (!mine[Y * w + X]) continue;
            own++;
            const c = im.rgba.subarray((Y * w + X) * 4, (Y * w + X) * 4 + 3);
            const key = c.reduce((t, v) => t * 16 + (v >> 4), 0);
            const e = hair.get(key) || { n: 0, c: [0, 0, 0] };
            e.n++;
            for (let k = 0; k < 3; k++) e.c[k] += c[k];
            hair.set(key, e);
          }
      }
      const flat = own < ring * 0.9 && [...hair.values()].sort((a, b) => b.n - a.n)[0];
      let hole = need;
      // 被拿走的东西边上有一圈白边、晕开的颜色，照着它补会补出一个平的圆斑：多挖一圈，照外面的花纹补
      const loot = !flat && s.prank && actors[s.prank.who].on === on;
      for (let r = 0; r < Math.ceil((loot ? 5 : 1.1) * Math.max(1, U)); r++) hole = grow(hole, w, h);
      const lid = need.map((v) => (v > 1 ? 1 : 0));
      for (let q = 0; q < hole.length; q++) if (flat && hole[q] && (lid[q] || grow1(lid, q, w))) for (let k = 0; k < 3; k++) im.rgba[q * 4 + k] = flat.c[k] / flat.n;
      const rest = hole.map((v, q) => (v && !(flat && (lid[q] || grow1(lid, q, w))) ? 1 : 0));
      fill(im, rest, { out: mine.map((v) => (v ? 0 : 1)), near: 0.3 * Math.max(w, h) });
      if (p.drawn) {
        let ring = given;
        for (let r = 0; r < Math.ceil(1.1 * Math.max(1, U)) + BRIM; r++) {
          ring = grow(ring, w, h);
          if (r === Math.ceil(1.1 * Math.max(1, U)) - 1) hole = hole.map((v, q) => v || ring[q]);
        }
        for (let q = 0; q < ring.length; q++) if (ring[q] && !rest[q]) for (let k = 0; k < 3; k++) im.rgba[q * 4 + k] = p.drawn.rgba[(((q / w) | 0) + y) * art.w * 4 + ((q % w) + x) * 4 + k];
      }
      // 一块一块分开放，免得隔得远的两小块占一大格
      const [id, size] = islands(w, h, (i) => hole[i]);
      const part = brim(id, w, h);
      return size.slice(1).map((_, n) => {
        let [a, b, c, d] = [w, h, 0, 0];
        for (let i = 0; i < part.length; i++) if (part[i] === n + 1) (a = Math.min(a, i % w)), (b = Math.min(b, (i / w) | 0)), (c = Math.max(c, (i % w) + 1)), (d = Math.max(d, ((i / w) | 0) + 1));
        const o = { x: x + a, y: y + b, w: c - a, h: d - b, on, hole: new Uint8Array((c - a) * (d - b)), rgba: new Uint8Array((c - a) * (d - b) * 4) };
        for (let v = 0; v < o.h; v++)
          for (let u = 0; u < o.w; u++) {
            const q = (b + v) * w + a + u;
            o.hole[v * o.w + u] = part[q] === n + 1 ? 1 : 0;
            for (let k = 0; k < 3; k++) o.rgba[(v * o.w + u) * 4 + k] = im.rgba[q * 4 + k];
          }
        return o;
      });
    }

    // 剪影图集
    const boxes = cells.map((p) => ({ w: Math.ceil(p.w / K) + 2, h: Math.ceil(p.h / K) + 2 }));
    const sheet = pack(boxes, 2);
    const LP = cells.map((p, i) => curves(p, K, { dx: boxes[i].u + 1 - p.x / K, dy: boxes[i].v + 1 - p.y / K }));
    const cover = encode(LP, () => ({ c0: [255, 255, 255], a: 255 }), { w: sheet.w, h: sheet.h, prec: 8, a: 1 }).buf;
    const spots = boxes.map((b) => [b.u + 1, b.v + 1]);
    for (const o of actors) {
      Object.defineProperty(o, 'at', { value: o.cell }); // 对照图还要用，不写进网页
      o.cell = spots[o.cell];
      if (o.shade) o.shade.cell = spots[o.shade.cell];
    }
    // 每个像素归谁，也是矢量：一个演员一块
    // 描在一起，相邻两个人的分界才严丝合缝。编号写在颜色的红里，绿里记着是不是影子
    const n = actors.length + 1;
    const lot = new Int32Array(N);
    for (let i = 0; i < N; i++) lot[i] = fat[i] + (fat[i] && (soft[i] || !owner[i]) ? n : 0);
    const mine = encode(loops(arcs(lot, W, H, K, { tol: 0.3, prec: 8 }), n * 2).map((l, i) => (i % n ? l : [])), (r) => ({ c0: [r % n, r < n ? 0 : 255, 0], a: 255 }), { w: art.w, h: art.h, prec: 8, a: 1 }).buf;

    if (ground && !D.stamp(ground, 0, 0, W, H).some(Boolean)) die(`floor 整个在画外面，这张画是 ${art.w}×${art.h}`);
    if (s.eyes === false) for (const o of actors) delete o.eyes; // 谁的眼睛都不亮
    if (S?.missing.length) note(`图层里没有${S.missing.join('、')}，这次没用上。要补就加 --ai 再跑，只画缺的`);
    if (actors.length) note(`剪出 ${actors.length} 个演员：${Object.entries(actors.reduce((t, o) => ((t[o.act] = (t[o.act] || 0) + 1), t), {})).map(([k, n]) => `${ACTS[k]} ${n}`).join('，')}`); // prettier-ignore
    else if (!loose) note('没写演员表：关灯后画自己的碎片会飘起来，照到哪哪就飞回去。想让画里的人和东西活过来，加 --ai 自动找，或者照 --help 写一份');
    return {
      spec: {
        cast: actors,
        sheet: [sheet.w, sheet.h],
        plate: plate?.cells || [],
        floor: ground,
        block: [].concat(s.block).map((b) => pts(b, 'block')[0]).map((b) => (b.length === 4 ? b : die(`block 的格式是 "中心x,中心y,半宽,半高"，收到「${b}」`))), // prettier-ignore
        horizon: s.horizon ?? null,
        eyes: s.eyes ? [].concat(s.eyes).map((e) => pts(e, 'eyes')) : [],
        lamps: lights,
        prank: s.prank,
        moon: s.moon || ((s.horizon ?? null) === null && actors.length ? 'window' : 'sky'), // 没写演员表的什么画都有，云影到处都合适
        light: s.light,
        night: s.night,
        dim: dim(small[0]),
        ink: s.ink || '#2a2224',
        line: s.line ?? 1,
        auto: s.auto,
        seed: s.seed,
      },
      blobs: used ? { cover, mine, plate: zlib.inflateRawSync(Buffer.from(plate.data, 'base64')) } : {},
      sounds: (o) => cue({ ...o, die, list, indoors: (s.moon || ((s.horizon ?? null) === null && actors.length ? 'window' : 'sky')) === 'window', of: (i) => (list[i].act === 'crowd' ? actors.filter((a) => a.of === i) : [actors[ids.get(i)]].filter(Boolean)) }),
      proof: actors.length ? () => proof(art, D, owner, fat, cells, actors, plate) : null,
    };
  },
};

/** 声音表：谁出什么声记在他身上，其余的给整个场景。没写的只给不会错的那几样，别的不出声 */
function cue({ given, use, pics, die, list, of, indoors }) {
  const names = list.map((a) => a.name).filter(Boolean);
  const voices = given.voices ?? {};
  if (typeof voices !== 'object' || Array.isArray(voices)) die('sounds 的 voices 写成 { "演员的名字": "声音的名字", … }');
  const said = new Map();
  for (const [name, ref] of Object.entries(voices)) {
    const exact = list.flatMap((a, i) => (a.name === name ? [i] : []));
    const hit = exact.length ? exact : list.flatMap((a, i) => (a.name.includes(name) ? [i] : []));
    if (!hit.length) die(`sounds 的 voices 里写了「${name}」，演员表里没有这个人，有的是：${names.join('、')}`);
    if (!exact.length && hit.length > 1) die(`sounds 的 voices 里写的「${name}」分不清是谁：${hit.map((i) => list[i].name).join('、')}`);
    for (const i of hit) said.set(i, ref);
  }
  const usual = { sleep: 'snore/person', float: 'whoosh/cloth 0.4', fly: 'whoosh/cloth 0.5' };
  list.forEach((a, i) => {
    const ref = said.has(i) ? said.get(i) : (a.voice ?? (a.act === 'crowd' ? undefined : usual[a.act]));
    if (ref === undefined) return; // 一群人没写就是憋着笑
    const v = use(ref, `${a.name || `第 ${i + 1} 个演员`}的声音`);
    for (const o of of(i)) if (v || a.act === 'crowd') o.voice = v || false;
  });
  const walks = list.some((a) => FREE.has(a.act) && a.act !== 'ride');
  if (given.bed === undefined) pics[0].bed = [use('night/crickets 0.8', 'bed', 'bed')];
  const pick = (k, usual, kind) => use(given[k] === undefined ? usual : given[k], `sounds 的 ${k}`, kind);
  return {
    step: walks ? pick('step', indoors ? 'step/heels' : 'step/concrete', 'step') : null,
    off: pick('off', indoors ? 'switch/industrial' : 'switch/wall'),
    on: pick('on', indoors ? 'switch/industrial' : 'switch/wall'),
    torch: use('switch/lamp', 'torch'),
  };
}

/** 模型写的演员表：只留认得的动作和写法，重名的只要第一个。它看到的姿势比它挑的动作准，两样对不上就照姿势来 */
function draft(v) {
  const cast = [];
  const under = new Map(); // 谁在谁上面
  const mild = v.kind === 'people' || v.kind === 'child'; // 家人的照片、孩子的画，眼睛在黑里发光有点瘆人
  for (const c of [].concat(v.cast || [])) {
    if (!c?.name || !(c.act in ACTS) || cast.length >= 28 || cast.some((b) => b.name === c.name)) continue;
    const o = { name: String(c.name), act: c.act };
    if (c.on && c.on !== c.name) o.on = c.on;
    if (!o.on && c.pose === 'standing' && c.free === true && ['breathe', 'turn', 'lift', 'sleep'].includes(o.act)) o.act = 'walk';
    if (!o.on && ['crouching', 'sitting', 'lying'].includes(c.pose) && o.act === 'walk') o.act = 'breathe';
    if (o.on && o.act === 'turn' && c.faces === 'side') o.act = 'lift';
    if (c.atop && c.atop !== c.name) under.set(o, c.atop);
    if (c.from in SIDES) o.from = c.from;
    if (o.act === 'turn' && c.by >= 8 && c.by < 30) o.by = c.by;
    if (o.act === 'turn' && c.faces === 'half') o.by = Math.min(o.by || 20, 20);
    if (c.lamp === true) o.lamp = true;
    if (c.act === 'crowd' && WEAR.includes(c.wear)) o.wear = c.wear;
    if (c.act === 'crowd' && c.tall >= 2 && c.tall <= 9) o.tall = c.tall;
    cast.push(o);
  }
  for (const o of cast) if (o.on && !cast.some((b) => b.name === o.on)) delete o.on;
  // 垫在他底下的那件东西写在他前面：他画在它上面，走开时才知道是从它上面下来的
  for (const [o, name] of under) {
    const [i, k] = [cast.indexOf(o), cast.findIndex((b) => b.name === name)];
    if (k > i && cast[k].act === 'still') cast.splice(i, 0, ...cast.splice(k, 1));
  }
  return { draft: true, ...(mild ? { eyes: false } : {}), ...(v.kind === 'child' ? { night: 1.6 } : {}), cast };
}

/** 画有多暗：提亮用的两个数，关灯时的和手电筒下的。亮度 y 乘 (1 + k) / (y + k)，中等亮度的地方正好提到 to。再怎么提，关了灯也要比开着灯暗 */
function dim({ w, h, rgba }) {
  const y = [];
  const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  for (let i = 0; i < w * h; i++) if (rgba[i * 4 + 3] > 128) y.push(0.2126 * lin(rgba[i * 4]) + 0.7152 * lin(rgba[i * 4 + 1]) + 0.0722 * lin(rgba[i * 4 + 2]));
  y.sort((a, b) => a - b);
  const mid = y.length ? (y[y.length >> 1] + y[Math.floor(y.length * 0.75)]) / 2 : 1;
  const [k, torch] = [0.36, 0.17].map((to) => (mid < to * 0.96 ? round((Math.max(mid, 0.004) * (1 - to)) / (to - Math.max(mid, 0.004)), 4) : 1e4));
  const seen = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.min(1, v) ** (1 / 2.4) - 0.055);
  const mean = (f) => y.reduce((t, v) => t + seen(f(v)), 0) / (y.length || 1);
  const night = (k) => mean((v) => (v * (1 + k) * 0.075) / (v + k)); // 0.075：夜里的蓝光有多弱，和 play.js 里一致
  let [lo, hi] = [k, k];
  for (const most = mean((v) => v) * 0.7; night(hi) > most && hi < 1e3; hi *= 1.5) lo = hi;
  return [round((lo + hi) / 2, 4), torch];
}

/** 格子图里一片的轮廓：[外圈, 洞, 洞…]，每圈是一串格点，拐弯不多的地方拉直 */
function contour(w, h, on) {
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && on(y * w + x);
  const next = new Map(); // 每条边：从哪个格点到哪个格点，里面总在右手边
  const link = (a, b, c, d) => (next.get(b * (w + 1) + a) || next.set(b * (w + 1) + a, []).get(b * (w + 1) + a)).push([c, d]);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!at(x, y)) continue;
      if (!at(x, y - 1)) link(x, y, x + 1, y);
      if (!at(x + 1, y)) link(x + 1, y, x + 1, y + 1);
      if (!at(x, y + 1)) link(x + 1, y + 1, x, y + 1);
      if (!at(x - 1, y)) link(x, y + 1, x, y);
    }
  const out = [];
  for (const [k, list] of next)
    while (list.length) {
      const ring = [[k % (w + 1), Math.floor(k / (w + 1))]];
      for (;;) {
        const [x, y] = ring.at(-1);
        const to = next.get(y * (w + 1) + x)?.pop();
        if (!to) break;
        ring.push(to);
      }
      ring.pop();
      if (ring.length > 3) out.push(simple(ring));
    }
  const size = (r) => Math.abs(r.reduce((t, [x, y], i) => t + x * r[(i + 1) % r.length][1] - y * r[(i + 1) % r.length][0], 0));
  return out.sort((a, b) => size(b) - size(a));
}
/** 折线里离直线不到一格的点去掉 */
function simple(ring) {
  const far = ring.reduce((b, p, i) => (Math.hypot(p[0] - ring[0][0], p[1] - ring[0][1]) > Math.hypot(ring[b][0] - ring[0][0], ring[b][1] - ring[0][1]) ? i : b), 0);
  const cut = (list) => {
    const [a, b] = [list[0], list.at(-1)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    let [best, at] = [0.9, 0];
    list.forEach((p, i) => {
      const d = Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / l;
      if (d > best) [best, at] = [d, i];
    });
    return at ? [...cut(list.slice(0, at + 1)).slice(0, -1), ...cut(list.slice(at))] : [a, b];
  };
  return [...cut(ring.slice(0, far + 1)).slice(0, -1), ...cut([...ring.slice(far), ring[0]]).slice(0, -1)];
}
/** 带洞的一片 → 一个多边形：每个洞从最近的地方开一条没有宽度的缝接到外圈 */
function keyhole([out, ...holes]) {
  let ring = out;
  for (const hole of holes) {
    let best = [1e9, 0, 0];
    ring.forEach((p, i) =>
      hole.forEach((q, j) => {
        const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
        if (d < best[0]) best = [d, i, j];
      }),
    );
    const [, i, j] = best;
    ring = [...ring.slice(0, i + 1), ...hole.slice(j), ...hole.slice(0, j + 1), ...ring.slice(i)];
  }
  return ring;
}

/** 只留够粗的地方：比 2r 细的线去掉，粗的边角照旧 */
function thick(mask, w, h, r) {
  const d = signedDistance(mask, w, h);
  const far = signedDistance(Uint8Array.from(d, (v) => (v > r ? 1 : 0)), w, h);
  return mask.map((v, i) => (v && far[i] >= -r - 1 ? 1 : 0));
}
/** 旁边三个像素以内有没有 */
const grow1 = (m, q, w) => [1, 2, 3].some((r) => m[q - r] || m[q + r] || m[q - r * w] || m[q + r * w]);
/** 补的地方多描一圈：裁开的边上容易描出几条亮丝，让它们落在外面看不见的地方。id 是第几片，返回连外面那一圈也编好号的 */
const BRIM = 3;
function brim(id, w, h) {
  let o = Int32Array.from(id);
  for (let k = 0; k < BRIM; k++) {
    const now = o;
    o = now.map((v, q) => v || (q % w && now[q - 1]) || ((q + 1) % w && now[q + 1]) || now[q - w] || now[q + w] || 0);
  }
  return o;
}
/** 抹匀：四周 r 格里的平均。only 圈了哪里就只算哪里 */
function even(v, w, h, r, only) {
  const [s, n] = [new Float64Array((w + 1) * (h + 1)), new Float64Array((w + 1) * (h + 1))];
  for (let y = 0; y < h; y++)
    for (let x = 0, a = 0, b = 0; x < w; x++) {
      const q = y * w + x;
      if (!only || only[q]) (a += v[q]), b++;
      s[(y + 1) * (w + 1) + x + 1] = s[y * (w + 1) + x + 1] + a;
      n[(y + 1) * (w + 1) + x + 1] = n[y * (w + 1) + x + 1] + b;
    }
  return Float32Array.from({ length: w * h }, (_, q) => {
    const [x, y] = [q % w, (q / w) | 0];
    const [a, b, c, d] = [Math.max(0, x - r), Math.max(0, y - r) * (w + 1), Math.min(w, x + r + 1), Math.min(h, y + r + 1) * (w + 1)];
    return (s[d + c] - s[b + c] - s[d + a] + s[b + a]) / (n[d + c] - n[b + c] - n[d + a] + n[b + a] || 1);
  });
}
/** 往外长一圈 */
function grow(m, w, h) {
  const o = m.slice();
  for (let i = 0; i < w * h; i++) {
    if (m[i]) continue;
    const x = i % w;
    if ((x && m[i - 1]) || (x < w - 1 && m[i + 1]) || (i >= w && m[i - w]) || (i < w * h - w && m[i + w])) o[i] = 1;
  }
  return o;
}

/** 货架排版：给每个格子写上 u v，返回整张的大小 */
function pack(list, gap) {
  const wide = Math.max(64, ...list.map((c) => c.w + gap * 2), Math.ceil(Math.sqrt(list.reduce((t, c) => t + (c.w + gap) * (c.h + gap), 0)) * 1.1));
  let [x, y, row] = [gap, gap, 0];
  for (const c of list.slice().sort((a, b) => b.h - a.h)) {
    if (x + c.w + gap > wide) [x, y, row] = [gap, y + row + gap, 0];
    [c.u, c.v] = [x, y];
    x += c.w + gap;
    row = Math.max(row, c.h);
  }
  return { w: wide, h: y + row + gap };
}

/** 给人看的对照图：上面左边标出剪了哪些、归谁，右边是人都走光以后的样子；下面是一个个剪下来的演员 */
function proof(art, D, owner, fat, cells, actors, plate) {
  const { K, W } = D;
  const k = Math.min(1100 / art.h, 800 / art.w);
  const [w, high] = [Math.round(art.w * k), Math.round(art.h * k)];
  const solo = actors.map((o, i) => [o, i + 1]).filter(([o]) => o.act !== 'crowd');
  const cw = solo.length > 20 ? 190 : solo.length > 8 ? 260 : 320;
  const cols = Math.max(1, Math.min(solo.length, Math.floor(1624 / (cw + 6))));
  const rows = Math.ceil(solo.length / cols);
  const ch = cw;
  const S = new Sheet(Math.max(w * 2 + 24, cols * (cw + 6) + 10), high + 16 + rows * (ch + 6));
  const bare = { ...art, grain: null };
  const full = player.codimgRaster(bare, k, 0, 0, w, high);
  const TINT = [[255, 92, 92], [90, 210, 255], [255, 214, 64], [150, 255, 120], [255, 130, 255], [255, 170, 80]]; // prettier-ignore
  const lit = new Uint8ClampedArray(full);
  const at = (x, y) => Math.min(D.H - 1, Math.floor(((y + 0.5) / k) * K)) * W + Math.min(W - 1, Math.floor(((x + 0.5) / k) * K));
  const who = (x, y) => owner[at(x, y)] || 0;
  for (let y = 0; y < high; y++)
    for (let x = 0; x < w; x++) {
      const id = who(x, y);
      const o = (y * w + x) * 4;
      const edge = id !== who(x + 1, y) || id !== who(x, y + 1);
      const c = TINT[(id || who(x + 1, y) || who(x, y + 1)) % TINT.length];
      for (let i = 0; i < 3; i++) lit[o + i] = edge ? c[i] : id ? lit[o + i] * 0.8 + c[i] * 0.2 : lit[o + i] * 0.55;
    }
  S.blit({ w, h: high, px: lit }, 8, 8, w, high);
  for (const [o, n] of solo) S.text(n, 8 + Math.round((o.home[0] + o.home[2] / 2) * k) - 6, 8 + Math.round(o.home[1] * k), [255, 255, 255], 2);
  // 人都走光：和网页里一样，只换掉归他们的像素
  const p = unpack(plate.data);
  for (const [u, v, pw, ph, x, y, on] of plate.cells) {
    if (on !== undefined) continue;
    const [a, b, c, d] = [Math.floor(x * k), Math.floor(y * k), Math.ceil((x + pw) * k), Math.ceil((y + ph) * k)];
    const im = player.codimgRaster(p, k, (x - u) * k - a, (y - v) * k - b, c - a, d - b);
    for (let j = 0; j < d - b; j++)
      for (let i = 0; i < c - a; i++) {
        const [X, Y] = [a + i, b + j];
        if (X >= w || Y >= high || !fat[at(X, Y)]) continue;
        const [q, o] = [(j * (c - a) + i) * 4, (Y * w + X) * 4];
        const t = im[q + 3] / 255;
        for (let m = 0; m < 3; m++) full[o + m] = im[q + m] * t + full[o + m] * (1 - t);
      }
  }
  S.blit({ w, h: high, px: full }, 16 + w, 8, w, high);
  solo.forEach(([o, n], i) => {
    const c = cells[o.at];
    const f = Math.min(cw / c.w, ch / c.h, 4 / K);
    const [a, b] = [Math.max(1, Math.round(c.w * f)), Math.max(1, Math.round(c.h * f))];
    const px = player.codimgRaster(bare, K * f, -c.x * f, -c.y * f, a, b);
    for (let y = 0; y < b; y++)
      for (let x = 0; x < a; x++) {
        const on = c.mask[Math.min(c.h - 1, Math.floor((y + 0.5) / f)) * c.w + Math.min(c.w - 1, Math.floor((x + 0.5) / f))];
        if (!on) px.set([225, 0, 190, 255], (y * a + x) * 4);
      }
    const [X, Y] = [8 + (i % cols) * (cw + 6), 16 + high + Math.floor(i / cols) * (ch + 6)];
    S.blit({ w: a, h: b, px }, X, Y, a, b);
    S.text(n, X + 2, Y + 2, [255, 255, 255], 2);
  });
  return { w: S.w, h: S.h, px: S.px };
}
