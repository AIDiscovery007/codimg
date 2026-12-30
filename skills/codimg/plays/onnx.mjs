// 跑现成的小模型（ONNX）。模型不随 skill 带：头一次用到时下到用户的缓存目录，记死版本、核对指纹，以后不再联网。
// 跑它的是 onnxruntime 的 wasm 版（微软，MIT），也是这样取来的，不用装任何东西。
// 环境变量：CODIMG_MODELS 换个目录放；CODIMG_HF、CODIMG_NPM 换镜像（例如 https://hf-mirror.com）
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const HOME = process.env.CODIMG_MODELS || path.join(process.env.LOCALAPPDATA || process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'codimg');
const HF = (process.env.CODIMG_HF || 'https://huggingface.co').replace(/\/+$/, '');
const NPM = (process.env.CODIMG_NPM || 'https://cdn.jsdelivr.net/npm').replace(/\/+$/, '');
const ORT = `${NPM}/onnxruntime-web@1.31.1/dist/`;
/** 名字 → [地址, 多大, sha256, 是什么] */
const FILES = {
  'ort.wasm.min.mjs': [`${ORT}ort.wasm.min.mjs`, 53725, 'c21d9c326d453a4a61398270c804d5979e118540597cb0c07f7b3d64e6098234'],
  'ort-wasm-simd-threaded.mjs': [`${ORT}ort-wasm-simd-threaded.mjs`, 24738, '30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3'],
  'ort-wasm-simd-threaded.wasm': [`${ORT}ort-wasm-simd-threaded.wasm`, 14848852, '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d'],
  // 认东西：SAM 2.1 small（Meta，Apache-2.0），取整压小的
  'sam-see.onnx': [`${HF}/aletrn/sam2-onnx-weights/resolve/de068d928a4ea2c7ade8cb4e4f19ee2aae1b50c0/sam2.1_hiera_small/encoder_uint8.onnx`, 35504247, '9e6695fdf00dd8ec1697f17685bc76f2df772fbec41ee571fc609126c5e4cc0f'],
  'sam-pick.onnx': [`${HF}/aletrn/sam2-onnx-weights/resolve/de068d928a4ea2c7ade8cb4e4f19ee2aae1b50c0/sam2.1_hiera_small/decoder_uint8.onnx`, 4814784, '63742cc3d92c76a9a65583c4c3228f0e26cb021ac4e9a78653544da9d293e862'],
  // 哪里抢眼：U²-Net-p（阿尔伯塔大学，Apache-2.0）
  'seek.onnx': [`${HF}/BritishWerewolf/U-2-Netp/resolve/7112208dbac3a3642496c8d54e2f0f9bb3dc1dc8/onnx/model.onnx`, 4574861, '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8'],
  // 补背景：LaMa（三星，Apache-2.0），OpenCV 整理的
  'lama.onnx': [`${HF}/opencv/inpainting_lama/resolve/aee6d22f0a13e5e35af1c9a1c3afd62841fc6f3f/inpainting_lama_2025jan.onnx`, 92591623, '7df918ac3921d3daf0aae1d219776cf0dc4e4935f035af81841b40adcf74fdf2'],
};
const RUNTIME = ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'];
const at = (name) => path.join(HOME, name);
/** 一个文件的 sha256 */
export const sum = (file) => {
  const h = createHash('sha256');
  const [fd, buf] = [fs.openSync(file, 'r'), Buffer.alloc(1 << 22)];
  for (let n; (n = fs.readSync(fd, buf)); ) h.update(buf.subarray(0, n));
  fs.closeSync(fd);
  return h.digest('hex');
};
const there = (name) => fs.existsSync(at(name)) && fs.statSync(at(name)).size === FILES[name][1];

