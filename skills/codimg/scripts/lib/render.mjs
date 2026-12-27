// 在 Node 里直接用播放器的光栅器出图（不需要浏览器），大图按条带分给多个线程
import fs from 'node:fs';
import os from 'node:os';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
const src = fs.readFileSync(new URL('../../assets/player.js', import.meta.url), 'utf8');
export const player = new Function(src + ';return{codimgParse,codimgRaster,codimgPath,codimgLayer,codimgGrain,codimgTone,codimgLift,codimgFilm}')();
export const unpack = (b64) => player.codimgParse(new Uint8Array(zlib.inflateRawSync(Buffer.from(b64, 'base64'))));
const bare = (art, grain) => (grain ? art : { ...art, grain: null }); // 不带颗粒的画面，给自检用
if (!isMainThread && workerData?.codimgRender) {
  const { b64, k, ox, oy, W, H, y0, y1, grain } = workerData;
  const o = player.codimgRaster(bare(unpack(b64), grain), k, ox, oy, W, H, y0, y1);
  parentPort.postMessage(o, [o.buffer]);
}
/** 返回 {w,h,rgba}。grain: false = 不画颗粒 */
export async function render(b64, { scale = 1, x = 0, y = 0, w, h, threads, grain = true } = {}) {
  const art = bare(unpack(b64), grain),
    W = Math.round((w ?? art.w) * scale),
    H = Math.round((h ?? art.h) * scale),
    n = threads ?? Math.min(8, Math.max(1, os.cpus().length - 1), Math.ceil((W * H) / 8e5), Math.ceil(24e6 / b64.length)); // 每个线程各解一份数据，数据大就少开几个，省内存
  if (n <= 1) return { w: W, h: H, rgba: player.codimgRaster(art, scale, -x * scale, -y * scale, W, H) };
  const out = new Uint8ClampedArray(W * H * 4),
    cut = (i) => Math.round((H * i) / n / 64) * 64;
  await Promise.all(
    Array.from(
      { length: n },
      (_, i) =>
        new Promise((ok, no) => {
          const y0 = Math.min(H, cut(i)),
            y1 = i === n - 1 ? H : Math.min(H, cut(i + 1));
          if (y1 <= y0) return ok();
          const t = new Worker(fileURLToPath(import.meta.url), {
            workerData: { codimgRender: 1, b64, k: scale, ox: -x * scale, oy: -y * scale, W, H, y0, y1, grain },
          });
          t.on('message', (o) => {
            out.set(o, y0 * W * 4);
            ok();
          });
          t.on('error', no);
        }),
    ),
  );
  return { w: W, h: H, rgba: out };
}
