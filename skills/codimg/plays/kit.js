/* codimg 玩法的底座：取景、指针、时钟、按钮、存图、录像、检查接口，外加一小层 WebGL2 封装。
   玩法只写「怎么动、怎么画」：codimgStage(async (kit) => ({ step(dt), paint(), rest(), demo, … }))
   约定写在 references/play.md 的「写一个新玩法」。画面里的一切都由矢量数据现算，不含位图 */
const codimgStage = async (build) => {
  const $ = (id) => document.getElementById(id);
  const query = new URLSearchParams(location.search);
  const media = (q) => matchMedia(q).matches;
  const spec = JSON.parse($('codimg-spec').textContent);
  const tick = () => new Promise((r) => setTimeout(r));
  const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
  const lang = query.get('lang') || spec.lang || navigator.language || 'zh';
  const words = spec.words?.[lang.startsWith('zh') ? 'zh' : 'en'] || {};
  const cv = $('c');
  const flat = $('still');
  let over = false; // 只放一遍的（once）放完了
  const kit = {
    spec,
    cv,
    lang: lang.startsWith('zh') ? 'zh' : 'en',
    ui: query.has('ui') ? query.get('ui') !== '0' : spec.ui !== false,
    still: query.has('freeze'), // 只要静止的原图：diff、crop、shot 用
    manual: query.get('clock') === '0', // 时钟由外面一步一步推：检查图、出片用
    calm: media('(prefers-reduced-motion: reduce)') && query.get('move') !== '1' && spec.ui !== false, // 大屏上自己放的不管这个
    touch: media('(hover: none)'),
    low: (navigator.deviceMemory || 8) < 4 || (media('(pointer: coarse)') && Math.min(screen.width, screen.height) < 600),
    pics: spec.pics,
    time: 0,
    idle: 0, // 多少秒没人碰了
    acted: false, // 有没有人碰过
    q: 1, // 忙不过来时降到 0.75、0.5：玩法按它决定离屏画布多大
    W: 1,
    H: 1,
    dpr: 1,
    view: { x: 0, y: 0, w: 1, h: 1, k: 1 }, // 画面在画布里的位置，单位是画布像素；k = 每个原图像素占几个画布像素
    /* 指针：x y 是原图坐标，px py 是画布像素，vx vy 是速度（原图像素 / 秒） */
    at: { x: 0, y: 0, px: 0, py: 0, vx: 0, vy: 0, down: false, held: 0, seen: false },
    t: (k, ...a) => (words[k] ?? k).replace(/\{(\d)\}/g, (_, i) => a[i]),
    clamp,
    mix: (a, b, t) => a + (b - a) * t,
    ease: (t) => ((t = clamp(t)), t * t * t * (t * (t * 6 - 15) + 10)),
    tick,
    /** 固定种子的随机数：同一张图每次打开都一样，检查图才能对得上 */
    rng(seed = 1) {
      let s = (seed * 2654435761) >>> 0 || 1;
      return () => {
        s = (s + 0x6d2b79f5) | 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    },
    say(s) {
      $('load').textContent = s || '';
      $('load').hidden = !s;
    },
    /** 嵌在别的网页里时跟它说一声：ready 能玩了，done 放完了。只放一遍的，放完以后每一步都说也不要紧，只算头一回 */
    tell(s) {
      if (s === 'done' && spec.once) {
        if (over) return;
        over = true;
      }
      if (parent !== window) parent.postMessage({ codimg: s }, '*');
    },
  };
  globalThis.codimgBusy = (globalThis.codimgBusy || 0) + 1;

  /* ── WebGL2 ── */
  const gl = cv.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' });
  kit.gl = gl;
  if (gl) {
    gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
    gl.getExtension('OES_texture_float_linear');
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    kit.maxTex = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), kit.low ? 4096 : 8192);
    const FORMAT = {
      rgba8: [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE],
      rgba16f: [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT],
      rgba32f: [gl.RGBA32F, gl.RGBA, gl.FLOAT],
      rg32f: [gl.RG32F, gl.RG, gl.FLOAT],
      r8: [gl.R8, gl.RED, gl.UNSIGNED_BYTE],
      rg8: [gl.RG8, gl.RG, gl.UNSIGNED_BYTE],
      r16f: [gl.R16F, gl.RED, gl.HALF_FLOAT],
      r32f: [gl.R32F, gl.RED, gl.FLOAT],
      r32ui: [gl.R32UI, gl.RED_INTEGER, gl.UNSIGNED_INT],
      r16ui: [gl.R16UI, gl.RED_INTEGER, gl.UNSIGNED_SHORT],
    };
    /** 贴图。filter：linear、nearest、mip。put(数据, x, y, w, h) 局部更新 */
    kit.tex = (w, h, { format = 'rgba8', filter = 'linear', data = null, repeat = false } = {}) => {
      const [inner, outer, type] = FORMAT[format];
      const tex = gl.createTexture();
      const T = {
        tex,
        w,
        h,
        format,
        put(d, x = 0, y = 0, tw = T.w, th = T.h) {
          gl.bindTexture(gl.TEXTURE_2D, tex);
          if (d instanceof ImageData || d instanceof HTMLCanvasElement) gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, outer, type, d);
          else gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, tw, th, outer, type, d);
          return T;
        },
        mips() {
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.generateMipmap(gl.TEXTURE_2D);
          return T;
        },
        drop: () => gl.deleteTexture(tex),
      };
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texStorage2D(gl.TEXTURE_2D, filter === 'mip' ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1, inner, w, h);
      const set = (k, v) => gl.texParameteri(gl.TEXTURE_2D, k, v);
      set(gl.TEXTURE_MIN_FILTER, filter === 'mip' ? gl.LINEAR_MIPMAP_LINEAR : filter === 'nearest' ? gl.NEAREST : gl.LINEAR);
      set(gl.TEXTURE_MAG_FILTER, filter === 'nearest' ? gl.NEAREST : gl.LINEAR);
      set(gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      set(gl.TEXTURE_WRAP_T, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      if (data) T.put(data);
      return T;
    };
    /** 离屏画布。samples > 1 时画在多重采样缓冲上，用 done() 合到 tex */
    kit.target = (w, h, { format = 'rgba8', depth = false, samples = 0, filter = 'linear' } = {}) => {
      const T = { w: 0, h: 0, tex: null };
      const fb = gl.createFramebuffer();
      const many = samples > 1 ? gl.createFramebuffer() : null;
      let bufs = [];
      T.size = (nw, nh) => {
        nw = Math.max(1, Math.round(nw));
        nh = Math.max(1, Math.round(nh));
        if (nw === T.w && nh === T.h) return T;
        T.t?.drop();
        for (const b of bufs) gl.deleteRenderbuffer(b);
        bufs = [];
        [T.w, T.h] = [nw, nh];
        T.t = kit.tex(nw, nh, { format, filter });
        T.tex = T.t.tex;
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, T.tex, 0);
        const n = many ? Math.min(samples, gl.getParameter(gl.MAX_SAMPLES)) : 0;
        const hold = (inner, at) => {
          const b = gl.createRenderbuffer();
          gl.bindRenderbuffer(gl.RENDERBUFFER, b);
          if (n) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, inner, nw, nh);
          else gl.renderbufferStorage(gl.RENDERBUFFER, inner, nw, nh);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, b);
          bufs.push(b);
        };
        if (many) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, many);
          hold(FORMAT[format][0], gl.COLOR_ATTACHMENT0);
        }
        if (depth) hold(gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return T;
      };
      T.bind = () => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, many || fb);
        gl.viewport(0, 0, T.w, T.h);
        return T;
      };
      T.done = () => {
        if (!many) return T;
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, many);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb);
        gl.blitFramebuffer(0, 0, T.w, T.h, 0, 0, T.w, T.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        return T;
      };
      return T.size(w, h);
    };
    /** 画回屏幕 */
    kit.screen = () => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, kit.W, kit.H);
    };
    /** 整屏三角形用的顶点着色器：v 是 0..1，原点在左上角 */
    kit.FULL = `#version 300 es
out vec2 v; void main(){ vec2 p = vec2(gl_VertexID&1, gl_VertexID>>1)*2.; v = vec2(p.x,1.-p.y); gl_Position = vec4(p*2.-1.,0.,1.); }`;
    const HEAD = '#version 300 es\nprecision highp float;precision highp int;precision highp sampler2D;precision highp usampler2D;\n';
    /** 着色器交给浏览器去编。只下单，不问结果：一问就得停下来等它编完 */
    const brew = (vs, fs, feedback) => {
      const p = gl.createProgram();
      const full = (s) => (s.startsWith('#version') ? s : HEAD + s);
      const parts = [
        [gl.VERTEX_SHADER, full(vs || kit.FULL)],
        [gl.FRAGMENT_SHADER, full(fs || 'out vec4 o;void main(){o=vec4(0.);}')],
      ].map(([type, src]) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        gl.attachShader(p, s);
        return s;
      });
      if (feedback) gl.transformFeedbackVaryings(p, feedback, gl.INTERLEAVED_ATTRIBS);
      gl.linkProgram(p);
      return { p, parts };
    };
    const serve = ({ p, parts }) => {
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
        const bad = parts.find((s) => !gl.getShaderParameter(s, gl.COMPILE_STATUS));
        throw new Error('着色器：' + (bad ? gl.getShaderInfoLog(bad) : gl.getProgramInfoLog(p)));
      }
      const at = {};
      let units = 0;
      for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
        const a = gl.getActiveUniform(p, i);
        const name = a.name.replace(/\[0\]$/, '');
        const pic = a.type === gl.SAMPLER_2D || a.type === gl.UNSIGNED_INT_SAMPLER_2D || a.type === gl.INT_SAMPLER_2D;
        at[name] = { loc: gl.getUniformLocation(p, a.name), type: a.type, unit: pic ? units++ : -1 };
      }
      const how = {
        [gl.FLOAT_VEC2]: ['uniform2fv', 2],
        [gl.FLOAT_VEC3]: ['uniform3fv', 3],
        [gl.FLOAT_VEC4]: ['uniform4fv', 4],
        [gl.INT_VEC2]: ['uniform2iv', 2],
      };
      const P = {
        has: (k) => k in at,
        set(values) {
          gl.useProgram(p);
          for (const k in values) {
            const u = at[k];
            const v = values[k];
            if (!u) continue;
            if (u.unit >= 0) {
              gl.activeTexture(gl.TEXTURE0 + u.unit);
              gl.bindTexture(gl.TEXTURE_2D, v.tex || v);
              gl.uniform1i(u.loc, u.unit);
            } else if (how[u.type]) {
              const [set, n] = how[u.type];
              if (v.length % n) throw new Error(`着色器参数 ${k} 要 ${n} 个数一组，给了 ${v.length} 个`); // 不报的话 WebGL 会悄悄不理
              gl[set](u.loc, v);
            } else if (u.type === gl.FLOAT_MAT3) gl.uniformMatrix3fv(u.loc, false, v);
            else if (u.type === gl.FLOAT_MAT4) gl.uniformMatrix4fv(u.loc, false, v);
            else if (u.type === gl.FLOAT) typeof v === 'number' ? gl.uniform1f(u.loc, v) : gl.uniform1fv(u.loc, v);
            else typeof v === 'number' || typeof v === 'boolean' ? gl.uniform1i(u.loc, v) : gl.uniform1iv(u.loc, v);
          }
          return P;
        },
        /** 整屏画一遍 */
        full(values) {
          P.set(values);
          gl.bindVertexArray(null);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          return P;
        },
      };
      return P;
    };
    /** 着色器程序。set({名字: 值}) 按类型自动设参数，贴图直接给 kit.tex / kit.target 的返回值。
        先只下单，头一回用到才问编好没有：一打开的十几个是一起编的，不是等一个编完再编下一个。写错了，也是头一回用到才报 */
    kit.prog = (...src) => {
      const job = brew(...src);
      let made;
      const get = () => (made ||= serve(job));
      return { set: (v) => get().set(v), full: (v) => get().full(v), has: (k) => get().has(k) };
    };
    /** 又长又慢的着色器趁早编：浏览器在后台编，编好了才接着往下走，画面不停 */
    kit.progSoon = async (...src) => {
      const job = brew(...src);
      const side = gl.getExtension('KHR_parallel_shader_compile');
      do await new Promise((r) => setTimeout(r, 20));
      while (side && !gl.isContextLost() && !gl.getProgramParameter(job.p, side.COMPLETION_STATUS_KHR));
      return serve(job);
    };
    /** 顶点缓冲 */
    kit.buffer = (data, use = gl.STATIC_DRAW) => {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, use);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      return b;
    };
    /** 顶点数组。list：[位置, 缓冲, 几个数, { stride, off, div, int }] */
    kit.vao = (list) => {
      const v = gl.createVertexArray();
      gl.bindVertexArray(v);
      for (const [loc, buf, n, { stride = 0, off = 0, div = 0, int = 0 } = {}] of list) {
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(loc);
        if (int) gl.vertexAttribIPointer(loc, n, int, stride, off);
        else gl.vertexAttribPointer(loc, n, gl.FLOAT, false, stride, off);
        gl.vertexAttribDivisor(loc, div);
      }
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      return v;
    };
    // 柔化：先逐级缩小再逐级放大，半径随级数翻倍，比大半径高斯便宜得多
    let down, up;
    const steps = new Map();
    /** 把一张贴图柔化后返回：levels 级，每级半径翻倍。key 区分不同用途，各留一套画布 */
    kit.soften = (src, w, h, levels = 3, key = 'soft', format = 'rgba8') => {
      down ||= kit.prog(
        null,
        `in vec2 v;out vec4 o;uniform sampler2D uSrc;uniform vec2 uPx;
void main(){vec2 u=vec2(v.x,1.-v.y),h=uPx;o=(texture(uSrc,u)*4.+texture(uSrc,u+h)+texture(uSrc,u-h)+texture(uSrc,u+vec2(h.x,-h.y))+texture(uSrc,u+vec2(-h.x,h.y)))/8.;}`,
      );
      up ||= kit.prog(
        null,
        `in vec2 v;out vec4 o;uniform sampler2D uSrc;uniform vec2 uPx;
void main(){vec2 u=vec2(v.x,1.-v.y),h=uPx;vec4 s=(texture(uSrc,u+h)+texture(uSrc,u-h)+texture(uSrc,u+vec2(h.x,-h.y))+texture(uSrc,u+vec2(-h.x,h.y)))*2.;
s+=texture(uSrc,u+vec2(h.x*2.,0.))+texture(uSrc,u-vec2(h.x*2.,0.))+texture(uSrc,u+vec2(0.,h.y*2.))+texture(uSrc,u-vec2(0.,h.y*2.));o=s/12.;}`,
      );
      let set = steps.get(key);
      if (!set) steps.set(key, (set = []));
      const size = (i) => [Math.max(2, Math.ceil(w / 2 ** (i + 1))), Math.max(2, Math.ceil(h / 2 ** (i + 1)))];
      gl.disable(gl.BLEND);
      let from = { tex: src.tex || src, w, h };
      for (let i = 0; i < levels; i++) {
        const [a, b] = size(i);
        set[i] = (set[i] || kit.target(a, b, { format })).size(a, b);
        set[i].bind();
        down.full({ uSrc: from, uPx: [0.5 / a, 0.5 / b] });
        from = set[i];
      }
      for (let i = levels - 2; i >= 0; i--) {
        set[i].bind();
        up.full({ uSrc: from, uPx: [0.5 / from.w, 0.5 / from.h] });
        from = set[i];
      }
      return from;
    };
    cv.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      cv.style.opacity = 0;
    });
    cv.addEventListener('webglcontextrestored', () => location.reload());
  }

  /* ── 画面数据 ── */
  /** 网页里叫 codimg-名字 的一份数据，没有就是 null。代码排在数据前头的网页（见 play.mjs 的 early），用到时可能还没下载完：
      它后头又有了东西，或者整个网页都收完了，它才是完整的 */
  kit.text = async (name) => {
    for (;;) {
      const el = $('codimg-' + name);
      const whole = document.readyState !== 'loading';
      if (el ? whole || el.nextElementSibling : whole) return el && el.textContent.trim();
      await new Promise((r) => setTimeout(r, 16));
    }
  };
  const pools = new Map();
  /** 第 i 张画的矢量数据和光栅线程，用完 kit.shut(i) 省内存。i 写名字就是 prepare 放进 blobs 的那份描稿数据 */
  kit.open = (i = 0) => {
    if (!pools.has(i)) pools.set(i, kit.text(typeof i === 'string' ? i : i ? `art-${i}` : 'art').then((d) => codimgPool(d)));
    return pools.get(i);
  };
  kit.shut = async (i) => {
    const p = pools.get(i);
    pools.delete(i);
    (await p)?.close?.();
  };
  /** 另外塞进网页的数据：prepare 返回的 blobs */
  kit.blob = async (name) => {
    const d = await kit.text(name);
    return d && codimgInflate(d);
  };
  /** 第 i 张画，或另一份描稿数据，按 k 倍画成贴图 */
  kit.sheet = async (i, k, { filter = 'linear', also, layer } = {}) => {
    const pool = typeof i === 'object' ? i : await kit.open(i);
    const w = Math.max(1, Math.round(pool.art.w * k));
    const h = Math.max(1, Math.round(pool.art.h * k));
    const T = kit.tex(w, h, { filter });
    await pool.raster(
      w / pool.art.w,
      0,
      0,
      w,
      h,
      (im, y) => {
        T.put(im, 0, y);
        also?.(im, y);
      },
      layer,
    );
    if (filter === 'mip') T.mips();
    return Object.assign(T, { k: w / pool.art.w, open: pool.art.open });
  };

  /* ── 取景：整张画摆进窗口，四周留出按钮和提示的位置 ── */
  let pic = kit.pics[0]; // 现在按哪张画取景
  kit.pad = kit.ui ? { x: 16, top: 20, bottom: 106 } : { x: 0, top: 0, bottom: 0 };
  kit.most = (!kit.still && spec.size) || 1; // 画最宽、最高占窗口的几成；和原画逐像素比的时候不缩
  /** 一张 w×h 的画放进画布里的位置（画布像素） */
  kit.fit = (p = pic, W = kit.W, H = kit.H, pad = kit.pad, dpr = kit.dpr) => {
    const [l, t, b] = [pad.x * dpr, pad.top * dpr, pad.bottom * dpr];
    const k = Math.min((W - 2 * l) / p.w, (H - t - b) / p.h, (W * kit.most) / p.w, (H * kit.most) / p.h);
    const w = Math.max(1, Math.round(p.w * k));
    const h = Math.max(1, Math.round(p.h * k));
    return { x: Math.round((W - w) / 2), y: Math.round(t + (H - t - b - h) / 2), w, h, k: w / p.w };
  };
  const frame = (W, H) => {
    if (W) [cv.width, cv.height] = [W, H];
    else {
      // 画布最多两倍精度、约 900 万像素，再大只会变慢
      const cap = Math.sqrt((kit.low ? 4e6 : 9e6) / Math.max(1, innerWidth * innerHeight));
      kit.dpr = Math.min(devicePixelRatio || 1, 2, Math.max(1, cap));
      cv.width = Math.max(1, Math.round(innerWidth * kit.dpr));
      cv.height = Math.max(1, Math.round(innerHeight * kit.dpr));
    }
    [kit.W, kit.H] = [cv.width, cv.height];
    kit.view = kit.fit();
  };
  /** 换一张画取景 */
  kit.look = (i) => {
    pic = kit.pics[i] || pic;
    kit.view = kit.fit();
  };
  frame();

  // 第一眼：重活开始之前先把原图画出来，之后画布盖上去时一模一样，看不出切换
  const put = flat.getContext('2d');
  let laid = 0; // 第几次摆放：窗口一变，还没画完的那遍就作废
  const first = () => {
    const { x, y, w, h } = kit.view;
    laid++;
    flat.classList.remove('on');
    flat.width = w;
    flat.height = h;
    Object.assign(flat.style, { left: x / kit.dpr + 'px', top: y / kit.dpr + 'px', width: w / kit.dpr + 'px', height: h / kit.dpr + 'px' });
  };
  first();
  /** 画是一条条送来的：齐了才露面，画了一半的样子不给人看见 */
  const under = async (draw) => {
    const id = laid;
    const r = await draw((im, y) => id === laid && put.putImageData(im, 0, y));
    if (id === laid) {
      flat.classList.add('on');
      if (!play) $('load').hidden = false; // 看得见画、还不能玩：这时才说在准备
    }
    return r;
  };
  const flatten = () => under(async (also) => (await kit.open(0)).raster(kit.view.k, 0, 0, kit.view.w, kit.view.h, also));
  /** 第一张画的贴图：正好是屏幕上的大小，同时画到底下那层普通画布上 */
  kit.first = (o) => under((also) => kit.sheet(0, kit.view.k, { ...o, also }));

  let play;
  let last = 0;
  let show = null; // 正在放的演示：{ t }
  const fail = (e) => {
    console.error(e);
    kit.say(e.message || String(e));
    root();
  };
  const root = () => {
    document.documentElement.dataset.ready = '1';
  };
  if (!gl) {
    // 没有 WebGL2：至少把画放好
    await flatten();
    let timer;
    addEventListener('resize', () => {
      clearTimeout(timer);
      timer = setTimeout(() => (frame(), first(), flatten()), 120);
    });
    kit.say(kit.lang === 'zh' ? '这个浏览器不支持 WebGL2，换新版 Chrome、Safari 或 Firefox 就能动起来' : 'This browser has no WebGL2, so the picture stays still.');
    globalThis.codimgBusy--;
    return root();
  }

  /* ── 声音 ── */
  kit.sound = codimgSound(kit);

  /* ── 按钮和提示 ── */
  const bar = $('bar');
  const go = $('go');
  if (!kit.ui) document.body.classList.add('bare');
  if ((query.get('ui') || spec.ui) === 'play') document.body.classList.add('lean'); // 只留玩的按钮和声音
  if (window.top === window) document.documentElement.classList.add('top'); // 嵌在别人网页里的，滚轮留给那个网页
  /** 主按钮 */
  kit.main = (label, act) => {
    go.hidden = !label;
    if (label) go.textContent = label;
    if (act) go.onclick = () => touch() && act();
  };
  /** 画面底下是亮的还是暗的，提示文字和角落的 logo 跟着换。不写就看页面底色 */
  kit.tone = (light) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(kit.pics[0].bg.slice(i, i + 2), 16));
    document.body.classList.toggle('light', light ?? r * 0.3 + g * 0.6 + b * 0.1 > 150);
  };
  kit.tone();
  /** 画面下方的一句提示；不给就收起来。hold：几秒后自己收起 */
  let hush = 0; // 到 kit.time 的什么时候收
  kit.hint = (s, hold = 0) => {
    const el = $('hint');
    if (s) el.textContent = s;
    el.classList.toggle('on', !!s);
    hush = s && hold ? kit.time + hold : 0;
  };
  /** 进度条：input(0..1) 是用户拖的，返回 { set(0..1) } */
  kit.slider = (label, input) => {
    const s = document.createElement('input');
    Object.assign(s, { type: 'range', min: 0, max: 1000, value: 0 });
    s.setAttribute('aria-label', label);
    s.oninput = () => touch() && input(s.value / 1000);
    bar.insertBefore(s, bar.querySelector('.tools'));
    return { el: s, set: (v) => (s.value = v * 1000) };
  };
  const touch = () => {
    kit.idle = 0;
    kit.acted = true;
    if (show && !show.film) show = null;
    kit.sound.wake();
    return true;
  };
  kit.wake = touch; // 玩法自己放了能点的网页元素：点到时叫一声，演示停下，声音放得出来
  const tool = (id, on, act) => {
    const b = $(id);
    if (!b) return;
    if (!on) return b.remove();
    b.onclick = act;
  };
  const save = (blob, name) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
  };
  /** 现在的画面存成图：只要画面本身，不要四周；scale 是原图的倍数。玩法里换过画的，用 shown() 说现在是哪一张 */
  kit.snap = async (scale) => {
    const pic = play.shown?.() || kit.pics[0];
    scale ??= Math.min(2, kit.maxTex / Math.max(pic.w, pic.h));
    const { pad, most } = kit;
    kit.pad = { x: 0, top: 0, bottom: 0 };
    kit.most = 1;
    frame(Math.round(pic.w * scale), Math.round(pic.h * scale));
    await play.size?.(true, true);
    play.paint();
    const blob = await new Promise((r) => cv.toBlob(r));
    Object.assign(kit, { pad, most });
    frame();
    await play.size?.(true, true);
    play.paint();
    return blob;
  };
  const title = document.title || 'codimg';
  tool('snap', true, async () => {
    paused = true;
    save(await kit.snap(), title + '.png');
    paused = false;
  });
  // 录的时候画布不能变大小，不然录出来的片子放不了：存图先停用，窗口变了等录完再说
  let late = false;
  const type = ['video/mp4;codecs=avc1.640033,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find((t) => globalThis.MediaRecorder?.isTypeSupported(t));
  tool('film', !!type && !!cv.captureStream, () => {
    if (show?.film) return show.film.stop();
    kit.sound.wake();
    const stream = cv.captureStream(60);
    const track = kit.sound.tap();
    if (track) stream.addTrack(track);
    const film = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 16e6 });
    const parts = [];
    film.ondataavailable = (e) => parts.push(e.data);
    film.onstop = () => {
      show = null;
      kit.filming = false;
      $('film').classList.remove('on');
      $('snap').disabled = false;
      if (late) (late = false), dispatchEvent(new Event('resize'));
      save(new Blob(parts, { type }), title + (type.startsWith('video/mp4') ? '.mp4' : '.webm'));
    };
    kit.filming = true; // 录得到的只有画布：把字放在网页里的玩法，这时候自己画上去
    rewind();
    show = { t: 0, film };
    $('film').classList.add('on');
    $('snap').disabled = true;
    film.start();
  });
  tool('full', !!document.documentElement.requestFullscreen, () =>
    document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {}),
  );
  const mute = $('mute');
  const mark = () => {
    mute.classList.toggle('off', !kit.sound.on);
    mute.setAttribute('aria-pressed', kit.sound.on);
  };
  mute.onclick = () => {
    kit.sound.set(!kit.sound.on);
    mark();
  };
  mark();
  for (const [id, k] of [
    ['mute', 'sound'],
    ['snap', 'save'],
    ['film', 'film'],
    ['full', 'full'],
  ]) {
    const b = $(id);
    if (b) b.title = b.ariaLabel = { sound: ['声音', 'Sound'], save: ['存成图片', 'Save picture'], film: ['录一段视频', 'Record a video'], full: ['全屏', 'Fullscreen'] }[k][kit.lang === 'zh' ? 0 : 1];
  }

  /* ── 指针和键盘 ── */
  const at = kit.at;
  let when = 0;
  const aim = (px, py) => {
    const v = kit.view;
    const now = kit.manual ? kit.time * 1000 : performance.now();
    const dt = Math.max(0.006, (now - when) / 1000);
    const [x, y] = [(px - v.x) / v.k, (py - v.y) / v.k];
    if (dt < 0.15 && at.seen) {
      at.vx += ((x - at.x) / dt - at.vx) * 0.5;
      at.vy += ((y - at.y) / dt - at.vy) * 0.5;
    }
    Object.assign(at, { x, y, px, py, seen: true });
    when = now;
  };
  /** 演示时假装有人在动鼠标：原图坐标，down 不写就保持原样 */
  kit.fake = (x, y, down) => {
    const v = kit.view;
    aim(v.x + x * v.k, v.y + y * v.k);
    play.move?.(at);
    if (down !== undefined && down !== at.down) press(down);
  };
  const press = (down) => {
    at.down = down;
    if (down) at.held = 0;
    down ? play.press?.(at) : play.release?.(at);
  };
  const spot = (e) => aim(e.clientX * kit.dpr, e.clientY * kit.dpr);
  cv.addEventListener('pointermove', (e) => {
    if (show?.film) return;
    show = null;
    kit.idle = 0;
    spot(e);
    play?.move?.(at);
  });
  cv.addEventListener('pointerdown', (e) => {
    if (show?.film || e.button) return;
    touch();
    try {
      cv.setPointerCapture(e.pointerId);
    } catch {}
    spot(e);
    play?.move?.(at);
    press(true);
  });
  const lift = (e) => {
    if (!at.down || show?.film) return;
    spot(e);
    press(false);
    if (e.pointerType !== 'mouse') {
      at.seen = false;
      play?.leave?.(at);
    }
  };
  cv.addEventListener('pointerup', lift);
  cv.addEventListener('pointercancel', lift);
  // 手指按下的那一刻，浏览器还不算有人碰过，抬起来了才准出声
  for (const name of ['pointerup', 'click']) cv.addEventListener(name, () => kit.sound.wake());
  cv.addEventListener('pointerleave', () => {
    if (at.down || show) return;
    at.seen = false;
    play?.leave?.(at);
  });
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  cv.addEventListener(
    'wheel',
    (e) => {
      if (!play?.wheel) return;
      e.preventDefault();
      touch();
      spot(e);
      play.wheel(e.deltaY * (e.deltaMode ? 30 : 1), at);
    },
    { passive: false },
  );
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|SELECT|TEXTAREA|BUTTON/.test(document.activeElement?.tagName)) return;
    if (play?.key?.(e.key)) {
      touch();
      e.preventDefault();
    } else if ((e.key === ' ' || e.key === 'Enter') && !go.hidden) {
      e.preventDefault();
      go.click();
    }
  });

  /* ── 没人碰时自己演 ── */
  let ready = 0; // 停稳了、能演了，接连问了几秒
  let asked = false;
  /** 该自己演了没有：玩法停稳了，就在 step 里每一步问一次，答应了就开演。
      wait 是歇几秒，从停稳、从最后一次有人碰算起，0 是从不。只放一遍的（once）不管它，打开停 lead 秒就演，放完不再演。手还按着，不抢。
      怕晕的人面前从不自己演，除非是他点了录视频；只放一遍的，他看不到，就直接算放完，别让等着的外层一直等 */
  kit.due = (wait, lead = 1.2) => {
    asked = true;
    if (kit.calm && !show) return void (spec.once && kit.tell('done'));
    if (at.down) return false;
    return spec.once ? !over && ready > lead : wait > 0 && ready > wait && kit.idle > wait;
  };
  const rewind = () => {
    over = false;
    ready = 0;
    play.rest();
  };

  /* ── 时钟 ── */
  let paused = false;
  const step = (dt) => {
    kit.time += dt;
    kit.idle += dt;
    ready += dt;
    asked = false;
    if (hush && kit.time >= hush) kit.hint('');
    if (spec.ui === false) cv.style.cursor = kit.idle > 2 ? 'none' : '';
    if (at.down) at.held += dt;
    if (show) {
      play.demo.run(show.t, dt, kit);
      show.t += dt;
      if (show.film && show.t >= play.demo.seconds) {
        show.film.stop();
        show.film = null;
      }
    }
    play.step(dt);
    if (!asked || at.down) ready = 0;
    const f = Math.exp(-dt * 9);
    at.vx *= f;
    at.vy *= f;
  };
  let slow = 0;
  let still = false; // 屏幕上已经是停稳的样子
  const loop = (now) => {
    requestAnimationFrame(loop);
    const gap = now - last;
    last = now;
    if (paused || kit.manual || gap > 1000) return;
    // 连着一阵跟不上：离屏画布缩小；一直很宽裕就再放回去
    if (!play.quiet?.()) {
      slow = clamp(slow + (gap > 26 ? 1 : -0.5), -400, 40);
      if (slow >= 40 && kit.q > 0.5) {
        kit.q -= 0.25;
        slow = 0;
        play.size?.();
      }
    }
    step(Math.min(1 / 30, gap / 1000 || 0));
    // 刚停稳的这一帧也要画，不然屏幕上留着的是还差最后一步的样子，要等有人碰才换掉
    const quiet = !!play.quiet?.();
    if (!quiet || !still) play.paint();
    still = quiet;
  };
  document.addEventListener('visibilitychange', () => kit.sound.hush(document.hidden));
  // 大屏上自己放的（ui: false）：别让屏幕熄灭
  if (spec.ui === false && !kit.manual) {
    const awake = () => document.hidden || navigator.wakeLock?.request('screen').catch(() => {});
    document.addEventListener('visibilitychange', awake);
    awake();
  }
  let timer;
  let turn = 0;
  addEventListener('resize', () => {
    if (show?.film) return void (late = true);
    frame();
    first();
    play?.size?.();
    play?.paint();
    clearTimeout(timer);
    // 停下来以后再按新的大小重画贴图，拖窗口时才不卡
    timer = setTimeout(async () => {
      const id = ++turn;
      if (!play) return flatten();
      await play.size?.(true);
      if (id === turn) play.paint();
    }, 220);
  });

  try {
    play = await build(kit);
    rewind();
    if (kit.still) play.paint();
    /* 给检查图、出片和测试用：时钟停着，外面一步一步推 */
    globalThis.codimgPlay = {
      id: spec.play,
      kit,
      play,
      seconds: play.demo.seconds,
      tick(dt = 1 / 60, n = 1) {
        while (n-- > 0) step(dt);
        play.paint();
      },
      /** 演示放到第 t 秒：往前接着走，往回就从头来。中途要等数据的，等好了再往下走 */
      async demo(t, fps = 60) {
        if (!show || t < show.t - 1e-6) {
          kit.hint('');
          rewind();
          kit.time = 0;
          kit.sound.fresh();
          show = { t: 0 };
        }
        while (show.t < t - 1e-6) {
          const p = play.waiting?.();
          if (p) await p;
          step(1 / fps);
        }
        play.paint();
        return show.t;
      },
      rest() {
        show = null;
        rewind();
        play.paint();
      },
      state: () => play.state?.() ?? {},
      sounds: (seconds) => kit.sound.wav(seconds ?? play.demo.seconds),
      snap: kit.snap,
      /** 实测能跑多少帧：真的跑 ms 毫秒，按每帧画了多久算。电池快没电时浏览器自己会减到 30 帧，不能怪画。
          每帧读回一个像素：gl.finish() 在 Chrome 里不等显卡画完，量出来永远是 60 */
      async fps(ms = 2000) {
        let n = 0;
        let worst = 0;
        let busy = 0;
        const one = new Uint8Array(4);
        const t0 = performance.now();
        let prev = t0;
        show ||= { t: 0 };
        while (performance.now() - t0 < ms) {
          await new Promise(requestAnimationFrame);
          const now = performance.now();
          step(Math.min(1 / 30, (now - prev) / 1000));
          play.paint();
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one);
          busy += performance.now() - now;
          worst = Math.max(worst, now - prev);
          prev = now;
          n++;
        }
        return { fps: Math.min(60, (n * 1000) / busy), seen: (n * 1000) / (performance.now() - t0), worst };
      },
    };
    play.paint();
    kit.say('');
    cv.classList.add('on');
    document.body.classList.add('on');
    if (!kit.still) requestAnimationFrame(loop);
    if (query.has('demo') && !kit.still) show = { t: 0 };
    kit.tell('ready');
  } catch (e) {
    fail(e);
  }
  globalThis.codimgBusy--;
  root();
};