/** 先用 curl：它认系统的代理，断了能接着下。没有 curl 再用自带的 fetch */
export async function grab(url, to) {
  try {
    execFileSync('curl', ['-fsSL', '--retry', '3', '--connect-timeout', '20', '-C', '-', '-o', to, url], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(String(e.stderr || e.message).trim().split('\n').pop()); // prettier-ignore
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    fs.writeFileSync(to, Buffer.from(await r.arrayBuffer()));
  }
}

/** 没下完的那份各写各的，名字带进程号，几个进程同时下才不会写花。以前断在半路的，那个进程已经不在了，就拿过来接着下 */
function claim(n) {
  const mine = `${at(n)}.part-${process.pid}`;
  const gone = (pid) => {
    try {
      return process.kill(pid, 0), false;
    } catch (e) {
      return e.code === 'ESRCH';
    }
  };
  for (const f of fs.readdirSync(HOME)) {
    if (!f.startsWith(`${n}.part-`) || !gone(+f.slice(n.length + 6))) continue;
    try {
      return fs.renameSync(path.join(HOME, f), mine), mine;
    } catch {} // 别的进程先拿走了
  }
  return mine;
}

/** 这几个模型要用：没下过就先下。下不了就抛错，错误里写清楚怎么办 */
export async function need(names, note = () => {}) {
  const miss = [...RUNTIME, ...names].filter((n) => !there(n));
  if (!miss.length) return;
  fs.mkdirSync(HOME, { recursive: true });
  const mb = Math.ceil(miss.reduce((s, n) => s + FILES[n][1], 0) / 1e6);
  note(`头一次用，下载抠图要的模型，共 ${mb} MB，放在 ${HOME}，以后不用再下`);
  for (const n of miss) {
    if (there(n)) continue; // 下前一个的工夫，别的进程已经下好了
    const [url, , sha] = FILES[n];
    const part = claim(n);
    try {
      if (!fs.existsSync(part) || fs.statSync(part).size !== FILES[n][1]) await grab(url, part);
      if (sum(part) !== sha) {
        fs.rmSync(part, { force: true });
        throw new Error('下来的文件不对');
      }
      try {
        fs.renameSync(part, at(n));
      } catch (e) {
        if (!there(n)) throw e; // Windows 上别的进程正开着它，就用现成的
        fs.rmSync(part, { force: true });
      }
    } catch (e) {
      throw new Error(`抠图的模型下不来（${n}：${e.message}）。能联网了再跑一次，会接着下；连不上 huggingface.co 就换镜像：CODIMG_HF=https://hf-mirror.com`);
    }
  }
}

let ort;
async function runtime() {
  if (ort) return ort;
  // 要当代码跑的这几个，每次跑之前都再核一遍：下来以后被换掉了就不跑
  for (const n of RUNTIME)
    if (sum(at(n)) !== FILES[n][2]) {
      fs.rmSync(at(n), { force: true });
      throw new Error(`${n} 和发布时的不一样，已经删掉。再跑一次会重新下载`);
    }
  const file = (n) => pathToFileURL(at(n)).href;
  ort = await import(file(RUNTIME[0]));
  const wasm = fs.readFileSync(at(RUNTIME[2]));
  Object.assign(ort.env.wasm, { numThreads: Math.max(1, Math.min(8, os.availableParallelism?.() ?? os.cpus().length)), wasmPaths: { mjs: file(RUNTIME[1]) }, wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.length) });
  ort.env.logLevel = 'error';
  return ort;
}

const open = new Map();
/** 打开一个模型。返回 run({ 名: [形状, 数据] }) → { 名: { dims, data } } */
export async function model(name, options = {}) {
  if (open.has(name)) return open.get(name);
  await need([name]);
  const { InferenceSession, Tensor } = await runtime();
  // 它是照浏览器写的，会用 fetch 去取本机的文件，Node 不让：只在打开这一会儿替它把地址原样递过去
  const [was, url] = [globalThis.fetch, URL.createObjectURL];
  globalThis.fetch = async (u, o) => (String(u).startsWith('file:') ? { blob: async () => u } : was(u, o));
  URL.createObjectURL = (b) => (typeof b === 'string' ? b : url(b));
  try {
    const s = await InferenceSession.create(new Uint8Array(fs.readFileSync(at(name))), { executionProviders: ['wasm'], logSeverityLevel: 3, ...options });
    const run = async (feeds) => {
      const got = await s.run(Object.fromEntries(Object.entries(feeds).map(([k, [dims, data]]) => [k, new Tensor(data instanceof BigInt64Array ? 'int64' : 'float32', data, dims)])));
      return got;
    };
    run.close = async () => (open.delete(name), s.release());
    open.set(name, run);
    return run;
  } finally {
    [globalThis.fetch, URL.createObjectURL] = [was, url];
  }
}
