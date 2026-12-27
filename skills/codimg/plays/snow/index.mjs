// 落雪：说明和准备工作。认出画里哪里近、哪些面朝上（共用的 depth.mjs），挑出能积雪的边（ledge.mjs）和面（cover.mjs）、特写里挂得住雪片的睫毛发丝（cling.mjs），交给网页去下雪
import { look } from '../depth.mjs';
import { ledges } from './ledge.mjs';
import { cover } from './cover.mjs';
import { cling } from './cling.mjs';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export default {
  order: 14,
  name: '落雪',
  line: '雪一片片落下来，一点点积厚，帽檐、伞顶、屋脊、地上都盖住；手一拂就推走，一抖就裂成块、顺着边滑下来掉在地上，抖完还是原来那张画',
  suits: '有人、有动物、有屋顶、有街景的；阴天和夜里的最像真下雪',
  takes: [1, 1],
  files: ['snow/look.js', 'snow/bed.js', 'snow/fall.js'],
  sounds: [],
  look: '积满',
  proof: ['雪线', '白的是会积雪的地方，带号码的线是会鼓起一条雪的边。不该有雪的（鼻子上、脸上、墙上）把号码或范围写进 bare，漏了的边写进 hold'],
  words: {
    zh: { fall: '下雪', shed: '抖落', hint: '用手指拂掉积雪，按住哪儿，哪儿就抖一抖' },
    en: { fall: 'Let it snow', shed: 'Shake it off', hint: 'Brush the snow off with a finger. Press and hold to shake it loose.' },
  },
  async prepare({ arts, names, die, settle, render, note }) {
    const s = settle({ seconds: 20, amount: 1, wind: 0.25, zoom: 'auto', bare: [], hold: [], auto: 6, once: false, seed: 1, title: undefined });
    const num = (k, lo, hi, say) => (Number.isFinite(s[k]) && s[k] >= lo && s[k] <= hi) || die(`${k} 是${say}，${lo} 到 ${hi}。收到「${s[k]}」`);
    num('seconds', 3, 120, '从开始下到积满用几秒');
    num('amount', 0.3, 2, '积多厚（1 是平常）');
    num('wind', -1, 1, '平常的风，正数往右吹，负数往左吹，0 没有风');
    if (s.zoom !== 'auto') num('zoom', 0.5, 4, '画离得多近：街景 1，半身像 2，大头照 3；不写就自己看');
    const { w, h } = arts[0];
    const long = Math.max(w, h);
    const [aw, ah] = [w / long, h / long];
    /** "x,y,宽,高" 或者一圈点 "x,y x,y x,y"，原图像素；返回圈起来的那些点，长边为 1 */
    const area = (v, k) => {
      const say = () => die(`${k} 里的「${v}」不对：写 "x,y,宽,高"，或者绕一圈的点 "x,y x,y x,y …"，单位是原图像素，不能超出画（${w}×${h}）${k === 'bare' ? '；也可以写检查图「雪线」里的号码' : ''}`);
      const p = String(v).trim().split(/\s+/).map((t) => t.split(',').map(Number)); // prettier-ignore
      const [x, y, W, H] = p[0];
      const ring = p.length > 2 ? p : p.length === 1 && W > 0 && H > 0 ? [[x, y], [x + W, y], [x + W, y + H], [x, y + H]] : say(); // prettier-ignore
      if (ring.some((q) => q.length !== 2 || !(q[0] >= 0 && q[0] <= w && q[1] >= 0 && q[1] <= h))) say();
      return ring.map((q) => q.map((n) => n / long));
    };
    const hold = [].concat(s.hold).map((v) => area(v, 'hold'));
    const bare = [].concat(s.bare).map((v) => (Number.isInteger(v) ? v : area(v, 'bare')));

    const im = await render(0, { scale: Math.min(1, 1440 / long) });
    const M = look(im);
    let rims = ledges(im, M, { hold: (x, y) => hold.some((r) => inside(x, y, r)) });
    let { land, ground, floor, fade, zoom: near } = cover(rims, M, im);
    // 号码按雪的多少排：检查图里最显眼的就是 1 号
    rims.sort((a, b) => b.y.length * b.step * (0.1 + b.near) - a.y.length * a.step * (0.1 + a.near));
    const shown = rims;
    for (const v of bare) if (Number.isInteger(v) && !rims[v - 1]) die(`bare 里写了 ${v} 号雪线，这张画只有 1 到 ${rims.length} 号，见检查图「雪线」`);
    const off = bare.filter(Array.isArray);
    rims = rims.filter((_, i) => !bare.includes(i + 1)).flatMap((r) => without(r, (x, y) => off.some((b) => inside(x, y, b))));
    const spot = (i) => [(((i % M.w) + 0.5) / M.w) * aw, ((Math.floor(i / M.w) + 0.5) / M.h) * ah];
    /** 这一格的地有多近 */
    const level = (i) => spot(i).reduce((n, v, k) => n + v * floor[k], floor[2]);
    for (const ring of off) {
      const on = Uint8Array.from(land, (_, i) => +inside(...spot(i), ring));
      const [all, flat] = [on.reduce((a, b) => a + b, 0), on.reduce((n, v, i) => n + (v & ground[i]), 0)];
      // 圈里大半是地面（湖面、地毯），说的就是这一片，整块不积。不然说的是站在地上的人和东西：地上照样积，它们身上的去掉。圈外一点点慢慢淡出去，不留下一道直边
      if (flat > 0.55 * all) {
        fade = (fade || land.map(() => 1)).map((v, i) => (on[i] ? 0 : v * Math.min(1, apart(...spot(i), ring) / 0.02)));
        for (let i = 0; i < land.length; i++) if (on[i] && !ground[i] && level(i) < 0.15) land[i] = 0; // 快到天边的水面认不准，圈里的都不积。近处水上的船、栈桥照样积
      } else for (let i = 0; i < land.length; i++) if (!ground[i]) land[i] *= on[i] ? 0 : Math.min(1, apart(...spot(i), ring) / 0.03) ** 2; // prettier-ignore
    }
    const shows = land.map((v, i) => (fade && ground[i] ? v * fade[i] : v));
    if (!rims.length && shows.every((v) => v < 0.2)) note('⚠ 没找到能积雪的地方，这张画只会飘雪。纯花纹、平铺的图案不适合落雪；真有朝上的边就用 hold 圈出来');
    const zoom = s.zoom === 'auto' ? near : s.zoom;
    const hung = cling(im, M, zoom, s.seed).filter(([x, y]) => !off.some((b) => inside(x, y, b)));

    const n = rims.reduce((t, r) => t + r.y.length, 0);
    const [y, open, d] = [new Uint16Array(n), new Uint8Array(n), new Uint8Array(n)];
    let at = 0;
    const list = rims.map((r) => {
      r.y.forEach((v, j) => {
        y[at + j] = Math.round(clamp(v, 0, 1) * 65535);
        open[at + j] = Math.round(r.open[j] * 255);
        d[at + j] = Math.round(clamp(r.d[j] / r.near, 0, 2) * 127.5); // 比整条近一点、远一点
      });
      at += r.y.length;
      return [r.x, r.step, r.y.length, r.near, r.sure].map((v) => +v.toFixed(5));
    });
    const px = new Uint8Array(M.w * M.h * 4).fill(255);
    for (let i = 0; i < M.w * M.h; i++) {
      // 地是平的：人脚边、轮廓边上远近糊了的地方，按整片地面的算
      const d = ground[i] ? level(i) : M.near[i];
      px[i * 4] = Math.round(Math.sqrt(clamp(d, 0, 1)) * 255);
      px[i * 4 + 1] = Math.round(clamp(land[i], 0, 1) * 255);
      px[i * 4 + 2] = Math.round(clamp(M.up[i], 0, 1) * 255);
      px[i * 4 + 3] = Math.round(127.5 + 127.5 * M.side[i]);
    }
    return {
      title: names[0],
      spec: { seconds: s.seconds, amount: s.amount, wind: s.wind, zoom, floor, auto: s.auto, once: s.once, seed: s.seed, land: [M.w, M.h], rims: list },
      blobs: { land: px, ...(fade && { fade: Buffer.from(fade.map((v) => Math.round(v * 255))) }), rims: Buffer.concat([y, open, d].map((a) => Buffer.from(a.buffer))), hung: Buffer.from(Uint16Array.from(hung.flat(), (v) => Math.round(v * 65535)).buffer) },
      proof: () => proof(im, M, shows, shown, new Set(rims.map((r) => r.of || r))),
      // 只有雪自己的声音，没有别的底声
      sounds: ({ use }) => ({
        fall: use('snow/fall 0.5', '飘雪', 'bed'),
        brush: use('snow/brush', '拂雪', 'bed'),
        gust: use('snow/gust', '起风', 'bed'),
        slide: use('snow/slide', '滑落'),
        flump: use('snow/flump', '落地'),
      }),
    };
  },
};

