/* codimg 分层场景：把分好层的画放进一个容器，带视差、飘动、流动、光影。除了画面数据不需要任何图片。
   容器要有自己的宽高；页面的标题、按钮叠在上面即可，不会挡住点击和滚动。
   返回 { canvas, state, set({ still, lights, grain }), show({ x, y, t, look }), remove() } */
async function codimgScene(
  el,
  { art: DATA, layers: LAYERS, spec, still = false, lights = true, grain = true, paused = false, fade = true, alt = '' },
) {
  const LAY = spec.layers,
    N = LAY.length;
  const { art, raster } = await codimgPool(DATA, await codimgInflate(LAYERS));
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  const cv = document.createElement('canvas');
  cv.setAttribute('role', 'img');
  cv.setAttribute('aria-label', alt);
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
  cv.style.cssText = `position:absolute;inset:0;width:100%;height:100%;pointer-events:none;${fade && !calm ? 'opacity:0;transition:opacity .6s' : ''}`;
  el.prepend(cv);
  const gl = cv.getContext('webgl', { antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: true });
  if (!gl) {
    // 没有 WebGL 的浏览器：退回静止的整张画
    const k = Math.min(2, Math.max(el.clientWidth / art.w, el.clientHeight / art.h) * Math.min(2, devicePixelRatio || 1));
    cv.width = Math.round(art.w * k);
    cv.height = Math.round(art.h * k);
    const g = cv.getContext('2d');
    await raster(k, 0, 0, cv.width, cv.height, (d, y) => g.putImageData(d, 0, y));
    cv.style.objectFit = spec.fit === 'cover' ? 'cover' : 'contain';
    cv.style.opacity = 1;
    return { canvas: cv, state: {}, set() {}, show() {}, remove: () => cv.remove() };
  }

  const VS = `attribute vec2 uv, bend; varying vec2 v; uniform vec2 size, cam, fit, dep, span, drift; uniform vec2 shift; uniform float t, zoom; varying float z;
    void main(){ v = uv; vec2 p = uv * size; float d = mix(dep.x, dep.y, clamp((uv.y - span.x) / max(1e-3, span.y - span.x), 0., 1.)); z = d;
      p += cam * (1. - d) + drift * sin(t * .13) ;
      p.x += bend.x * (.7 * sin(t * 1.1 + uv.y * 5. + bend.y) + .3 * sin(t * 1.9 + uv.x * 9. + bend.y)); p.y += bend.x * .25 * sin(t * 1.4 + uv.x * 7. + bend.y);
      vec2 c = (p / size - .5) * zoom * fit * 2.; gl_Position = vec4(c.x + shift.x, shift.y - c.y, 0., 1.); }`;
  /* 取这一层的颜色。ripple = 水波；flow = 沿一个方向（w 为 1）或从消失点散开（w 为 2）流动：两份错开半拍的画面来回淡入淡出，看起来就一直往前走。剪影不动 */
  const PICK = `uniform vec4 flow; uniform float phase, ripple;
    vec4 still(vec2 u, vec4 c){ vec4 a = texture2D(tex, u); return a.a > .98 && u == clamp(u, 0., 1.) ? a : vec4(c.rgb / c.a, 1.); }
    vec4 pick(vec2 u){ vec4 c = texture2D(tex, u); if (c.a < .004) return c;
      if (ripple > 0.) { vec2 p = u * size; float a = 1.15 - z; vec2 o = ripple * a * vec2(sin(p.y * .13 / a + phase * 1.7 + 1.5 * sin(p.x * .011 / a + phase * .6)), .3 * sin(p.x * .03 / a + phase * 1.3 + p.y * .07)); c = vec4(still(u + o / size, c).rgb * c.a, c.a); }
      if (flow.w > .5) { vec2 p = u * size, d = (flow.w > 1.5 ? p - flow.xy : flow.xy) * flow.z; float a = fract(phase), b = fract(phase + .5);
        c = vec4(mix(still((p - d * b) / size, c).rgb, still((p - d * a) / size, c).rgb, 1. - abs(2. * a - 1.)) * c.a, c.a); }
      return c; }`;
  const FS = `precision highp float; varying vec2 v; varying float z; uniform sampler2D tex; uniform vec2 size; uniform vec4 tag; ${PICK}
    void main(){ vec4 c = pick(clamp(v, 0., 1.)); gl_FragColor = tag.a > 0. ? vec4(tag.rgb, 1.) * step(.5, c.a) : c; }`;
  const PV = `attribute vec4 a; varying float o; uniform vec2 cam, fit, size, shift; uniform float t, zoom, px; void main(){ float d = a.z; vec2 p = fract(vec2(a.x + t * .0055 * (1.4 - d) + .01 * sin(t * .4 + a.w * 40.), a.y - t * .003 * (.3 + a.w) + .012 * sin(t * .31 + a.w * 90.))); p = p * 1.1 - .05; p += cam * (1. - d) / size; vec2 c = (p - .5) * zoom * fit * 2.; gl_Position = vec4(c.x + shift.x, shift.y - c.y, 0., 1.); gl_PointSize = px * mix(3.4, 1.1, d) * (.6 + a.w); o = (.35 + .65 * a.w) * (.6 + .4 * sin(t * (.5 + a.w) + a.w * 60.)); }`;
  const PF = `precision mediump float; varying float o; uniform vec4 tint; void main(){ float r = length(gl_PointCoord - .5) * 2.; float a = o * tint.a * smoothstep(1., .15, r); gl_FragColor = vec4(tint.rgb * a, a); }`;
  const program = (vs, fs) => {
    const p = gl.createProgram();
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    return new Proxy({ p }, { get: (o, k) => (k in o ? o[k] : (o[k] = gl.getUniformLocation(p, k))) });
  };
  const quad = program(VS, FS),
    dust = program(PV, PF);

  /* ---- 光影和空气（JSON 里写了 look 才有）：空气透视、受光背光、边缘光、贴地的雾、光柱、泛光、调色。strength = 0 时画面和原图一致 ---- */
  const LK = spec.look;
  const NOISE = `float h1(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float ns(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h1(i), h1(i + vec2(1, 0)), f.x), mix(h1(i + vec2(0, 1)), h1(i + 1.), f.x), f.y); }
    float fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 4; i++) { s += a * ns(p); p = p * 2.03 + 17.1; a *= .5; } return s; }`;
  /* 每一层：soft.r = 剪影稍微模糊，soft.g = 剪影大幅模糊（它的坡度当成表面朝向），soft.b = 边上混进来的背景碎块要不要留 */
  const LIT = `precision highp float; varying vec2 v; varying float z; uniform sampler2D tex, soft; uniform vec2 size, sun; uniform vec3 hue, air; uniform vec4 amt; uniform float k, low; ${PICK}
    void main(){ vec2 u = clamp(v, 0., 1.); vec4 c = pick(u), s = texture2D(soft, u); c *= mix(1., s.b, k); vec3 p = c.rgb / max(c.a, 1e-3), q = p;
      float y = dot(p, vec3(.299, .587, .114)); vec2 L = normalize(sun - u * size + 1e-3), e = .012 * size.x / size;
      vec2 g = vec2(texture2D(soft, u + vec2(e.x, 0.)).g - texture2D(soft, u - vec2(e.x, 0.)).g, texture2D(soft, u + vec2(0., e.y)).g - texture2D(soft, u - vec2(0., e.y)).g);
      float f = dot(-g, L) * 3.2, day = smoothstep(.04, .75, f), dusk = smoothstep(.04, .75, -f);
      q *= mix(vec3(1.), mix(vec3(.62, .66, .74), air, .12), dusk * amt.z); q *= 1. + .4 * hue * day * amt.z;
      float rim = smoothstep(.35, .8, s.r) * (1. - smoothstep(.45, .95, texture2D(soft, u + L * .0045 * size.x / size).r)) * smoothstep(.0, .35, f);
      q += hue * rim * amt.y * (.08 + .75 * y);
      float haze = amt.x * smoothstep(.12, .95, z) * mix(.55, 1.2, smoothstep(low - .55, low, u.y)); q = mix(q, air, clamp(haze, 0., .9));
      gl_FragColor = vec4(mix(p, q, k) * c.a, c.a); }`;
  /* 贴地的雾（mode 0）和光柱（mode 1） */
  const AIR = `precision highp float; varying vec2 v; uniform vec2 size, sun, band; uniform vec3 tone; uniform float t, k, mode; ${NOISE}
    void main(){ vec2 p = v * size; if (mode < .5) { float a = exp(-pow((p.y - band.x) / band.y, 2.)); vec2 q = vec2(p.x / size.y * 2.6 - t * .035, p.y / size.y * 8.); a *= smoothstep(.22, .72, fbm(q + 1.3 * fbm(q * 1.6 + t * .02))) * k; gl_FragColor = vec4(tone * a, a); return; }
      vec2 d = p - sun; float r = length(d) / size.x, a = atan(d.y, d.x); float n = .6 * ns(vec2(a * 9. + t * .03, 3.)) + .4 * ns(vec2(a * 23. - t * .05, 8.));
      gl_FragColor = vec4(tone * k * (band.x * smoothstep(.45, .85, n) * smoothstep(0., .3, r) * exp(-r * 1.5) + .34 * exp(-r * r * 5.)), 0.); }`;
  /* 投影：把某一层的剪影从脚下放倒，沿 dir 铺在地面上，越远越虚越淡 */
  const CAST = `precision highp float; varying vec2 v; uniform sampler2D tex, under, shape; uniform vec2 size, foot, dir; uniform vec3 tone; uniform float k, high;
    void main(){ vec2 u = clamp(v, 0., 1.), p = u * size; float ground = max(texture2D(tex, u).a, texture2D(under, u).a), b = (p.y - foot.y) / dir.y, s = 0.;
      if (b > -1. && b < high) for (int i = 0; i < 12; i++) { float f = float(i), a = f * 2.39996, d = sqrt((f + .5) / 12.) * (.8 + b * .035); s += texture2D(shape, (vec2(p.x - b * dir.x, foot.y - b) + d * vec2(cos(a), sin(a))) / size).a; }
      gl_FragColor = vec4(mix(vec3(1.), tone, ground * k * s / 12. * (1. - .55 * smoothstep(0., high, b))), 1.); }`;
  /* 颗粒贴在镜头前的底片上：所有层叠好以后再加，不跟着物体跑。它每秒换几次位置，看起来才像在放映，扫描线不动。
     spec.grain：false 不要；数字 = 强弱的倍数；{ amount, fps } 再加每秒换几次，0 = 不动 */
  const own = spec.grain ?? 1,
    film = art.grain && own !== false && own !== 0 && { amount: own.amount ?? (own > 0 ? +own : 1), fps: own.fps ?? 12, side: 1024, at: '' };
  const GRAIN = film
    ? `uniform sampler2D speck, rows, tone; uniform vec4 roll; vec3 grain(vec3 c){ vec2 p = vec2(gl_FragCoord.x, roll.w - gl_FragCoord.y);
      vec3 d = texture2D(speck, mod(p + roll.xy, ${film.side}.) / ${film.side}.).rgb * 7.96875 - 3.984375, w = vec3(.299, .587, .114);
      float r = texture2D(rows, vec2(.5, p.y / roll.w)).r * 7.96875 - 3.984375, l = dot(c, w) + .00196;
      vec3 a = texture2D(tone, vec2(l, .5)).rgb, b = texture2D(tone, vec2(l + (a.r * dot(d, w) + a.g * r) * .125 * roll.z, .5)).rgb;
      return c + ((b.r * d + b.g * r) * .25 - (a.b - .5) * .03125 * roll.z) * roll.z; }`
    : 'vec3 grain(vec3 c){ return c; }';
  const PASS = `attribute vec2 uv; varying vec2 v; void main(){ v = uv; gl_Position = vec4(uv * 2. - 1., 0., 1.); }`;
  const BLUR = `precision highp float; varying vec2 v; uniform sampler2D tex; uniform vec2 dir; uniform float cut; void main(){ vec3 s = vec3(0.); float w = 0.; for (int i = -6; i <= 6; i++) { float f = float(i), g = exp(-f * f / 14.); vec3 c = texture2D(tex, v + dir * f).rgb; s += (cut > 0. ? max(c - cut, 0.) / (1. - cut) : c) * g; w += g; } gl_FragColor = vec4(s / w, 1.); }`;
  const POST = `precision highp float; varying vec2 v; uniform sampler2D tex, glow; uniform vec3 hue, air; uniform vec4 amt; uniform vec2 view; uniform float t, k; ${NOISE} ${GRAIN}
    void main(){ vec3 c = texture2D(tex, v).rgb, o = c; vec3 b = texture2D(glow, v).rgb * amt.x; c += b * (1. - c); float y = dot(c, vec3(.299, .587, .114));
      c = mix(c, c * c * (3. - 2. * c), amt.y); c *= mix(mix(vec3(1.), .55 + .6 * air, .1), mix(vec3(1.), hue, .16), smoothstep(.15, .8, y));
      vec2 q = v - .5; c *= 1. - amt.z * smoothstep(.12, .62, dot(q, q) * 1.35); c += (h1(floor(v * view) + fract(floor(t * 12.) * .137) * 91.) - .5) * amt.w; gl_FragColor = vec4(grain(mix(o, clamp(c, 0., 1.), k)), 1.); }`;
  const fx = (LK || film) && { soft: [], fbo: [] };
  if (LK)
    Object.assign(fx, {
      lit: program(VS, LIT),
      air: program(VS, AIR),
      cast: program(VS, CAST),
      blur: program(PASS, BLUR),
      post: program(PASS, POST),
    });
  if (film)
    fx.film = program(
      PASS,
      `precision highp float; varying vec2 v; uniform sampler2D tex; ${GRAIN} void main(){ gl_FragColor = vec4(grain(texture2D(tex, v).rgb), 1.); }`,
    );
  // 网格略大于画面：层移动后边上也不会露空，超出部分取边缘颜色
  const G = 40,
    M = 0.06,
    grid = [],
    at = (i, j) => [-M + ((1 + 2 * M) * i) / G, -M + ((1 + 2 * M) * j) / G];
  for (let j = 0; j < G; j++)
    for (let i = 0; i < G; i++) grid.push(...at(i, j), ...at(i + 1, j), ...at(i, j + 1), ...at(i + 1, j), ...at(i + 1, j + 1), ...at(i, j + 1));
  const buffer = (data) => {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      return b;
    },
    gridBuf = buffer(grid);
  let seed = 9;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647,
    dustN = spec.dust ? (spec.dust.count ?? 90) : 0,
    dustBuf = buffer(Array.from({ length: dustN }, () => [rnd(), rnd(), rnd() ** 0.7, rnd()]).flat());
  const texture = (src, w, h) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    if (src instanceof Uint8ClampedArray) src = new ImageData(src, w, h);
    if (src) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, x] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ])
      gl.texParameteri(gl.TEXTURE_2D, k, x);
    return t;
  };

  async function layerPixels(l, k) {
    const w = Math.round(art.w * k),
      h = Math.round(art.h * k),
      out = new Uint8ClampedArray(w * h * 4);
    await raster(k, 0, 0, w, h, (d, y) => out.set(d.data, y * w * 4), l);
    return { w, h, px: out };
  }

  /* 遮挡补全：近处物体背后的画面原图里没有，用每层自己边缘的颜色向里扩散（推拉金字塔），视差时才不会露出空洞 */
  function underfill(low) {
    const { w, h } = low[0],
      n = w * h,
      owner = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      let b = 0,
        m = -1;
      for (let l = 0; l < N; l++) {
        const a = low[l].px[i * 4 + 3];
        if (a > m) {
          m = a;
          b = l;
        }
      }
      owner[i] = b;
    }
    return LAY.map((_, l) => {
      if (l === N - 1) return null;
      // 被更近的层挡住的像素，归给离它最近的可见层：两遍距离传播
      const who = new Int16Array(n),
        d = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const hid = owner[i] > l;
        who[i] = hid ? -1 : owner[i];
        d[i] = hid ? 1e6 : 0;
      }
      const relax = (i, j, c) => {
        if (d[j] + c < d[i]) {
          d[i] = d[j] + c;
          who[i] = who[j];
        }
      };
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (x) relax(i, i - 1, 1);
          if (y) relax(i, i - w, 1);
          if (x && y) relax(i, i - w - 1, 1.41);
          if (y && x < w - 1) relax(i, i - w + 1, 1.41);
        }
      for (let y = h - 1; y >= 0; y--)
        for (let x = w - 1; x >= 0; x--) {
          const i = y * w + x;
          if (x < w - 1) relax(i, i + 1, 1);
          if (y < h - 1) relax(i, i + w, 1);
          if (x < w - 1 && y < h - 1) relax(i, i + w + 1, 1.41);
          if (x && y < h - 1) relax(i, i + w - 1, 1.41);
        }
      const mask = new Uint8Array(n);
      for (let i = 0; i < n; i++) mask[i] = owner[i] > l && (l === 0 || who[i] === l) ? 1 : 0;
      for (let r = 0; r < 2; r++) {
        const c = mask.slice();
        for (let y = 1; y < h - 1; y++)
          for (let x = 1; x < w - 1; x++) {
            const i = y * w + x;
            if (!c[i] && owner[i] === l && (c[i - 1] || c[i + 1] || c[i - w] || c[i + w])) mask[i] = 1;
          }
      }
      // 推：逐级缩小，只累计本层像素；拉：逐级放大，把空处填上
      let lv = { w, h, c: new Float32Array(n * 4) };
      for (let i = 0; i < n; i++) {
        const a = owner[i] === l && low[l].px[i * 4 + 3] > 250 ? 1 : 0;
        for (let k = 0; k < 3; k++) lv.c[i * 4 + k] = low[l].px[i * 4 + k] * a;
        lv.c[i * 4 + 3] = a;
      }
      const pyr = [lv];
      while (lv.w > 1 || lv.h > 1) {
        const W = Math.max(1, (lv.w + 1) >> 1),
          H = Math.max(1, (lv.h + 1) >> 1),
          c = new Float32Array(W * H * 4);
        for (let y = 0; y < lv.h; y++)
          for (let x = 0; x < lv.w; x++) {
            const o = (y * lv.w + x) * 4,
              q = ((y >> 1) * W + (x >> 1)) * 4;
            for (let k = 0; k < 4; k++) c[q + k] += lv.c[o + k];
          }
        for (let i = 0; i < W * H; i++) {
          const a = c[i * 4 + 3];
          if (a > 1) for (let k = 0; k < 4; k++) c[i * 4 + k] /= a;
        }
        lv = { w: W, h: H, c };
        pyr.push(lv);
      }
      for (let z = pyr.length - 2; z >= 0; z--) {
        const f = pyr[z],
          g = pyr[z + 1];
        for (let y = 0; y < f.h; y++)
          for (let x = 0; x < f.w; x++) {
            const o = (y * f.w + x) * 4,
              a = f.c[o + 3];
            if (a >= 1) continue;
            const u = Math.max(0, Math.min(g.w - 1, (x - 0.5) / 2)),
              v = Math.max(0, Math.min(g.h - 1, (y - 0.5) / 2)),
              x0 = u | 0,
              y0 = v | 0,
              x1 = Math.min(g.w - 1, x0 + 1),
              y1 = Math.min(g.h - 1, y0 + 1),
              fx = u - x0,
              fy = v - y0;
            let s = [0, 0, 0, 0];
            for (const [X, Y, t] of [
              [x0, y0, (1 - fx) * (1 - fy)],
              [x1, y0, fx * (1 - fy)],
              [x0, y1, (1 - fx) * fy],
              [x1, y1, fx * fy],
            ])
              for (let k = 0; k < 4; k++) s[k] += g.c[(Y * g.w + X) * 4 + k] * t;
            for (let k = 0; k < 4; k++) f.c[o + k] += s[k] * (1 - a);
          }
      }
      const px = new Uint8ClampedArray(n * 4),
        c = pyr[0].c;
      for (let i = 0; i < n; i++)
        if (mask[i]) {
          const a = c[i * 4 + 3] || 1;
          for (let k = 0; k < 3; k++) px[i * 4 + k] = c[i * 4 + k] / a;
          px[i * 4 + 3] = 255;
        }
      return { w, h, px };
    });
  }

  const lowK = Math.min(1, 1400 / Math.max(art.w, art.h)),
    low = [];
  for (let l = 0; l < N; l++) low.push(await layerPixels(l, lowK));
  const under = underfill(low);
  const fills = under.map((f) => f && texture(f.px, f.w, f.h));
  const look = LK && prepare(low, under);
  const mesh = LAY.map((l, i) => l.sway && bends([].concat(l.sway), low[i]));
  low.length = 0;

  /* 摆动 = 把这一层的网格推弯，不切开，所以不会裂。离 pin 越远推得越多，最远处正好是 amount 像素；写了 area 就只推圈里的，到圈边逐渐减到 0 */
  function bends(list, pic) {
    const items = list.map((s, k) => {
      const area = s.area && s.area.map((p) => p.map(([x, y]) => [x, y]));
      let spots = area?.flat();
      if (!spots) {
        let [x0, y0, x1, y1] = [1e9, 1e9, 0, 0];
        for (let i = 0; i < pic.w * pic.h; i++)
          if (pic.px[i * 4 + 3] > 127) {
            x0 = Math.min(x0, i % pic.w);
            x1 = Math.max(x1, i % pic.w);
            y0 = Math.min(y0, (i / pic.w) | 0);
            y1 = Math.max(y1, (i / pic.w) | 0);
          }
        const q = art.w / pic.w;
        spots = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map((p) => p.map((v) => v * q)); // prettier-ignore
      }
      const pin = s.pin || [art.w / 2, art.h];
      const reach = Math.max(1, ...spots.map(([x, y]) => Math.hypot(x - pin[0], y - pin[1])));
      const side = (i) => Math.max(...spots.map((p) => p[i])) - Math.min(...spots.map((p) => p[i]));
      return { area, pin, reach, amount: s.amount ?? 4, soft: s.soft ?? Math.max(8, 0.3 * Math.min(side(0), side(1))), lag: k * 0.6 };
    });
    // 点到多边形边的距离：圈里为正
    const inside = (area, x, y) => {
      let far = 1e9;
      let odd = false;
      for (const p of area)
        p.forEach(([ax, ay], i) => {
          const [bx, by] = p[(i + 1) % p.length];
          const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
          far = Math.min(far, Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)));
          if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd;
        });
      return odd ? far : -far;
    };
    const F = 96;
    const at = (i, j) => {
      const u = -M + ((1 + 2 * M) * i) / F;
      const v = -M + ((1 + 2 * M) * j) / F;
      let push = 0;
      let lag = 0;
      for (const s of items) {
        const e = s.area ? Math.max(0, Math.min(1, inside(s.area, u * art.w, v * art.h) / s.soft)) : 1;
        const a = s.amount * e * e * (3 - 2 * e) * Math.min(1.2, Math.hypot(u * art.w - s.pin[0], v * art.h - s.pin[1]) / s.reach);
        lag = push + a ? (lag * push + s.lag * a) / (push + a) : 0;
        push += a;
      }
      return [u, v, push, lag];
    };
    const spot = Array.from({ length: (F + 1) ** 2 }, (_, k) => at(k % (F + 1), Math.floor(k / (F + 1))));
    const out = [];
    for (let j = 0; j < F; j++)
      for (let i = 0; i < F; i++) {
        const [a, b, c, d] = [0, 1, F + 1, F + 2].map((o) => spot[j * (F + 1) + i + o]);
        out.push(...a, ...b, ...c, ...b, ...d, ...c);
      }
    return { buf: buffer(out), n: out.length / 4 };
  }

  function prepare(low, under) {
    const { w, h } = low[0];
    const n = w * h;
    const box = (src, r) => {
      // 三遍方框模糊 ≈ 高斯；边上当作向外延伸
      let a = src;
      for (let k = 0; k < 6; k++) {
        const b = new Float32Array(n);
        const [len, rows, dx, dy] = k % 2 ? [h, w, w, 1] : [w, h, 1, w];
        for (let j = 0; j < rows; j++) {
          const at = (i) => a[j * dy + Math.max(0, Math.min(len - 1, i)) * dx];
          let s = 0;
          for (let i = -r; i <= r; i++) s += at(i);
          for (let i = 0; i < len; i++) {
            b[j * dy + i * dx] = s / (2 * r + 1);
            s += at(i + r + 1) - at(i - r);
          }
        }
        a = b;
      }
      return a;
    };
    const beneath = new Float32Array(n * 3); // 从远到近叠起来，到这一层之前的样子
    const over = (px) => {
      for (let i = 0; i < n; i++) {
        const a = px[i * 4 + 3] / 255;
        if (a) for (let k = 0; k < 3; k++) beneath[i * 3 + k] += (px[i * 4 + k] - beneath[i * 3 + k]) * a;
      }
    };
    for (let l = 0; l < N; l++) {
      // 剪影按「这一层和它前面的所有层」算：被前面挡住的地方不算边缘
      const solid = new Float32Array(n);
      for (let m = l; m < N; m++) for (let i = 0; i < n; i++) solid[i] = Math.max(solid[i], low[m].px[i * 4 + 3] / 255);
      const near = box(solid, Math.max(1, Math.round(w * 0.0016)));
      const wide = box(solid, Math.max(2, Math.round(w * 0.02)));
      const px = new Uint8ClampedArray(n * 4);
      const own = low[l].px;
      // 剪影边上、颜色和底下一样的像素，其实是背景：静止时看不出来，光影一变就成了亮边。从边上往里，只要颜色还和底下一样就一路算作背景
      const keep = new Float32Array(n).fill(1);
      const todo = [];
      const same = (i) => {
        let d = 0;
        for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(own[i * 4 + k] - beneath[i * 3 + k]));
        return d;
      };
      for (let i = 0; l && i < n; i++) {
        if (!own[i * 4 + 3] || near[i] >= 0.985) continue;
        const d = same(i);
        keep[i] = Math.max(0, Math.min(1, (d - 14) / 26));
        if (d < 9) todo.push(i);
      }
      while (todo.length) {
        const i = todo.pop();
        for (const j of [i % w ? i - 1 : i, (i + 1) % w ? i + 1 : i, i - w, i + w]) {
          if (j < 0 || j >= n || keep[j] < 1 || !own[j * 4 + 3] || same(j) >= 9) continue;
          keep[j] = 0;
          todo.push(j);
        }
      }
      for (let i = 0; i < n; i++) {
        px[i * 4] = near[i] * 255;
        px[i * 4 + 1] = wide[i] * 255;
        px[i * 4 + 2] = keep[i] * 255;
        px[i * 4 + 3] = 255;
      }
      fx.soft.push(texture(px, w, h));
      if (under[l]) over(under[l].px);
      over(own);
    }
    // 空气的颜色 = 最远那层靠下部分的平均；光的颜色 = 画面最亮处的色相，掺一半白
    const rows = new Float64Array(h);
    for (let i = 0; i < n; i++) if (low[0].px[i * 4 + 3] > 250) rows[(i / w) | 0]++;
    let left = rows.reduce((s, v) => s + v, 0) * 0.3;
    let from = h - 1;
    while (from > 0 && left > 0) left -= rows[from--];
    const mean = (ok) => {
      const c = [0, 0, 0, 0];
      for (let l = 0; l < N; l++) for (let i = 0; i < n; i += 3) {
        const p = low[l].px;
        if (p[i * 4 + 3] > 250 && ok(l, i, p)) {
          for (let k = 0; k < 3; k++) c[k] += p[i * 4 + k];
          c[3]++;
        }
      }
      return c.slice(0, 3).map((v) => v / (c[3] || 1) / 255);
    }; // prettier-ignore
    const light = (p, i) => p[i * 4] * 0.299 + p[i * 4 + 1] * 0.587 + p[i * 4 + 2] * 0.114;
    const hist = new Float64Array(256);
    mean((l, i, p) => (hist[light(p, i) | 0]++, false));
    let top = 255;
    let share = hist.reduce((s, v) => s + v, 0) * 0.04;
    while (top > 1 && share > 0) share -= hist[top--];
    const hot = mean((l, i, p) => light(p, i) >= top);
    const max = Math.max(...hot, 0.01);
    const ground = LAY.findIndex((l) => Array.isArray(l.depth));
    const back = LAY.reduce((s, l, i) => (i && [].concat(l.depth ?? 1 - i / Math.max(1, N - 1))[0] >= 0.5 ? i : s), 0);
    const mist = LK.mist === 0 ? null : { amount: 0.5, ...(typeof LK.mist === 'object' ? LK.mist : LK.mist ? { amount: LK.mist } : {}) };
    const y0 = mist?.y ?? (ground > 0 ? LAY[ground].span[0] * art.h + art.h * 0.1 : null);
    const sun = LK.light || [art.w * 0.2, -art.h * 0.25];
    return {
      sun,
      inside: sun[0] > 0 && sun[1] > 0 && sun[0] < art.w && sun[1] < art.h,
      air: LK.hazeRGB?.map((v) => v / 255) || mean((l, i) => l === 0 && ((i / w) | 0) >= from),
      hue: LK.lightRGB?.map((v) => v / 255) || hot.map((v) => 0.5 + (0.5 * v) / max),
      low: y0 === null ? 0.8 : y0 / art.h,
      mist: mist && y0 !== null ? { ...mist, y: y0, height: mist.height ?? art.h * 0.06 } : null,
      ground,
      after: Math.max(ground, back), // 雾和光柱画在这一层后面、更近的层前面
    };
  }

  let W = 1,
    H = 1,
    tex = [],
    texK = 0,
    fit = [1, 1],
    shift = [0, 0],
    busy = null,
    wantK = 0;
  async function load(k) {
    wantK = k;
    if (busy) return busy;
    busy = (async () => {
      while (Math.abs(wantK - texK) >= 0.01) {
        const k = wantK; // 画的途中窗口又变了，就再画一遍
        const next = [];
        for (let l = 0; l < N; l++) {
          const p = await layerPixels(l, k);
          next.push(texture(p.px, p.w, p.h));
        }
        tex.forEach((t) => gl.deleteTexture(t));
        tex = next;
        texK = k;
      }
      busy = null;
    })();
    return busy;
  }
  const target = () => {
    const dpr = Math.min(2, devicePixelRatio || 1);
    W = Math.max(1, Math.round(el.clientWidth * dpr));
    H = Math.max(1, Math.round(el.clientHeight * dpr));
    cv.width = W;
    cv.height = H;
    const cover = spec.fit === 'cover',
      k = Math[cover ? 'max' : 'min'](W / art.w, H / art.h);
    fit = [(art.w * k) / W, (art.h * k) / H];
    const lim = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    return Math.min(
      el.clientWidth && el.clientHeight ? k : 0.5,
      lim / Math.max(art.w, art.h),
      Math.sqrt((matchMedia('(pointer:coarse)').matches ? 2e6 : 4e6) / (art.w * art.h)),
    );
  };

  /* 颗粒的底片：一张随机的颗粒、一条扫描线、一张「多亮的地方加多少」。都是按公式现算的，画布大小变了就重算 */
  function develop() {
    if (!film) return;
    const g = art.grain,
      k = (fit[0] * W) / art.w,
      oy = (H - fit[1] * H - shift[1] * H) / 2,
      at = [k, oy, H].map((v) => v.toFixed(3)).join();
    if (film.at === at) return;
    film.at = at;
    for (const t of film.tex || []) gl.deleteTexture(t);
    const pack = (n, f) => {
      const px = new Uint8ClampedArray(n * 4);
      for (let i = 0; i < n; i++) {
        const v = f(i);
        for (let c = 0; c < 3; c++) px[i * 4 + c] = v[c];
        px[i * 4 + 3] = 255;
      }
      return px;
    };
    const { n, dot, dim } = codimgGrain(g, k, 0, 0, film.side, 0, film.side, film.side);
    const { row } = codimgGrain(g, k, 0, oy, 1, 0, H);
    const [a, b] = [codimgTone(g), g.lines ? codimgTone(g.lines) : new Float32Array(256)];
    const lift = codimgLift(a, b, dim);
    const mid = (v) => 127.5 + v * 32;
    film.tex = [
      texture(
        pack(film.side ** 2, n > 1 ? (i) => [mid(dot[i * 3]), mid(dot[i * 3 + 1]), mid(dot[i * 3 + 2])] : (i) => Array(3).fill(mid(dot[i]))),
        film.side,
        film.side,
      ),
      texture(
        pack(H, (i) => Array(3).fill(mid(row[i]))),
        1,
        H,
      ),
      texture(
        pack(256, (i) => [a[i] * 4, b[i] * 4, mid(lift[i])]),
        256,
        1,
      ),
    ];
  }

  /* 离屏画面：0 = 整帧，1、2 = 四分之一大小，做泛光 */
  function frames() {
    for (const f of fx.fbo) {
      gl.deleteFramebuffer(f.f);
      gl.deleteTexture(f.t);
    }
    fx.fbo = (LK ? [1, 4, 4] : [1]).map((d) => {
      const [w, h] = [Math.max(1, Math.round(W / d)), Math.max(1, Math.round(H / d))];
      const t = texture(null, w, h);
      const f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      return { f, t, w, h };
    });
    fx.size = W + 'x' + H;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  const passBuf = fx && buffer([0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1]);

  const span = spec.move ?? 0.014; // 镜头最大位移，占画面宽度的比例
  const move = span * art.w;
  const roam = 1 + 2.1 * Math.max(span, (0.55 * move) / art.h); // 活动时略微放大，边缘不露馅；定格时恰好 1:1
  const pose = { x: 0, y: 0, zoom: 1 };
  let motes = true; // 自检用：微尘到处飘，看「哪里在动」时先关掉
  let bare = false; // 自检用：不画微尘、水波、流动和颗粒，只留位移和摆动
  let clear = false; // 自检用：不画颗粒
  let tags = false; // 自检用：不画颜色，只标出每个像素是第几层（红 = 层号 × 8）、是不是补的底色（绿）
  const hand = { x: 0, y: 0, time: -9 };
  // 铺满时画面要裁掉一部分，尽量让这一点留在中间。可以横屏、竖屏各给一个：{ wide: [x, y], tall: [x, y] }
  const focus = () => {
    const f = spec.focus;
    const p = !f || f.length ? f : W < H ? f.tall || f.wide : f.wide || f.tall;
    return p ? [p[0] / art.w, p[1] / art.h] : [0.5, 0.5];
  };

  const aim = () => {
    const mid = focus();
    shift = [0, 1].map((k) => {
      const room = Math.max(0, fit[k] * (pose.zoom - (roam - 1)) - 1);
      return Math.max(-room, Math.min(room, (0.5 - mid[k]) * 2 * fit[k] * pose.zoom)) * (k ? -1 : 1);
    });
  };

  /* 画一帧。live=false 时关掉一切动态；strength = 光影的强度，两者都为零时画面与原图逐像素对应 */
  function paint(time, live, strength = 0) {
    const lit = LK && strength > 0.002 && !tags;
    const dusty = film && state.grain && !tags && !bare && !clear;
    if ((lit || dusty) && fx.size !== W + 'x' + H) frames();
    gl.bindFramebuffer(gl.FRAMEBUFFER, lit || dusty ? fx.fbo[0].f : null);
    gl.activeTexture(gl.TEXTURE0);
    gl.viewport(0, 0, W, H);
    gl.disable(gl.SCISSOR_TEST);
    const back = spec.back || [0, 0, 0];
    gl.clearColor(back[0] / 255, back[1] / 255, back[2] / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const w = Math.round(W * Math.min(1, fit[0]));
    const h = Math.round(H * Math.min(1, fit[1]));
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor((W - w) >> 1, (H - h) >> 1, w, h);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const cam = [pose.x * move, pose.y * move * 0.55];
    aim();
    const use = (prog, buf, name, size) => {
      gl.useProgram(prog.p);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      const loc = gl.getAttribLocation(prog.p, name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      gl.uniform2f(prog.size, art.w, art.h);
      gl.uniform2f(prog.cam, cam[0], cam[1]);
      gl.uniform2f(prog.fit, fit[0], fit[1]);
      gl.uniform2f(prog.shift, shift[0], shift[1]);
      gl.uniform1f(prog.zoom, pose.zoom);
      gl.uniform1f(prog.t, time);
    };
    const main = lit ? fx.lit : quad;
    // 这一层用哪张网格：会摆的层用自己的，其余用公共的平网格
    const net = (m) => {
      const uv = gl.getAttribLocation(main.p, 'uv');
      const bend = gl.getAttribLocation(main.p, 'bend');
      gl.bindBuffer(gl.ARRAY_BUFFER, m ? m.buf : gridBuf);
      gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, m ? 16 : 0, 0);
      if (m) {
        gl.enableVertexAttribArray(bend);
        gl.vertexAttribPointer(bend, 2, gl.FLOAT, false, 16, 8);
      } else {
        gl.disableVertexAttribArray(bend);
        gl.vertexAttrib2f(bend, 0, 0);
      }
      return m ? m.n : grid.length / 2;
    };
    const flat = (prog) => gl.vertexAttrib2f(gl.getAttribLocation(prog.p, 'bend'), 0, 0);
    const begin = () => {
      use(main, gridBuf, 'uv', 2);
      gl.uniform1i(main.tex, 0);
      if (!lit) return;
      gl.uniform1i(main.soft, 1);
      gl.uniform2f(main.sun, ...look.sun);
      gl.uniform3f(main.hue, ...look.hue);
      gl.uniform3f(main.air, ...look.air);
      gl.uniform1f(main.k, strength);
      gl.uniform1f(main.low, look.low);
    };
    const place = (prog, i) => {
      const l = LAY[i];
      const d = [].concat(l.depth ?? 1 - i / Math.max(1, N - 1));
      gl.uniform2f(prog.dep, d[0], d[1] ?? d[0]);
      gl.uniform2f(prog.span, l.span[0], l.span[1]);
    };
    begin();
    LAY.forEach((l, i) => {
      const count = net(live && mesh[i]);
      const r = (live && l.drift) || [0, 0];
      place(main, i);
      gl.uniform2f(main.drift, r[0], r[1] || 0);
      const run = live && !bare && l.flow;
      gl.uniform1f(main.ripple, live && !bare && l.ripple ? l.ripple : 0);
      if (run) {
        // 一趟走多远：太远会看出重影，太近像在抖。按画面宽度的 4% 左右定，时间跟着速度算
        const speed = Math.abs(run.speed ?? 60);
        const far = run.from ? art.w * 0.3 : Math.hypot(...run.dir) || 1;
        const lap = Math.max(0.7, Math.min(4, (0.04 * art.w) / speed));
        gl.uniform4f(main.flow, ...(run.from || run.dir), ((speed * lap) / far) * Math.sign(run.speed ?? 1), run.from ? 2 : 1);
        gl.uniform1f(main.phase, time / lap);
      } else {
        gl.uniform4f(main.flow, 0, 0, 0, 0);
        gl.uniform1f(main.phase, time);
      }
      if (lit) {
        const own = { haze: 0.28, rim: 0.5, shade: 0.35, ...LK, ...l.look };
        // 越远边缘光越弱；地面是一整片，不描边
        const far = [].concat(l.depth ?? 1 - i / Math.max(1, N - 1));
        if (i) gl.uniform4f(main.amt, own.haze, own.rim * (far.length > 1 ? 0.25 : 1 - 0.65 * far[0]), own.shade, 0);
        else gl.uniform4f(main.amt, 0, 0, 0, 0); // 最远那层就是天空，本身就是空气的颜色
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, fx.soft[i]);
        gl.activeTexture(gl.TEXTURE0);
      }
      for (const t of [fills[i], tex[i]])
        if (t) {
          if (!lit) gl.uniform4f(quad.tag, ((i + 1) * 8) / 255, t === fills[i] ? 1 : 0, 0, tags ? 1 : 0);
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.drawArrays(gl.TRIANGLES, 0, count);
        }
      net(); // 收好摆动用的网格，后面的投影、雾、泛光都用平的
      if (lit && i === look.ground) {
        const from = LAY.map((c, j) => [c.look?.shadow, j]).filter((c) => c[0]);
        if (from.length) {
          use(fx.cast, gridBuf, 'uv', 2);
          place(fx.cast, i);
          flat(fx.cast);
          gl.uniform2f(fx.cast.drift, 0, 0);
          gl.uniform1i(fx.cast.tex, 0);
          gl.uniform1i(fx.cast.under, 1);
          gl.uniform1i(fx.cast.shape, 2);
          gl.uniform3f(fx.cast.tone, ...look.air.map((v, k) => [0.3, 0.3, 0.38][k] + 0.18 * v));
          gl.blendFunc(gl.DST_COLOR, gl.ZERO);
          for (const [shade, j] of from) {
            const foot = shade.foot || shade;
            const away = Math.hypot(foot[0] - look.sun[0], foot[1] - look.sun[1]) || 1;
            const dir = shade.dir || [0, 1].map((k) => ((foot[k] - look.sun[k]) / away) * (shade.length ?? 0.6));
            if (Math.abs(dir[1]) < 0.12) dir[1] = dir[1] < 0 ? -0.12 : 0.12;
            gl.uniform2f(fx.cast.foot, ...foot);
            gl.uniform2f(fx.cast.dir, ...dir);
            gl.uniform1f(fx.cast.k, strength * (shade.amount ?? 0.6));
            gl.uniform1f(fx.cast.high, Math.max(1, foot[1] - LAY[j].span[0] * art.h));
            [tex[i], fills[i] || tex[i], tex[j]].forEach((t, k) => {
              gl.activeTexture(gl.TEXTURE0 + k);
              gl.bindTexture(gl.TEXTURE_2D, t);
            });
            gl.activeTexture(gl.TEXTURE0);
            gl.drawArrays(gl.TRIANGLES, 0, grid.length / 2);
          }
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          begin();
        }
      }
      if (!lit || i !== look.after) return;
      use(fx.air, gridBuf, 'uv', 2);
      place(fx.air, i);
      flat(fx.air);
      gl.uniform2f(fx.air.drift, 0, 0);
      gl.uniform2f(fx.air.sun, ...look.sun);
      if (look.mist) {
        gl.uniform1f(fx.air.mode, 0);
        gl.uniform2f(fx.air.band, look.mist.y, look.mist.height);
        gl.uniform3f(fx.air.tone, ...(look.mist.rgb?.map((v) => v / 255) || look.air.map((v, k) => Math.min(1, v * 0.45 + look.hue[k] * 0.55))));
        gl.uniform1f(fx.air.k, strength * look.mist.amount);
        gl.drawArrays(gl.TRIANGLES, 0, grid.length / 2);
      }
      gl.blendFunc(gl.ONE_MINUS_DST_COLOR, gl.ONE);
      gl.uniform1f(fx.air.mode, 1);
      gl.uniform2f(fx.air.band, look.inside ? 0.14 : 0.42, 0); // 光源在画面里时，光柱要淡，不然像一圈尖刺
      gl.uniform3f(fx.air.tone, ...look.hue);
      gl.uniform1f(fx.air.k, strength * (LK.rays ?? 0.35));
      gl.drawArrays(gl.TRIANGLES, 0, grid.length / 2);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      begin();
    });
    if (dustN && live && !bare && motes) {
      use(dust, dustBuf, 'a', 4);
      const c = spec.dust.rgb || [255, 240, 200];
      gl.uniform4f(dust.tint, c[0] / 255, c[1] / 255, c[2] / 255, spec.dust.opacity ?? 0.55);
      gl.uniform1f(dust.px, Math.max(1, (fit[1] * H) / 420));
      gl.drawArrays(gl.POINTS, 0, dustN);
    }
    if (!lit && !dusty) return;
    // 泛光：亮的地方缩小、模糊两遍再叠回来；最后统一调色、暗角、颗粒
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    const [full, a, b] = fx.fbo;
    const pass = (prog, from, to) => {
      gl.useProgram(prog.p);
      gl.bindBuffer(gl.ARRAY_BUFFER, passBuf);
      const loc = gl.getAttribLocation(prog.p, 'uv');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.f : null);
      gl.viewport(0, 0, to ? to.w : W, to ? to.h : H);
      gl.bindTexture(gl.TEXTURE_2D, from.t);
      gl.uniform1i(prog.tex, 0);
    };
    const reach = H / 816 / 4;
    if (lit) for (const [from, to, dx, dy, cut] of [[full, a, 1, 0, 0.72], [a, b, 0, 1, 0], [b, a, 2.4, 0, 0], [a, b, 0, 2.4, 0]]) {
      pass(fx.blur, from, to);
      gl.uniform2f(fx.blur.dir, (dx * reach * 1.6) / to.w, (dy * reach * 1.6) / to.h);
      gl.uniform1f(fx.blur.cut, cut);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    } // prettier-ignore
    const last = lit ? fx.post : fx.film;
    (dusty ? [lit && b.t, ...film.tex] : [b.t]).forEach((t, i) => {
      gl.activeTexture(gl.TEXTURE1 + i);
      if (t) gl.bindTexture(gl.TEXTURE_2D, t);
    });
    gl.activeTexture(gl.TEXTURE0);
    pass(last, full, null);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.SCISSOR_TEST);
    if (film) {
      gl.uniform1i(last.speck, 2);
      gl.uniform1i(last.rows, 3);
      gl.uniform1i(last.tone, 4);
      const tick = live && film.fps ? Math.floor(time * film.fps) : 0;
      gl.uniform4f(last.roll, (tick * 379) % film.side, (tick * 613) % film.side, dusty ? film.amount : 0, H);
    }
    if (lit) {
      gl.uniform1i(last.glow, 1);
      gl.uniform3f(last.hue, ...look.hue);
      gl.uniform3f(last.air, ...look.air);
      gl.uniform4f(last.amt, LK.bloom ?? 0.3, LK.contrast ?? 0.18, LK.vignette ?? 0.35, LK.grain ?? (film ? 0 : 0.03));
      gl.uniform2f(last.view, art.w, art.h);
      gl.uniform1f(last.t, time);
      gl.uniform1f(last.k, strength);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  const state = { still, lights, grain };
  let dirty = true;
  let timer = 0;
  let glow = 0;
  let raf = 0;
  let seen = true;
  let last = [0, false, 0];
  const draw = (...a) => paint(...(last = a));
  const run = () => {
    if (!raf && seen && !paused) raf = requestAnimationFrame(step);
  };
  const move1 = (e) => {
    const r = el.getBoundingClientRect();
    hand.x = Math.max(-1, Math.min(1, 1 - ((e.clientX - r.left) / r.width) * 2));
    hand.y = Math.max(-1, Math.min(1, 1 - ((e.clientY - r.top) / r.height) * 2));
    hand.time = performance.now() / 1000;
  };
  addEventListener('pointermove', move1, { passive: true });
  const watch = new ResizeObserver(() => {
    const k = target();
    if (tex.length) draw(...last); // 改尺寸会清空画布，马上补画一帧，免得闪
    clearTimeout(timer);
    timer = setTimeout(async () => {
      await load(k);
      develop();
      if (paused) draw(...last);
      dirty = true;
    }, 150);
  });
  // 滚出屏幕就停，不白费电
  const sight = new IntersectionObserver((v) => {
    seen = v[v.length - 1].isIntersecting;
    run();
  });
  function step(ms) {
    raf = 0;
    const s = ms / 1000;
    const rest = state.still || (calm && hand.time < 0);
    let { x, y } = hand;
    if (rest) x = y = 0;
    else if (s - hand.time > 3 && !calm) {
      x = Math.sin(s * 0.33) * 0.8;
      y = Math.sin(s * 0.21 + 1) * 0.7;
    } // 没人动鼠标时镜头自己慢慢游走
    const z = rest ? 1 : roam;
    const ease = state.still ? 0.12 : 0.045;
    const gap = Math.abs(x - pose.x) + Math.abs(y - pose.y) + Math.abs(z - pose.zoom);
    if (gap < 2e-4) {
      pose.x = x;
      pose.y = y;
      pose.zoom = z;
    } else {
      pose.x += (x - pose.x) * ease;
      pose.y += (y - pose.y) * ease;
      pose.zoom += (z - pose.zoom) * ease;
      dirty = true;
    }
    const want = LK && state.lights && !state.still ? 1 : 0;
    if (Math.abs(want - glow) < 0.004) glow = want;
    else {
      glow += (want - glow) * 0.08;
      dirty = true;
    }
    if (!rest || dirty) {
      draw(s, !rest && !calm, glow);
      dirty = false;
    }
    run();
  }

  const all = (globalThis.codimgScenes ||= new Set()); // 页面上的所有场景，截图自检时一起停住
  await load(target());
  aim();
  develop();
  glow = LK && lights && !still ? 1 : 0;
  draw(0, false, glow);
  watch.observe(el);
  sight.observe(el);
  run();
  const scene = {
    canvas: cv,
    state,
    grain: !!film, // 这幅画有没有颗粒
    set(v) {
      Object.assign(state, v);
      dirty = true;
    },
    /* 停在指定的镜头位置只画一帧，供截图自检：0,0 = 原图视角。look 不写时，原图视角不加光影，其他视角加。plain：不画微尘、水波和流动 */
    show({ x = 0, y = 0, t = 0, look = x || y || t ? 1 : 0, map = false, plain = false, dust = true, grain = true } = {}) {
      motes = dust;
      clear = !grain;
      paused = true;
      cancelAnimationFrame(raf);
      tags = map;
      bare = plain;
      Object.assign(pose, { x, y, zoom: x || y || t ? roam : 1 });
      draw(t, t > 0, look);
    },
    remove() {
      all.delete(scene);
      paused = true;
      cancelAnimationFrame(raf);
      removeEventListener('pointermove', move1);
      watch.disconnect();
      sight.disconnect();
      cv.remove();
    },
  };
  // 显卡把画面收走再还回来（手机切后台时会发生）：重建一遍
  cv.addEventListener('webglcontextlost', (e) => e.preventDefault());
  cv.addEventListener('webglcontextrestored', async () => {
    scene.remove();
    Object.assign(scene, await codimgScene(el, { art: DATA, layers: LAYERS, spec, ...state, fade: false, alt }));
  });
  all.add(scene);
  globalThis.codimgShow = (v) => all.forEach((s) => s.show(v));
  if (cv.style.opacity === '0') {
    cv.style.opacity = 1;
    await new Promise((r) => setTimeout(r, 650));
  }
  return scene;
}
