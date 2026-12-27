// 无头 Chrome 驱动：走 --remote-debugging-pipe，不占端口、不需要任何 npm 包
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decodePNG, encodePNG, upright } from './png.mjs';

export function findChrome() {
  const env = process.env.CHROME_PATH || process.env.PUPPETEER_EXECUTABLE_PATH;
  if (env && fs.existsSync(env)) return env;
  const H = os.homedir(),
    c = [];
  if (process.platform === 'darwin')
    for (const r of ['/Applications', H + '/Applications'])
      c.push(
        ...['Google Chrome', 'Google Chrome Beta', 'Google Chrome Canary', 'Chromium', 'Microsoft Edge', 'Brave Browser', 'Arc'].map(
          (n) => `${r}/${n}.app/Contents/MacOS/${n}`,
        ),
      );
  else if (process.platform === 'win32')
    for (const r of [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean))
      c.push(
        r + '\\Google\\Chrome\\Application\\chrome.exe',
        r + '\\Microsoft\\Edge\\Application\\msedge.exe',
        r + '\\Chromium\\Application\\chrome.exe',
      );
  else {
    c.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium',
      '/usr/bin/microsoft-edge',
      '/opt/google/chrome/chrome',
    );
    for (const d of (process.env.PATH || '').split(':'))
      for (const n of ['google-chrome', 'chromium', 'chromium-browser', 'chrome', 'microsoft-edge']) c.push(d + '/' + n);
  }
  for (const p of c) if (fs.existsSync(p)) return p;
  // Playwright / Puppeteer 自带的浏览器
  for (const base of [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    H + '/Library/Caches/ms-playwright',
    H + '/.cache/ms-playwright',
    H + '/AppData/Local/ms-playwright',
    H + '/.cache/puppeteer/chrome',
  ].filter(Boolean)) {
    let ds = [];
    try {
      ds = fs
        .readdirSync(base)
        .filter((d) => /chrom|mac|linux|win/.test(d))
        .sort()
        .reverse();
    } catch {
      continue;
    }
    for (const d of ds)
      for (const t of [
        'chrome-linux/chrome',
        'chrome-linux64/chrome',
        'chrome-linux/headless_shell',
        'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
        'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
        'chrome-mac/headless_shell',
        'chrome-win/chrome.exe',
        'chrome-headless-shell-mac-arm64/chrome-headless-shell',
        'chrome-headless-shell-linux64/chrome-headless-shell',
      ]) {
        const p = path.join(base, d, t);
        if (fs.existsSync(p)) return p;
      }
  }
  return null;
}

/** 命令跑在沙箱里，浏览器开不起来：直接说该怎么办，免得去查 Chrome */
const boxed = (why) =>
  Object.assign(
    new Error(
      `开不了浏览器：${why}。${
        process.env.CODEX_SANDBOX
          ? '这条命令跑在 Codex 的沙箱里；申请在沙箱外执行（sandbox_permissions 写 require_escalated，理由写「启动本机 Chrome 做渲染和比对」），再原样重跑这条命令'
          : '多半是命令跑在沙箱里，到沙箱外原样重跑这条命令'
      }`,
    ),
    { boxed: true },
  );