/** 点在不在圈里 */
function inside(x, y, ring) {
  let odd = false;
  ring.forEach(([a, b], i) => {
    const [c, d] = ring[(i || ring.length) - 1];
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) odd = !odd;
  });
  return odd;
}

/** 点到圈的边有多远 */
function apart(x, y, ring) {
  return Math.min(
    ...ring.map(([a, b], i) => {
      const [c, d] = ring[(i || ring.length) - 1];
      const t = clamp(((x - a) * (c - a) + (y - b) * (d - b)) / ((c - a) ** 2 + (d - b) ** 2 || 1), 0, 1);
      return Math.hypot(x - a - t * (c - a), y - b - t * (d - b));
    }),
  );
}

/** 把一条雪线落在圈里的几段去掉，剩下的各成一条 */
function without(r, out) {
  const keep = r.y.map((y, j) => !out(r.x + j * r.step, y));
  if (keep.every(Boolean)) return [r];
  const parts = [];
  for (let j = 0; j < keep.length; j++) {
    if (!keep[j]) continue;
    let e = j;
    while (e < keep.length && keep[e]) e++;
    if (e - j >= 4) parts.push({ ...r, of: r, x: r.x + j * r.step, y: r.y.slice(j, e), d: r.d.slice(j, e), open: r.open.slice(j, e) });
    j = e;
  }
  return parts;
}

