// 远近图的热循环：矩阵乘、归一化、softmax、GELU、取 3×3 邻域、放大。编成 depth.wasm，JS 那边只管把它们串起来。
// clang --target=wasm32 -O3 -msimd128 -mbulk-memory -ffast-math -nostdlib -Wl,--no-entry -Wl,--import-memory -Wl,--strip-all -o depth.wasm depth.c
#include <wasm_simd128.h>
#define OUT(name) __attribute__((export_name(name)))
#define add wasm_f32x4_add
#define mul wasm_f32x4_mul
#define all wasm_f32x4_splat
#define get wasm_v128_load
#define put wasm_v128_store
#define dup wasm_v128_load32_splat
typedef v128_t V;

/* b 是 k 行 m 列，八列一捆码好；turn：b 给的是转置过的（m 行 k 列，线性层的权重就是这样存的）。row：给的那份一行多长 */
OUT("pack") void pack(int k, int m, const float *b, int row, int turn, float *p) {
  for (int j = 0; j < m; j += 8)
    for (int i = 0; i < k; i++)
      for (int q = 0; q < 8; q++) *p++ = j + q < m ? (turn ? b[(j + q) * row + i] : b[i * row + j + q]) : 0;
}

/* c（n×m）= a（n×k）× b（码好的） */
OUT("mul") void multiply(int n, int k, int m, const float *a, int ra, const float *p, float *c, int rc) {
  for (int at = 0; at < k; at += 384) {
    int len = k - at < 384 ? k - at : 384;
    for (int j = 0; j < m; j += 8) {
      const float *b = p + (long)j * k + at * 8;
      for (int i = 0; i < n; i += 4) {
        int r = n - i < 4 ? n - i : 4;
        const float *x[4];
        V s[8];
        for (int q = 0; q < 4; q++) x[q] = a + (long)(i + (q < r ? q : 0)) * ra + at;
        V s0 = all(0), s1 = s0, s2 = s0, s3 = s0, s4 = s0, s5 = s0, s6 = s0, s7 = s0;
        const float *x0 = x[0], *x1 = x[1], *x2 = x[2], *x3 = x[3], *y = b;
        for (int t = 0; t < len; t++, y += 8) {
          V u = get(y), v = get(y + 4), e;
          e = dup(x0 + t); s0 = add(s0, mul(e, u)); s1 = add(s1, mul(e, v));
          e = dup(x1 + t); s2 = add(s2, mul(e, u)); s3 = add(s3, mul(e, v));
          e = dup(x2 + t); s4 = add(s4, mul(e, u)); s5 = add(s5, mul(e, v));
          e = dup(x3 + t); s6 = add(s6, mul(e, u)); s7 = add(s7, mul(e, v));
        }
        s[0] = s0; s[1] = s1; s[2] = s2; s[3] = s3; s[4] = s4; s[5] = s5; s[6] = s6; s[7] = s7;
        for (int q = 0; q < r; q++) {
          float *o = c + (long)(i + q) * rc + j;
          const float *z = (const float *)(s + q * 2);
          if (m - j >= 8) {
            put(o, at ? add(get(o), s[q * 2]) : s[q * 2]);
            put(o + 4, at ? add(get(o + 4), s[q * 2 + 1]) : s[q * 2 + 1]);
          } else for (int t = 0; t < m - j; t++) o[t] = at ? o[t] + z[t] : z[t];
        }
      }
    }
  }
}

/* e 的 x 次方，x 不大于 88 */
static inline V power(V x) {
  x = wasm_f32x4_max(x, all(-87));
  V n = wasm_f32x4_nearest(mul(x, all(1.44269504f)));
  V r = add(add(x, mul(n, all(-0.693359375f))), mul(n, all(2.12194440e-4f)));
  V p = add(all(8.3333333e-3f), mul(r, all(1.3888889e-3f)));
  p = add(all(4.1666667e-2f), mul(r, p));
  p = add(all(1.6666667e-1f), mul(r, p));
  p = add(all(0.5f), mul(r, p));
  p = add(all(1), mul(r, p));
  p = add(all(1), mul(r, p));
  return mul(p, wasm_i32x4_shl(wasm_i32x4_add(wasm_i32x4_trunc_sat_f32x4(n), wasm_i32x4_splat(127)), 23));
}
static inline float sum(V v) { return wasm_f32x4_extract_lane(v, 0) + wasm_f32x4_extract_lane(v, 1) + wasm_f32x4_extract_lane(v, 2) + wasm_f32x4_extract_lane(v, 3); }

/* 每行先乘 k 再做 softmax。行宽按 m，存的时候一行占 row（8 的倍数，多出来的是 0） */
OUT("softmax") void softmax(int n, int m, float *a, int row, float k) {
  for (int i = 0; i < n; i++, a += row) {
    for (int j = m; j < row; j++) a[j] = -1e9f;
    V hi = all(-1e9f), s = all(0);
    for (int j = 0; j < row; j += 4) hi = wasm_f32x4_max(hi, get(a + j));
    float h = wasm_f32x4_extract_lane(hi, 0);
    for (int q = 0; q < 4; q++) { float v = ((float *)&hi)[q]; if (v > h) h = v; }
    for (int j = 0; j < row; j += 4) { V e = power(mul(wasm_f32x4_sub(get(a + j), all(h)), all(k))); put(a + j, e); }
    for (int j = m; j < row; j++) a[j] = 0;
    for (int j = 0; j < row; j += 4) s = add(s, get(a + j));
    V f = all(1 / sum(s));
    for (int j = 0; j < row; j += 4) put(a + j, mul(get(a + j), f));
  }
}