export async function launch({ width = 1280, height = 800, dpr = 1, timeout = 180000 } = {}) {
  const bin = findChrome();
  if (!bin) throw new Error('找不到 Chrome / Chromium / Edge。请安装其一，或用环境变量 CHROME_PATH 指定可执行文件路径。');
  let dir;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codimg-'));
  } catch (e) {
    if (e.code === 'EPERM' || e.code === 'EACCES' || e.code === 'EROFS') throw boxed('临时目录不让写');
    throw e;
  }
  const args = [
    '--headless=new',
    '--remote-debugging-pipe',
    '--user-data-dir=' + dir,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-sync',
    '--mute-audio',
    '--hide-scrollbars',
    '--allow-file-access-from-files',
    '--force-color-profile=srgb',
    '--disable-features=Translate,OptimizationHints,MediaRouter',
    `--window-size=${width},${height}`,
    'about:blank',
  ];
  if (process.platform === 'linux') {
    args.unshift('--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage');
    if (process.getuid?.() === 0) args.unshift('--no-sandbox');
  }
  if (/headless[-_]shell/.test(bin)) args.shift();
  const p = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => {
    if (err.length < 4e3) err += d;
  });
  let id = 0,
    up = false, // 开起来过没有
    dead = null;
  const wait = new Map(),
    subs = new Set(),
    parts = [];
  const die = (e) => {
    dead = dead || e;
    for (const w of wait.values()) w.no(dead);
    wait.clear();
  };
  p.on('exit', (c, sig) => {
    // 刚启动就被系统打断、一句话都没留下：沙箱拦的
    const cut = !up && !err.trim() && (sig || c > 128);
    if (!up) fs.rmSync(dir, { recursive: true, force: true });
    die(cut ? boxed('Chrome 一启动就被系统终止了') : new Error('Chrome 已退出（code ' + c + '）\n' + err.slice(-800)));
  });
  p.on('error', die);
  p.stdio[3].on('error', () => {});
  p.stdio[4].on('data', (d) => {
    let i;
    while ((i = d.indexOf(0)) >= 0) {
      parts.push(d.subarray(0, i));
      const m = JSON.parse(Buffer.concat(parts).toString());
      parts.length = 0;
      d = d.subarray(i + 1);
      if (m.id) {
        const w = wait.get(m.id);
        if (w) {
          wait.delete(m.id);
          m.error ? w.no(new Error(w.m + ': ' + m.error.message)) : w.ok(m.result);
        }
      } else for (const f of subs) f(m);
    }
    if (d.length) parts.push(d);
  });
  const send = (method, params = {}, sessionId) =>
    dead
      ? Promise.reject(dead)
      : new Promise((ok, no) => {
          const k = ++id,
            t = setTimeout(() => {
              wait.delete(k);
              no(new Error('超时：' + method));
            }, timeout);
          wait.set(k, {
            m: method,
            ok: (v) => {
              clearTimeout(t);
              ok(v);
            },
            no: (e) => {
              clearTimeout(t);
              no(e);
            },
          });
          p.stdio[3].write(JSON.stringify({ id: k, method, params, sessionId }) + '\0');
        });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' }),
    { sessionId: S } = await send('Target.attachToTarget', { targetId, flatten: true });
  up = true;
  const logs = [],
    S_ = (m, q) => send(m, q, S);
  subs.add((m) => {
    if (m.sessionId !== S) return;
    if (m.method === 'Runtime.exceptionThrown') {
      const e = m.params.exceptionDetails;
      logs.push('[异常] ' + (e.exception?.description || e.text));
    } else if (m.method === 'Runtime.consoleAPICalled')
      logs.push('[' + m.params.type + '] ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    // WebGL 哪一笔不合规矩，浏览器就不画它，只在这里说一句，网页自己不知道
    else if (m.method === 'Log.entryAdded' && /INVALID_|OUT_OF_MEMORY/.test(m.params.entry.text)) logs.push('[显卡] ' + m.params.entry.text.replace(/^\[.*?\] */, ''));
  });
  await S_('Page.enable');
  await S_('Runtime.enable');
  await S_('Log.enable');
  const size = (w, h, d = 1, mobile = false) => S_('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: d, mobile });
  await size(width, height, dpr);
  const page = {
    logs,
    size,
    send: S_,
    async goto(url) {
      const done = new Promise((r) => {
        const f = (m) => {
          if (m.sessionId === S && m.method === 'Page.loadEventFired') {
            subs.delete(f);
            r();
          }
        };
        subs.add(f);
      });
      const r = await S_('Page.navigate', { url });
      if (r.errorText) throw new Error('打不开 ' + url + '：' + r.errorText);
      await done;
    },
    async eval(expression) {
      const run = (more) => S_('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true, ...more });
      let r = await run();
      if (/\bawait\b/.test(expression) && /^SyntaxError/.test(r.exceptionDetails?.exception?.description)) r = await run({ replMode: true }); // 直接写 await 的，写在哪都行
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    /** 截图时底色透明（页面自己没有铺底的地方） */
    clear: () => S_('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } }),
    /** 鼠标移到页面上的某处 */
    mouse: (x, y) => S_('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }),
    async shot(clip) {
      const r = await S_('Page.captureScreenshot', {
        format: 'png',
        optimizeForSpeed: true,
        ...(clip ? { clip: { scale: 1, ...clip }, captureBeyondViewport: clip.height > height || clip.width > width } : {}),
      });
      return Buffer.from(r.data, 'base64');
    },
    async close() {
      const within = (ms, job) => {
        let t;
        return Promise.race([job, new Promise((r) => (t = setTimeout(r, ms)))]).finally(() => clearTimeout(t));
      };
      const gone = new Promise((r) => (p.exitCode !== null || p.signalCode ? r() : p.once('exit', r)));
      // 等它自己收拾完再走。硬杀的话，它会在临时目录里留下东西，子进程也还在往 dir 里写
      send('Browser.close').catch(() => {});
      await within(3000, gone);
      if (p.exitCode === null && p.kill('SIGKILL')) await within(1500, gone);
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
      } catch {}
    },
  };
  return page;
}

const MIME = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};
/** SVG 自身的尺寸：width / height（纯数字或 px）优先，否则用 viewBox */
export function svgSize(text) {
  const tag = (text.match(/<svg\b[^>]*>/i) || [''])[0];
  const get = (k) => (tag.match(new RegExp(`\\s${k}\\s*=\\s*["']([^"']*)`, 'i')) || [])[1];
  const px = (v) => (/^\s*[\d.]+(px)?\s*$/.test(v || '') ? parseFloat(v) : 0);
  const box = (get('viewBox') || '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const [bw, bh] = box.length === 4 && box[2] > 0 && box[3] > 0 ? [box[2], box[3]] : [300, 150];
  const w = px(get('width')) || (px(get('height')) * bw) / bh || bw;
  return { w, h: px(get('height')) || (w * bh) / bw };
}
/** SVG → 像素：矢量直接按目标倍率画，保留透明 */
export async function rasterSVG(file, { scale = 1, width } = {}) {
  if (!fs.existsSync(file)) throw new Error('文件不存在：' + file);
  const text = fs.readFileSync(file, 'utf8');
  const own = svgSize(text);
  const W = Math.max(1, Math.round((width || own.w) * scale));
  const H = Math.max(1, Math.round((W * own.h) / own.w));
  const pg = await launch({ width: W, height: H });
  try {
    await pg.clear();
    await pg.goto('about:blank');
    await pg.eval(
      `(async()=>{document.body.style.margin=0;const i=new Image;i.style.cssText='display:block;width:${W}px;height:${H}px';i.src=${JSON.stringify('data:image/svg+xml;base64,' + Buffer.from(text).toString('base64'))};document.body.append(i);await i.decode()})()`,
    );
    return decodePNG(await pg.shot(), true);
  } finally {
    await pg.close();
  }
}
/** 用系统里现成的工具把图转成 PNG → 文件内容；都不行就是 null */
function convert(file) {
  let dir;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codimg-in-'));
  } catch {
    return null;
  }
  const tmp = path.join(dir, 'in.png');
  try {
    for (const [c, a] of [
      ['sips', ['-s', 'format', 'png', file, '--out', tmp]],
      ['ffmpeg', ['-v', 'error', '-y', '-i', file, '-frames:v', '1', tmp]],
      ['magick', [file, tmp]],
    ])
      try {
        execFileSync(c, a, { stdio: 'ignore' });
        if (fs.existsSync(tmp)) return fs.readFileSync(tmp);
      } catch {}
    return null;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
/** 读任意图片 → {w,h,rgba}。PNG 直接解；其余交给浏览器；HEIC/TIFF 之类、或者开不了浏览器时，用 sips / ffmpeg */
export async function loadImage(file) {
  if (!fs.existsSync(file)) throw new Error('文件不存在：' + file);
  let buf = fs.readFileSync(file),
    ext = path.extname(file).slice(1).toLowerCase();
  const direct = decodePNG(buf);
  if (direct) return upright(direct);
  if (ext === 'svg') return rasterSVG(file);
  if (!MIME[ext]) {
    // 浏览器不认识的格式，先转 PNG
    const d = convert(file);
    if (!d) throw new Error('无法解码 .' + ext + '：先把它转成 PNG 或 JPG');
    const px = decodePNG(d);
    if (px) return upright(px);
    [buf, ext] = [d, 'png'];
  }
  let pg;
  try {
    pg = await launch();
  } catch (e) {
    // 沙箱里开不了浏览器，图还是读得出来的
    const px = e.boxed && decodePNG(convert(file) || Buffer.alloc(0));
    if (px) return upright(px);
    throw e;
  }
  try {
    const b64 = await pg.eval(
      `(async()=>{const b=await (await fetch(${JSON.stringify('data:' + MIME[ext] + ';base64,' + buf.toString('base64'))})).blob();let s;try{s=await createImageBitmap(b,{premultiplyAlpha:'none',colorSpaceConversion:'default'})}catch(e){s=new Image;s.src=URL.createObjectURL(b);await s.decode()}const w=s.width||s.naturalWidth,h=s.height||s.naturalHeight,c=new OffscreenCanvas(w,h),x=c.getContext('2d');x.drawImage(s,0,0);const o=await c.convertToBlob({type:'image/png'});return await new Promise(r=>{const f=new FileReader;f.onload=()=>r(f.result.split(',')[1]);f.readAsDataURL(o)})})()`,
    );
    return decodePNG(Buffer.from(b64, 'base64'), true);
  } finally {
    await pg.close();
  }
}
/** PNG → JPEG：发给别处看的时候小得多 */
export async function toJPEG(png, quality = 0.93) {
  const pg = await launch();
  try {
    const b64 = await pg.eval(
      `(async()=>{const s=await createImageBitmap(await (await fetch('data:image/png;base64,${png.toString('base64')}')).blob());const c=new OffscreenCanvas(s.width,s.height);c.getContext('2d').drawImage(s,0,0);const o=await c.convertToBlob({type:'image/jpeg',quality:${quality}});return await new Promise(r=>{const f=new FileReader;f.onload=()=>r(f.result.split(',')[1]);f.readAsDataURL(o)})})()`,
    );
    return Buffer.from(b64, 'base64');
  } finally {
    await pg.close();
  }
}
export const savePNG = (file, px, w, h, ch) => {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, encodePNG(px, w, h, ch));
};
