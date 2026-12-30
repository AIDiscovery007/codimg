// 毛笔字：把几个字变成一笔笔的轮廓，直接写进网页，看的人机器上有没有这个字体都一样。
// 字形取自两套开源字体：马善政毛笔楷书、佑字 肃，都是 SIL OFL 1.1，能商用、能嵌入，作者和许可全文在 brush-LICENSE
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { grab, sum } from './onnx.mjs';

/** 过年、生日、结婚、毕业这些话里常用的字、数字和字母，存在 brush.json 里，不用联网。要添字见 evals/毛笔字/话.txt */
const KEPT = JSON.parse(fs.readFileSync(new URL('brush.json', import.meta.url), 'utf8'));
/** 整套字库从这儿取，记死版本、核对指纹 */
const REPO = ['https://cdn.jsdelivr.net/gh/google/fonts@', 'https://raw.githubusercontent.com/google/fonts/'].map((from) => `${from}d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/`);
/** 一句话只用一套字写，前一套有缺的就整句换后一套：头一套是简体和字母，第二套是繁体和日文 */
export const FONTS = [
  { name: 'MaShanZheng', sha: '6d2546bb189c732a8ca29af9e22457b152387d158aa459e4ac2ce1e51788b7fb' },
  { name: 'YujiBoku', sha: '94fda16384f3bdac24376a000c57e99abfa314961bd89ef27badfb7410322003' },
];

/** 从 TrueType 字体里取出这些字：{ 字: { a 走多宽, box [左, 下, 右, 上], path } }。一个字的边长是 1000，path 的 y 朝下，基线在 0 */
export function outlines(font, text) {
  const u16 = (o) => font.readUInt16BE(o);
  const i16 = (o) => font.readInt16BE(o);
  const u32 = (o) => font.readUInt32BE(o);
  const at = {};
  for (let i = 0; i < u16(4); i++) at[font.toString('latin1', 12 + i * 16, 16 + i * 16)] = u32(20 + i * 16);
  const k = 1000 / u16(at.head + 18);
  const maps = {};
  for (let i = 0; i < u16(at.cmap + 2); i++) {
    const o = at.cmap + u32(at.cmap + 8 + i * 8);
    if (u16(at.cmap + 4 + i * 8) !== 1) maps[u16(o)] = o;
  }
  const find = (c) => {
    if (maps[12]) {
      for (let n = 0, o = maps[12] + 16; n < u32(maps[12] + 12); n++, o += 12) if (c >= u32(o) && c <= u32(o + 4)) return u32(o + 8) + c - u32(o);
      return 0;
    }
    const n = u16(maps[4] + 6);
    for (let i = 0, o = maps[4] + 14; i < n; i += 2) {
      if (c > u16(o + i)) continue;
      const [from, add, r] = [u16(o + i + n + 2), u16(o + i + n * 2 + 2), o + i + n * 3 + 2];
      if (c < from) return 0;
      const g = u16(r) ? u16(r + u16(r) + (c - from) * 2) : c;
      return g && (g + add) & 65535;
    }
    return 0;
  };
  const loca = (g) => at.glyf + (u16(at.head + 50) ? u32(at.loca + g * 4) : u16(at.loca + g * 2) * 2);
  /** 一个字形的轮廓：一圈圈的点 [x, y, 在不在线上] */
  const rings = (g) => {
    let o = loca(g);
    if (o === loca(g + 1)) return [];
    const n = i16(o);
    o += 10;
    if (n < 0) {
      // 拿别的字形拼的：只会平移和缩放
      const out = [];
      for (let f = 32; f & 32; ) {
        f = u16(o);
        const part = u16(o + 2);
        o += 4;
        const [x, y] = f & 1 ? [i16(o), i16(o + 2)] : [font.readInt8(o), font.readInt8(o + 1)];
        o += f & 1 ? 4 : 2;
        let m = [1, 0, 0, 1];
        const t = () => i16((o += 2) - 2) / 16384;
        if (f & 8) m = [t(), 0, 0, 0], (m[3] = m[0]);
        else if (f & 64) m = [t(), 0, 0, t()];
        else if (f & 128) m = [t(), t(), t(), t()];
        for (const r of rings(part)) out.push(r.map(([a, b, on]) => [a * m[0] + b * m[2] + x, a * m[1] + b * m[3] + y, on]));
      }
      return out;
    }
    const ends = Array.from({ length: n }, (_, i) => u16(o + i * 2));
    const many = ends[n - 1] + 1;
    o += n * 2;
    o += 2 + u16(o);
    const flags = [];
    while (flags.length < many) {
      const f = font[o++];
      flags.push(f);
      if (f & 8) for (let r = font[o++]; r > 0; r--) flags.push(f);
    }
    const axis = (short, same) => {
      let v = 0;
      return flags.map((f) => {
        if (f & short) v += (f & same ? 1 : -1) * font[o++];
        else if (!(f & same)) (v += i16(o)), (o += 2);
        return v;
      });
    };
    const [xs, ys] = [axis(2, 16), axis(4, 32)];
    let from = 0;
    return ends.map((end) => {
      const r = [];
      for (let i = from; i <= end; i++) r.push([xs[i], ys[i], flags[i] & 1]);
      from = end + 1;
      return r;
    });
  };
  const wide = u16(at.hhea + 34);
  const out = {};
  for (const ch of new Set(text)) {
    const g = find(ch.codePointAt(0));
    if (!g) continue;
    const box = [1e9, 1e9, -1e9, -1e9];
    let [path, cx, cy] = ['', 0, 0];
    const num = (v, first) => (v < 0 || first ? '' + v : ' ' + v);
    const put = (cmd, pts) => {
      let s = cmd;
      let last = [cx, cy];
      for (const p of pts) {
        s += num(p[0] - cx, s === cmd) + num(p[1] - cy);
        last = p;
      }
      [cx, cy] = last;
      path += s;
    };
    for (const ring of rings(g)) {
      const r = ring.map(([x, y, on]) => [Math.round(x * k), Math.round(-y * k), on]);
      if (r.length < 2) continue;
      for (const [x, y] of r) [box[0], box[1], box[2], box[3]] = [Math.min(box[0], x), Math.min(box[1], -y), Math.max(box[2], x), Math.max(box[3], -y)];
      const mid = (a, b) => [Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2), 1];
      const s = r.findIndex((p) => p[2]);
      const pts = s < 0 ? [mid(r[r.length - 1], r[0]), ...r] : [...r.slice(s), ...r.slice(0, s)];
      put('m', [pts[0]]);
      const start = pts[0];
      for (let i = 1; i <= pts.length; i++) {
        const p = pts[i] || start;
        if (i === pts.length) break;
        if (p[2]) put('l', [p]);
        else {
          const q = pts[i + 1] || start;
          if (q[2]) put('q', [p, q]), i++;
          else put('q', [p, mid(p, q)]);
        }
      }
      path += 'z';
      [cx, cy] = start;
    }
    out[ch] = { a: Math.round(u16(at.hmtx + Math.min(g, wide - 1) * 4) * k), ...(path && { box, path }) };
  }
  return out;
}

