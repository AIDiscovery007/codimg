// 声音库和声音表：照着画的内容挑声音，只把用到的几段嵌进网页。库在 sounds/，里面有什么写在 sounds/目录.txt
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loudness } from './loud.mjs';

const DIR = fileURLToPath(new URL('../../sounds/', import.meta.url));
const die = (m) => {
  throw new Error(m);
};
let lib;
const all = () => (lib ||= JSON.parse(fs.readFileSync(path.join(DIR, 'index.json'), 'utf8')));

/** codimg sounds [词…]：目录。带词只列名字或说明里有这个词的 */
export function catalogue(words = []) {
  const hit = all().filter((x) => !words.length || words.some((w) => x.zh.includes(w) || x.id.includes(w.toLowerCase()) || x.group.includes(w)));
  if (!hit.length) return `声音库里没有「${words.join('、')}」。不带词跑一遍 codimg sounds 看全部；真没有就别出这一声，或者写自己的声音文件`;
  const groups = new Map();
  for (const x of hit) groups.set(x.group, [...(groups.get(x.group) || []), `${x.id} ${x.zh}${x.faint ? '（低沉，手机上会轻很多）' : ''}`]);
  return [...groups].map(([g, l]) => `${g}${{ 环境: '（bed）', 脚步: '（step）' }[g] || ''}\n  ${l.join(' · ')}`).join('\n');
}

const near = (id) => {
  const bits = id.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2);
  return all().filter((x) => bits.some((b) => x.id.includes(b))).slice(0, 6); // prettier-ignore
};
const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a], { stdio: ['ignore', 'pipe', 'pipe'] });
/** 最响的那 0.4 秒有多响；库里的数也是这么量的 */
const peakOf = (wav) => {
  const [step, size] = [4410 * 4, 17640 * 4];
  const b = Buffer.concat([wav, Buffer.alloc(size)]);
  let top = -70;
  for (let i = 44; i + size <= b.length; i += step) top = Math.max(top, loudness(Buffer.concat([wav.subarray(0, 44), b.subarray(i, i + size)])).lufs);
  return top;
};

/** 别处来的一段声音：转成一样的格式，量好响度 */
function own(file, kind) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codimg-s-'));
  try {
    const [wav, mp3] = [path.join(tmp, 'a.wav'), path.join(tmp, 'a.mp3')];
    try {
      const [most, fade] = kind === 'bed' ? [20, 0.02] : [6, 0.25];
      ff('-i', file, '-t', String(most), '-af', `areverse,afade=d=${fade},areverse`, '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', '-bitexact', wav);
      ff('-i', wav, '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '64k', '-map_metadata', '-1', mp3);
    } catch (e) {
      die(e.code === 'ENOENT' ? '用自己的声音文件要有 ffmpeg，本机没有' : `声音文件读不了：${file}`);
    }
    const w = fs.readFileSync(wav);
    const long = (w.length - 44) / 176400;
    if (long < 0.03) die(`声音文件是空的：${file}`);
    return { takes: [[fs.readFileSync(mp3), +peakOf(w).toFixed(1), +long.toFixed(2)]], ...(kind === 'bed' ? { loop: [0.05, +(long - 0.05).toFixed(2)] } : {}) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** 库里没有的，机器上有 earshot 就现做；它没有这个声音时会悄悄给个相近的，那种不要 */
function fresh(want, kind, note) {
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'codimg-e-')), 'a.wav');
  try {
    const said = execFileSync('earshot', ['make', kind === 'bed' ? `a seamless loop of 8 seconds of ${want}` : want, '-o', tmp], { encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] });
    const got = said.match(/: (\S+) \(/)?.[1] || '';
    if (/makes no|is a guess|not understood/.test(said) || !/clean\)/.test(said)) return void note(`⚠ earshot 没有「${want}」，最近的是 ${got}，不拿它顶替，这一声不出。换个说法，或者从 codimg sounds 里挑`);
    note(`  「${want}」库里没有，用 earshot 现做了一个（${got}）`);
    return own(tmp, kind);
  } catch (e) {
    note(e.code === 'ENOENT' ? `⚠ 「${want}」要用 earshot 现做，本机没装，这一声不出` : `⚠ 「${want}」earshot 没做成，这一声不出：${String(e.stderr || e.message).trim().split('\n').at(-1)}`);
  } finally {
    fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  }
}

