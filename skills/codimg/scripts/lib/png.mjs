// 零依赖 PNG 读写（8 位、非隔行）。读：灰度 / RGB / 调色板 / 带 alpha；写：RGB 或 RGBA
import zlib from 'node:zlib';
const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC = new Int32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
const crc = (b) => {
  let c = -1;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
export function encodePNG(px, w, h, ch = px.length / (w * h)) {
  const raw = Buffer.alloc((w * ch + 1) * h),
    row = w * ch;
  for (let y = 0; y < h; y++) {
    // 每行用 Up 滤波，平涂图能小很多
    const o = y * (row + 1);
    raw[o] = y ? 2 : 0;
    for (let i = 0; i < row; i++) raw[o + 1 + i] = y ? px[y * row + i] - px[(y - 1) * row + i] : px[i];
  }
  const chunk = (t, d) => {
    const b = Buffer.alloc(12 + d.length);
    b.writeUInt32BE(d.length, 0);
    b.write(t, 4, 'latin1');
    d.copy(b, 8);
    b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length);
    return b;
  };
  const hd = Buffer.alloc(13);
  hd.writeUInt32BE(w, 0);
  hd.writeUInt32BE(h, 4);
  hd[8] = 8;
  hd[9] = ch === 4 ? 6 : ch === 3 ? 2 : 0;
  return Buffer.concat([SIG, chunk('IHDR', hd), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}
/** 内嵌的色彩配置是不是普通 sRGB。截图常带显示器的广色域配置，直接拿数值会偏色 */
function plainICC(d) {
  try {
    const icc = zlib.inflateSync(d.subarray(d.indexOf(0) + 2));
    for (let i = 0, n = icc.readUInt32BE(128); i < n; i++) {
      const o = 132 + i * 12;
      if (icc.toString('latin1', o, o + 4) !== 'desc') continue;
      const at = icc.readUInt32BE(o + 4);
      return /srgb/i.test(icc.toString('latin1', at, at + icc.readUInt32BE(o + 8)).replace(/\0/g, ''));
    }
  } catch {}
  return false;
}
/** 手机照片常常横着存、靠一个方向标记转正：按标记把像素转过来 */
export function upright(im) {
  const o = im?.turn;
  if (!(o > 1 && o < 9)) return im;
  const { w, h } = im;
  const [W, H] = o > 4 ? [h, w] : [w, h];
  const from = { 2: (x, y) => [w - 1 - x, y], 3: (x, y) => [w - 1 - x, h - 1 - y], 4: (x, y) => [x, h - 1 - y], 5: (x, y) => [y, x], 6: (x, y) => [y, h - 1 - x], 7: (x, y) => [w - 1 - y, h - 1 - x], 8: (x, y) => [w - 1 - y, x] }[o]; // prettier-ignore
  const a = new Uint32Array(im.rgba.buffer, im.rgba.byteOffset, w * h);
  const b = new Uint32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const [i, j] = from(x, y);
      b[y * W + x] = a[j * w + i];
    }
  return { w: W, h: H, rgba: new Uint8Array(b.buffer) };
}
/** eXIf 里的方向标记，1–8 */
function orientation(d) {
  const le = d.toString('latin1', 0, 2) === 'II';
  const u16 = (o) => (le ? d.readUInt16LE(o) : d.readUInt16BE(o));
  const u32 = (o) => (le ? d.readUInt32LE(o) : d.readUInt32BE(o));
  try {
    const at = u32(4);
    for (let i = 0; i < u16(at); i++) if (u16(at + 2 + i * 12) === 0x112) return u16(at + 10 + i * 12);
  } catch {}
  return 1;
}
/** 返回 {w,h,rgba,turn}；不认识的变体（隔行、16 位、非 sRGB 色域）返回 null，交给浏览器解码。raw = 不管色域，直接给数值 */
export function decodePNG(buf, raw = false) {
  if (!buf.subarray(0, 8).equals(SIG)) return null;
  let o = 8,
    w,
    h,
    bd,
    ct,
    il,
    pal,
    trns,
    turn = 1,
    plain = 0, // 1 = 标明了 sRGB，-1 = 标明了别的色域
    gamma = 0;
  const idat = [];
  while (o < buf.length) {
    const n = buf.readUInt32BE(o),
      t = buf.toString('latin1', o + 4, o + 8),
      d = buf.subarray(o + 8, o + 8 + n);
    o += 12 + n;
    if (t === 'IHDR') {
      w = d.readUInt32BE(0);
      h = d.readUInt32BE(4);
      bd = d[8];
      ct = d[9];
      il = d[12];
      if (bd !== 8 || il) return null;
    } else if (t === 'PLTE') pal = d;
    else if (t === 'tRNS') trns = d;
    else if (t === 'IDAT') idat.push(d);
    else if (t === 'IEND') break;
    else if (t === 'sRGB') plain ||= 1;
    else if (t === 'gAMA') gamma = d.readUInt32BE(0);
    else if (t === 'iCCP') plain = plainICC(d) ? 1 : -1;
    else if (t === 'eXIf') turn = orientation(d);
    else if (t === 'cICP') plain = d[0] === 1 && d[1] === 13 ? 1 : -1;
  }
  if (!raw && (plain < 0 || (!plain && gamma && Math.abs(gamma - 45455) > 1500))) return null;
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct];
  if (!ch) return null;
  const data = zlib.inflateSync(Buffer.concat(idat)),
    row = w * ch,
    px = new Uint8Array(row * h);
  for (let y = 0; y < h; y++) {
    const f = data[y * (row + 1)],
      s = y * (row + 1) + 1,
      q = y * row;
    for (let i = 0; i < row; i++) {
      const a = i >= ch ? px[q + i - ch] : 0,
        b = y ? px[q + i - row] : 0,
        c = y && i >= ch ? px[q + i - row - ch] : 0;
      let p = 0;
      if (f === 1) p = a;
      else if (f === 2) p = b;
      else if (f === 3) p = (a + b) >> 1;
      else if (f === 4) {
        const e = a + b - c,
          pa = Math.abs(e - a),
          pb = Math.abs(e - b),
          pc = Math.abs(e - c);
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[q + i] = data[s + i] + p;
    }
  }
  const N = w * h,
    out = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    let r,
      g,
      b,
      a = 255;
    if (ct === 2) {
      r = px[i * 3];
      g = px[i * 3 + 1];
      b = px[i * 3 + 2];
      if (trns && trns.length >= 6 && r === trns[1] && g === trns[3] && b === trns[5]) a = 0;
    } else if (ct === 6) {
      r = px[i * 4];
      g = px[i * 4 + 1];
      b = px[i * 4 + 2];
      a = px[i * 4 + 3];
    } else if (ct === 0) {
      r = g = b = px[i];
      if (trns && trns.length >= 2 && r === trns[1]) a = 0;
    } else if (ct === 4) {
      r = g = b = px[i * 2];
      a = px[i * 2 + 1];
    } else {
      const k = px[i];
      r = pal[k * 3];
      g = pal[k * 3 + 1];
      b = pal[k * 3 + 2];
      a = trns && k < trns.length ? trns[k] : 255;
    }
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = a;
  }
  return { w, h, rgba: out, turn };
}
