/* 纸面贴图：文章里的字，画布要画的时候从这里取。只画得到的那几屏，一条一条地画，竖着循环用，文章多长都只占这么大 */
const codimgPress = (kit, page) => {
  const { gl } = kit;
  const BAND = 256;
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d');
  const sharp = gl.getExtension('EXT_texture_filter_anisotropic');
  const P = { T: null, x: 0, w: 0, h: 0 };
  let held = [];
  let stale = false;
  P.size = () => {
    const r = page.sheet.getBoundingClientRect();
    P.x = Math.floor((r.left - 10) * kit.dpr); // 两边多留一点，笔画会探出去
    const w = Math.min(kit.maxTex, Math.ceil((r.right + 10) * kit.dpr) - P.x);
    const h = Math.min(Math.floor(kit.maxTex / BAND), Math.ceil((kit.H * (kit.low ? 2.4 : 3)) / BAND) + 1) * BAND;
    held = [];
    if (w === P.w && h === P.h) return P;
    P.T?.drop();
    Object.assign(P, { w, h, T: kit.tex(w, h, { filter: 'mip', repeat: true }) });
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    [cv.width, cv.height] = [w, BAND];
    return P;
  };
  /** 备好 y0..y1（画布像素，从文章顶上算）。一次最多画 most 条，返回还差几条 */
  P.cover = (y0, y1, most = 99) => {
    if (!P.T) P.size();
    const n = P.h / BAND;
    const list = [];
    for (let b = Math.floor(y0 / BAND); b * BAND < y1 && list.length < n; b++) if (held[((b % n) + n) % n] !== b) list.push(b);
    const mid = (y0 + y1) / 2 / BAND;
    list.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
    for (const b of list.splice(0, most)) {
      const at = ((b % n) + n) % n;
      page.print(ctx, P.x / kit.dpr, (b * BAND) / kit.dpr, BAND / kit.dpr, kit.dpr);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      P.T.put(cv, 0, at * BAND);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      held[at] = b;
      stale = true;
    }
    if (stale && !list.length) {
      P.T.mips();
      stale = false;
    }
    return list.length;
  };
  return P;
};
