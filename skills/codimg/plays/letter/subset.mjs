// 从 TrueType 字体里只留用到的字，装成 woff。整套中文字体有十几兆，嵌进网页的只要几百个字
import { deflateSync } from 'node:zlib';

const pad = (n) => (n + 3) & ~3;

/** font：.ttf 的字节，text：要哪些字。返回 .woff 的字节；字体里没有的字跳过，网页会用别的字体补 */
export function subset(font, text) {
  const u16 = (o) => font.readUInt16BE(o);
  const u32 = (o) => font.readUInt32BE(o);
  const at = {};
  for (let i = 0; i < u16(4); i++) at[font.toString('latin1', 12 + i * 16, 16 + i * 16)] = [u32(20 + i * 16), u32(24 + i * 16)];
  const table = (tag) => Buffer.from(font.subarray(at[tag][0], at[tag][0] + at[tag][1]));
  // 哪个字是第几个字形：只认 Unicode 的两种表，12 号全、4 号只到 FFFF
  const maps = {};
  for (let i = 0, c = at.cmap[0]; i < u16(c + 2); i++) {
    const o = c + u32(c + 8 + i * 8);
    if (u16(c + 4 + i * 8) !== 1) maps[u16(o)] = o;
  }
  const find = (c) => {
    if (maps[12]) {
      for (let k = 0, o = maps[12] + 16; k < u32(maps[12] + 12); k++, o += 12) if (c >= u32(o) && c <= u32(o + 4)) return u32(o + 8) + c - u32(o);
      return 0;
    }
    const n = u16(maps[4] + 6);
    for (let k = 0, o = maps[4] + 14; k < n; k += 2) {
      if (c > u16(o + k)) continue;
      const [from, add, r] = [u16(o + k + n + 2), u16(o + k + n * 2 + 2), o + k + n * 3 + 2];
      if (c < from) return 0;
      const g = u16(r) ? u16(r + u16(r) + (c - from) * 2) : c;
      return g && (g + add) & 65535;
    }
    return 0;
  };
  const chars = [...new Set([' ', ...text])].map((c) => c.codePointAt(0)).sort((a, b) => a - b).map((c) => [c, find(c)]).filter(([, g]) => g);
  // 有的字形是拿别的字形拼的，零件也要带上
  const loca = (g) => at.glyf[0] + (u16(at.head[0] + 50) ? u32(at.loca[0] + g * 4) : u16(at.loca[0] + g * 2) * 2);
  const parts = (g, d) => {
    const out = [];
    if (d.length && d.readInt16BE(0) < 0)
      for (let o = 10, f = 32; f & 32; ) {
        f = d.readUInt16BE(o);
        out.push(o + 2);
        o += 4 + (f & 1 ? 4 : 2) + (f & 8 ? 2 : f & 64 ? 4 : f & 128 ? 8 : 0);
      }
    return out;
  };
  const order = [0];
  const now = new Map([[0, 0]]);
  const add = (g) => now.has(g) || (now.set(g, order.length), order.push(g));
  for (const [, g] of chars) add(g);
  const shapes = [];
  for (let i = 0; i < order.length; i++) {
    const d = Buffer.from(font.subarray(loca(order[i]), loca(order[i] + 1)));
    for (const o of parts(order[i], d)) {
      add(d.readUInt16BE(o));
      d.writeUInt16BE(now.get(d.readUInt16BE(o)), o);
    }
    shapes.push(Buffer.concat([d, Buffer.alloc(pad(d.length) - d.length)]));
  }
  const n = order.length;
  const offs = Buffer.alloc((n + 1) * 4);
  shapes.reduce((o, d, i) => (offs.writeUInt32BE(o + d.length, i * 4 + 4), o + d.length), 0);
  const wide = u16(at.hhea[0] + 34); // 后面的字形一样宽，表里就省了
  const hmtx = Buffer.alloc(n * 4);
  order.forEach((g, i) => {
    hmtx.writeUInt16BE(u16(at.hmtx[0] + Math.min(g, wide - 1) * 4), i * 4);
    hmtx.writeUInt16BE(u16(at.hmtx[0] + (g < wide ? g * 4 + 2 : wide * 4 + (g - wide) * 2)), i * 4 + 2);
  });
  const [head, hhea, maxp] = ['head', 'hhea', 'maxp'].map(table);
  head.writeUInt32BE(0, 8);
  head.writeUInt16BE(1, 50);
  hhea.writeUInt16BE(n, 34);
  maxp.writeUInt16BE(n, 4);
  const post = Buffer.alloc(32);
  post.writeUInt32BE(0x30000);
  font.copy(post, 4, at.post[0] + 4, at.post[0] + 16);
  const tables = { 'OS/2': table('OS/2'), cmap: cmap(chars.map(([c, g]) => [c, now.get(g)])), glyf: Buffer.concat(shapes), head, hhea, hmtx, loca: offs, maxp, name: table('name'), post };
  return woff(tables);
}

function cmap(chars) {
  const runs = [];
  for (const [c, g] of chars) {
    const r = runs.at(-1);
    if (r && c === r[1] + 1 && g === r[2] + c - r[0]) r[1] = c;
    else runs.push([c, c, g]);
  }
  const low = runs.filter((r) => r[1] < 65535).concat([[65535, 65535, 0]]);
  const s = low.length;
  const four = Buffer.alloc(16 + s * 8);
  const top = 2 ** Math.floor(Math.log2(s));
  [4, four.length, 0, s * 2, top * 2, Math.log2(top), (s - top) * 2].forEach((v, i) => four.writeUInt16BE(v, i * 2));
  low.forEach(([a, b, g], i) => {
    four.writeUInt16BE(b, 14 + i * 2);
    four.writeUInt16BE(a, 16 + s * 2 + i * 2);
    four.writeUInt16BE((g - a) & 65535, 16 + s * 4 + i * 2);
  });
  const twelve = Buffer.alloc(16 + runs.length * 12);
  twelve.writeUInt16BE(12);
  [twelve.length, 0, runs.length, ...runs.flatMap(([a, b, g]) => [a, b, g])].forEach((v, i) => twelve.writeUInt32BE(v, 4 + i * 4));
  const dir = Buffer.alloc(20);
  [0, 2, 3, 1, 0, 20, 3, 10, 0, 20 + four.length].forEach((v, i) => dir.writeUInt16BE(v, i * 2));
  return Buffer.concat([dir, four, twelve]);
}

function woff(tables) {
  const list = Object.entries(tables);
  const top = Buffer.alloc(44 + list.length * 20);
  const out = [top];
  let [o, whole] = [top.length, 12 + list.length * 16];
  list.forEach(([tag, d], i) => {
    const full = Buffer.concat([d, Buffer.alloc(pad(d.length) - d.length)]);
    let sum = 0;
    for (let k = 0; k < full.length; k += 4) sum = (sum + full.readUInt32BE(k)) >>> 0;
    const z = deflateSync(d, { level: 9 });
    const body = z.length < d.length ? z : d;
    top.write(tag, 44 + i * 20, 'latin1');
    [o, body.length, d.length, sum].forEach((v, k) => top.writeUInt32BE(v, 48 + i * 20 + k * 4));
    out.push(body, Buffer.alloc(pad(body.length) - body.length));
    o += pad(body.length);
    whole += full.length;
  });
  top.write('wOFF', 0, 'latin1');
  [0x10000, o].forEach((v, k) => top.writeUInt32BE(v, 4 + k * 4));
  top.writeUInt16BE(list.length, 12);
  top.writeUInt32BE(whole, 16);
  top.writeUInt16BE(1, 20);
  return Buffer.concat(out);
}
