// 量一段声音有多响：ITU-R BS.1770 的整体响度（LUFS）和峰值（dBFS）。输入是 16 位双声道 wav

/** 二阶滤波器过一遍 */
function pass(x, [b0, b1, b2, a1, a2]) {
  const y = new Float64Array(x.length);
  let [p, q, r, s] = [0, 0, 0, 0];
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * p + b2 * q - a1 * r - a2 * s;
    [q, p, s, r] = [p, x[i], r, v];
    y[i] = v;
  }
  return y;
}

/** 耳朵听起来的轻重：高频抬一点，很低的切掉 */
function weigh(x, rate) {
  const shelf = () => {
    const K = Math.tan((Math.PI * 1681.974450955533) / rate);
    const [V, Q] = [10 ** (3.999843853973347 / 20), 0.7071752369554196];
    const B = V ** 0.4996667741545416;
    const n = 1 + K / Q + K * K;
    return [(V + (B * K) / Q + K * K) / n, (2 * (K * K - V)) / n, (V - (B * K) / Q + K * K) / n, (2 * (K * K - 1)) / n, (1 - K / Q + K * K) / n];
  };
  const high = () => {
    const K = Math.tan((Math.PI * 38.13547087602444) / rate);
    const n = 1 + K / 0.5003270373238773 + K * K;
    return [1, -2, 1, (2 * (K * K - 1)) / n, (1 - K / 0.5003270373238773 + K * K) / n];
  };
  return pass(pass(x, shelf()), high());
}

export function loudness(wav) {
  const rate = wav.readUInt32LE(24);
  const n = (wav.length - 44) >> 2;
  const side = [0, 1].map((c) => Float64Array.from({ length: n }, (_, i) => wav.readInt16LE(44 + i * 4 + c * 2) / 32768));
  let top = 0;
  for (const x of side) for (const v of x) top = Math.max(top, Math.abs(v));
  if (!top) return { lufs: -Infinity, peak: -Infinity };
  const power = side.map((x) => weigh(x, rate));
  const [size, hop] = [Math.round(rate * 0.4), Math.round(rate * 0.1)];
  const blocks = [];
  for (let i = 0; i + size <= n; i += hop) {
    let s = 0;
    for (const x of power) for (let j = i; j < i + size; j++) s += x[j] * x[j];
    blocks.push(s / size);
  }
  const db = (v) => -0.691 + 10 * Math.log10(v);
  const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
  // 先去掉没声音的，再去掉比平均轻 10 dB 以上的
  const loud = blocks.filter((v) => db(v) > -70);
  if (!loud.length) return { lufs: -Infinity, peak: 20 * Math.log10(top) };
  const gate = db(mean(loud)) - 10;
  return { lufs: db(mean(loud.filter((v) => db(v) > gate))), peak: 20 * Math.log10(top) };
}