/* x·Φ(x)。n 是 4 的倍数 */
OUT("gelu") void gelu(int n, float *a) {
  for (int i = 0; i < n; i += 4) {
    V x = get(a + i), z = mul(wasm_f32x4_abs(x), all(0.70710678f)), t = wasm_f32x4_div(all(1), add(all(1), mul(z, all(0.3275911f))));
    V p = add(all(-1.453152027f), mul(t, all(1.061405429f)));
    p = add(all(1.421413741f), mul(t, p));
    p = add(all(-0.284496736f), mul(t, p));
    p = mul(t, add(all(0.254829592f), mul(t, p)));
    V half = mul(mul(p, power(wasm_f32x4_neg(mul(z, z)))), all(0.5f)); /* 1−Φ(|x|) */
    V phi = wasm_v128_bitselect(half, wasm_f32x4_sub(all(1), half), wasm_f32x4_lt(x, all(0)));
    put(a + i, mul(x, phi));
  }
}

/* 每行减平均、除标准差，再乘 g 加 b */
OUT("norm") void norm(int n, int m, const float *a, const float *g, const float *b, float *o) {
  for (int i = 0; i < n; i++, a += m, o += m) {
    V s = all(0), q = s;
    for (int j = 0; j < m; j += 4) s = add(s, get(a + j));
    V u = all(sum(s) / m);
    for (int j = 0; j < m; j += 4) { V d = wasm_f32x4_sub(get(a + j), u); q = add(q, mul(d, d)); }
    V k = wasm_f32x4_div(all(1), wasm_f32x4_sqrt(all(sum(q) / m + 1e-6f)));
    for (int j = 0; j < m; j += 4) put(o + j, add(mul(mul(wasm_f32x4_sub(get(a + j), u), k), get(g + j)), get(b + j)));
  }
}

/* o += a × g，g 是一行，每行都乘它 */
OUT("grow") void grow(int n, int m, float *o, const float *a, const float *g) {
  for (int i = 0; i < n; i++, a += m, o += m) for (int j = 0; j < m; j += 4) put(o + j, add(get(o + j), mul(get(a + j), get(g + j))));
}
/* 每行加上 b */
OUT("lift") void lift(int n, int m, float *o, const float *b) {
  for (int i = 0; i < n; i++, o += m) for (int j = 0; j < m; j++) o[j] += b[j];
}
OUT("relu") void relu(int n, const float *a, float *o) { for (int i = 0; i < n; i++) o[i] = a[i] > 0 ? a[i] : 0; }
OUT("plus") void plus(int n, const float *a, float *o) { for (int i = 0; i < n; i++) o[i] += a[i]; }

/* 第 y 行每一格的 3×3 邻域排成一行，画外面是 0。图按 行、列、通道 存 */
OUT("around") void around(const float *a, int h, int w, int c, int y, int step, int n, float *o) {
  for (int x = 0; x < n; x++)
    for (int v = -1; v < 2; v++)
      for (int u = -1; u < 2; u++, o += c) {
        int Y = y * step + v, X = x * step + u;
        if (Y < 0 || X < 0 || Y >= h || X >= w) for (int k = 0; k < c; k++) o[k] = 0;
        else { const float *s = a + (long)(Y * w + X) * c; for (int k = 0; k < c; k += 4) put(o + k, get(s + k)); }
      }
}

/* 双线性放大，四个角对齐。c 是 4 的倍数 */
OUT("zoom") void zoom(const float *a, int h, int w, int c, int H, int W, float *o) {
  float ky = H > 1 ? (float)(h - 1) / (H - 1) : 0, kx = W > 1 ? (float)(w - 1) / (W - 1) : 0;
  for (int Y = 0; Y < H; Y++) {
    float y = Y * ky; int y0 = (int)y, y1 = y0 + 1 < h ? y0 + 1 : y0; float v = y - y0;
    for (int X = 0; X < W; X++, o += c) {
      float x = X * kx; int x0 = (int)x, x1 = x0 + 1 < w ? x0 + 1 : x0; float u = x - x0;
      const float *p = a + (long)(y0 * w + x0) * c, *q = a + (long)(y0 * w + x1) * c, *r = a + (long)(y1 * w + x0) * c, *s = a + (long)(y1 * w + x1) * c;
      V A = all((1 - u) * (1 - v)), B = all(u * (1 - v)), C = all((1 - u) * v), D = all(u * v);
      for (int k = 0; k < c; k += 4) put(o + k, add(add(mul(get(p + k), A), mul(get(q + k), B)), add(mul(get(r + k), C), mul(get(s + k), D))));
    }
  }
}