/** 整套字库，几 MB：下过一次就从本地拿。取的是整套，不把要写的字报给别人；取不到就没有 */
export async function whole({ name, sha }) {
  const file = path.join(os.tmpdir(), 'codimg-play', `${name}.ttf`);
  if (fs.existsSync(file)) return fs.readFileSync(file);
  const part = `${file}.${process.pid}`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const from of REPO)
    try {
      await grab(`${from}${name.toLowerCase()}/${name}-Regular.ttf`, part);
      if (sum(part) !== sha) throw new Error('下来的文件不对');
      fs.renameSync(part, file);
      return fs.readFileSync(file);
    } catch {
      fs.rmSync(part, { force: true });
    }
}

/** text 里每个字的轮廓：{ 字: { a, box, path } }，同出一套字。没存着的头一次要联网取字库；凑不齐就是 null，用的地方整句换系统的字体，免得粗细混着 */
export async function brush(text, { note } = {}) {
  const chars = [...new Set(text)].filter((c) => c.trim());
  const pick = (from) => Object.fromEntries(chars.filter((c) => from[c]?.path).map((c) => [c, from[c]]));
  const lack = (have) => chars.filter((c) => !have[c]);
  for (const { name } of FONTS) if (!lack(pick(KEPT[name])).length) return pick(KEPT[name]);
  let [none, lost] = [chars, false];
  for (const f of FONTS) {
    const font = await whole(f);
    if (!font) lost = true;
    else {
      const have = pick(outlines(font, chars.join('')));
      const still = lack(have);
      if (!still.length) return have;
      none = none.filter((c) => still.includes(c));
    }
  }
  note?.(lost ? `毛笔字「${text}」没取到，头一次用要联网取字库：先用看的人机器上自带的粗体，联网后原样再跑一次就好` : `「${text}」里有字不在毛笔字库里${none.length ? `（${none.join('')}）` : ''}：整句改用看的人机器上自带的粗体，照样认得出`);
  return null;
}