/** 检查图：画压暗，会积雪的地方发白，雪线描出来、标上号码 */
function proof(im, M, land, rims, used) {
  const { w, h } = im;
  const long = Math.max(w, h);
  const px = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const a = land[Math.floor(((y + 0.5) * M.h) / h) * M.w + Math.floor(((x + 0.5) * M.w) / w)] * 0.62;
      for (let c = 0; c < 3; c++) px[(y * w + x) * 3 + c] = im.rgba[(y * w + x) * 4 + c] * 0.5 * (1 - a) + 255 * a;
    }
  const dot = (x, y, r, c) => {
    for (let Y = Math.max(0, Math.round(y - r)); Y <= Math.min(h - 1, y + r); Y++) for (let X = Math.max(0, Math.round(x - r)); X <= Math.min(w - 1, x + r); X++) px.set(c, (Y * w + X) * 3);
  };
  // 数字 0 到 9，三格宽、五格高
  const DIGITS = '111101101101111 010110010010111 111001111100111 111001111001111 101101111001001 111100111001111 111100111101111 111001010010010 111101111101111 111101111001111'.split(' ');
  const k = Math.max(2, Math.round(long / 520));
  rims.forEach((r, i) => {
    const c = used.has(r) ? [255, 170, 40] : [120, 120, 120];
    r.y.forEach((y, j) => dot((r.x + j * r.step) * long, y * long, long / 900, c));
    if (i >= 60) return;
    const m = r.y.length >> 1;
    const text = String(i + 1);
    const [x0, y0] = [clamp((r.x + m * r.step) * long - text.length * 2 * k, 0, w - text.length * 4 * k), clamp(r.y[m] * long - 8 * k, 0, h - 7 * k)].map(Math.round);
    for (let Y = 0; Y < 7 * k; Y++) for (let X = 0; X < (text.length * 4 + 1) * k; X++) px.set([20, 20, 20], ((y0 + Y) * w + Math.min(w - 1, x0 + X)) * 3); // prettier-ignore
    [...text].forEach((d, q) => {
      for (let b = 0; b < 15; b++) if (DIGITS[d][b] === '1') for (let Y = 0; Y < k; Y++) for (let X = 0; X < k; X++) px.set(c, ((y0 + k + Math.floor(b / 3) * k + Y) * w + Math.min(w - 1, x0 + k + q * 4 * k + (b % 3) * k + X)) * 3); // prettier-ignore
    });
  });
  return { w, h, px };
}