const FILE = /\.(mp3|wav|m4a|ogg|flac|aac)$/i;
/** "horse/neigh 0.5" → 名字和音量 */
const split = (ref) => {
  const [, name, vol] = ref.trim().match(/^(.*?)(?:\s+(\d*\.?\d+))?$/);
  return [name, vol === undefined ? 1 : +vol];
};
/** 这样写哪里不对：一句人话；没有不对就是 undefined */
function wrong(ref, where, kind) {
  if (typeof ref !== 'string') return `${where} 要写声音的名字，像 "horse/neigh"，后面可以空一格写音量 "horse/neigh 0.5"；不出声写 false。收到「${JSON.stringify(ref)}」`;
  const [name, gain] = split(ref);
  if (!(gain > 0 && gain <= 3)) return `${where} 的音量写 0.1 到 3，1 是平常那么响。收到「${ref}」`;
  if (/^earshot:/i.test(name)) return;
  const x = all().find((y) => y.id === name);
  if (!x && FILE.test(name)) return fs.existsSync(name) ? undefined : `${where}：声音文件不存在：${name}`;
  if (!x) {
    const like = near(name);
    return `${where}：声音库里没有「${name}」${like.length ? `，相近的有 ${like.map((y) => `${y.id} ${y.zh}`).join('、')}` : ''}。全部名字：codimg sounds。真没有就不写`;
  }
  if (kind === 'step' && x.kind !== 'step') return `${where} 要从「脚步」里挑，${name} 是「${x.group}」里的`;
  if (kind === 'bed' && x.kind !== 'bed') return `${where} 是一直响着的底声，要从「环境」里挑，${name} 只响一下。它是谁发出来的，就写给谁`;
  if (kind === 'one' && x.kind === 'bed') return `${where} 是响一声的，${name} 是一直响着的底声，只能写在 bed。换一个别的组里的，没有合适的就不写`;
}
const no = (ref) => ref === undefined || ref === null || ref === false || ref === '';

/** 开工前先把整张声音表看一遍，写错的一次说完：描画、剪人要好几分钟，别等到最后才报 */
export function vet(sheet) {
  if (!sheet || typeof sheet !== 'object') return;
  const bad = [];
  const look = (v, where, kind) => {
    if (Array.isArray(v)) return v.forEach((x) => look(x, where, kind));
    if (v && typeof v === 'object') return Object.entries(v).forEach(([k, x]) => look(x, `${where} 里「${k}」`, kind));
    const say = no(v) || v === true ? '' : wrong(v, where, kind);
    if (say) bad.push(say);
  };
  for (const [k, v] of Object.entries(sheet)) look(v, `sounds 的 ${k}`, k === 'bed' || k === 'step' ? k : 'one');
  if (bad.length) die(bad.join('\n  '));
}

/** 收集一个网页要用的声音。use(写法, 用在哪, 种类) 返回 [名字, 音量]，不出声的返回 null */
export function choir(note) {
  const used = new Map();
  return {
    used,
    use(ref, where, kind = 'one') {
      if (no(ref)) return null;
      const say = wrong(ref, where, kind);
      if (say) die(say);
      const [name, gain] = split(ref);
      if (!used.has(name)) {
        const x = all().find((y) => y.id === name);
        if (x) used.set(name, { zh: x.zh, takes: x.files.map(([f, l, d]) => [fs.readFileSync(path.join(DIR, f + '.mp3')), l, d]), loop: x.loop });
        else if (FILE.test(name)) used.set(name, { zh: path.basename(name), ...own(name, kind) });
        else {
          const want = name.slice(8).trim();
          const got = fresh(want, kind, note);
          used.set(name, got ? { zh: want, ...got } : null);
        }
      }
      return used.get(name) && [name, gain];
    },
    /** 写进网页的：设定，和一段段 base64 */
    pack() {
      const clips = {};
      const texts = [];
      for (const [id, c] of used) if (c) clips[id] = { takes: c.takes.map(([b, l, d]) => [texts.push(b.toString('base64')) - 1, l, d]), ...(c.loop ? { loop: c.loop } : {}) };
      return { clips, texts };
    },
  };
}

/** 声音表里每个玩法都能写的两样。几张画的写成一张一份：bed: [["…"],["…"]]，arrive: ["…","…"] */
export function perPicture(given, count, use) {
  const list = (v) => (v === undefined || v === null || v === false ? [] : [].concat(v));
  const bed = list(given.bed);
  const nested = bed.some(Array.isArray);
  if (nested && bed.length !== count) die(`sounds 的 bed 分开写了 ${bed.length} 份，画有 ${count} 张；一张一份，不出声的写 []`);
  const arrive = list(given.arrive);
  if (arrive.length > 1 && arrive.length !== count) die(`sounds 的 arrive 写了 ${arrive.length} 个，画有 ${count} 张；一张一个，不出声的写 false`);
  return Array.from({ length: count }, (_, i) => ({
    bed: list(nested ? bed[i] : bed).map((r) => use(r, 'sounds 的 bed', 'bed')).filter(Boolean), // prettier-ignore
    arrive: arrive.length ? use(arrive.length > 1 ? arrive[i] : arrive[0], 'sounds 的 arrive') : null,
  }));
}
