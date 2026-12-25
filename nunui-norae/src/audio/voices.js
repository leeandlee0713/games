import { rng } from '../engine/math.js';

const TAU = Math.PI * 2;

/** 소리의 촘촘함. 소리판과 트는 쪽이 같아야 메아리를 쓸 수 있다 */
export const RATE = 48000;

/**
 * 소리 하나하나를 식으로 빚는다. 산을 불러오는 동안 미리 만들어 두고 게임 중에는 틀기만 한다.
 * 그래서 첫 손짓으로 소리를 켤 때도 화면이 멈칫하지 않는다
 */
export async function voices(breathe) {
  if (!window.AudioBuffer) return null;
  const sr = RATE;
  const board = (n, ch = 1) => new AudioBuffer({ length: n, numberOfChannels: ch, sampleRate: sr });
  const r = rng(4242);
  const n1 = () => r() * 2 - 1;
  const V = {};
  const make = (name, sec, fill, peak = 0.9) => {
    const n = Math.floor(sec * sr);
    const d = new Float32Array(n);
    fill(d, n);
    let m = 0;
    for (let i = 0; i < n; i++) m = Math.max(m, Math.abs(d[i]));
    if (m > 0) for (let i = 0; i < n; i++) d[i] *= peak / m;
    // 끝이 툭 끊기지 않게
    const f = Math.min(n, Math.floor(sr * 0.006));
    for (let i = 0; i < f; i++) d[n - 1 - i] *= i / f;
    const b = board(n);
    b.copyToChannel(d, 0);
    (V[name] ??= []).push(b);
  };
  /** 두 극점 거르개. type 0 낮은 소리만, 1 가운데, 2 높은 소리만 */
  const svf = (f, q, type) => {
    let lo = 0;
    let ba = 0;
    const damp = 1 / q;
    return (x, fr = f) => {
      const k = 2 * Math.sin((Math.PI * Math.min(fr, sr * 0.22)) / sr);
      lo += k * ba;
      const hi = x - lo - damp * ba;
      ba += k * hi;
      return type === 0 ? lo : type === 1 ? ba : hi;
    };
  };
  const ring = (d, at, f, dec, a) => {
    const s = Math.floor(at * sr);
    const n = Math.min(d.length - s, Math.floor(dec * 7 * sr));
    const w = (TAU * f) / sr;
    for (let i = 0; i < n; i++) d[s + i] += Math.sin(w * i) * Math.exp(-i / (dec * sr)) * a;
  };
  /** 이어 붙일 수 있게 앞뒤를 겹친다 */
  const seam = (d, n, sec) => {
    const f = Math.floor(sec * sr);
    for (let i = 0; i < f; i++) {
      const k = i / f;
      d[i] = d[i] * Math.sqrt(k) + d[n - f + i] * Math.sqrt(1 - k);
    }
    return n - f;
  };

  // 바람의 바탕이 되는 소리
  {
    const n = Math.floor(6 * sr);
    const d = new Float32Array(n);
    const b = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      const w = n1();
      b[0] = 0.99765 * b[0] + w * 0.099046;
      b[1] = 0.963 * b[1] + w * 0.2965164;
      b[2] = 0.57 * b[2] + w * 1.0526913;
      d[i] = (b[0] + b[1] + b[2] + w * 0.1848) * 0.14;
    }
    const m = seam(d, n, 0.6);
    const buf = board(m);
    buf.copyToChannel(d.subarray(0, m), 0);
    V.wind = [buf];
  }
  await breathe();

  // 뽀드득 눈 밟는 소리
  for (let k = 0; k < 6; k++) make('snow', 0.2, (d, n) => {
    const lp = svf(1500 + r() * 900, 0.9, 1);
    const hp = svf(3600, 0.8, 1);
    for (let g = 0; g < 46; g++) {
      const at = Math.floor((r() ** 1.4) * 0.12 * sr);
      const l = Math.floor((0.001 + r() * 0.005) * sr);
      const a = (0.4 + r()) * Math.exp(-at / (0.05 * sr));
      for (let i = 0; i < l && at + i < n; i++) d[at + i] += n1() * a * (1 - i / l);
    }
    for (let i = 0; i < n; i++) d[i] = lp(d[i]) + hp(d[i]) * 0.5;
    ring(d, 0, 88 + r() * 20, 0.02, 0.5);
  }, 0.7);
  // 바위를 딛는 소리
  for (let k = 0; k < 4; k++) make('rock', 0.24, (d, n) => {
    const hp = svf(1700, 1.4, 1);
    for (let i = 0; i < n; i++) d[i] = hp(n1() * Math.exp(-i / (0.004 * sr))) * 0.9;
    for (let j = 0; j < 4; j++) ring(d, 0, 420 + r() * 1700, 0.006 + r() * 0.012, 0.3);
    for (let j = 0; j < 5; j++) ring(d, 0.03 + r() * 0.15, 1800 + r() * 2600, 0.003, 0.16 * r());
  }, 0.7);
  // 떨어져 내린 묵직한 울림
  for (let k = 0; k < 2; k++) make('thump', 0.9, (d, n) => {
    const lp = svf(240, 0.8, 0);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph += (TAU * (36 + 74 * Math.exp(-t * 17))) / sr;
      d[i] = Math.sin(ph) * Math.exp(-t * 7.5) + lp(n1()) * Math.exp(-t * 13) * 2.2;
    }
  });
  await breathe();
  // 눈이 터져 흩어지는 소리
  for (let k = 0; k < 3; k++) make('spray', 0.95, (d, n) => {
    const f = svf(3200, 0.7, 1);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      d[i] = f(n1(), 4300 - t * 2400) * Math.min(1, t * 130) * Math.exp(-t * (5 + k)) * (0.75 + 0.25 * Math.sin(t * 90 + r() * 0.4));
    }
  }, 0.7);
  // 허공을 가르는 소리
  make('whoosh', 1.3, (d, n) => {
    const f = svf(500, 1.5, 1);
    for (let i = 0; i < n; i++) {
      const u = i / n;
      d[i] = f(n1(), 260 + 1500 * Math.sin(Math.PI * Math.min(1, u * 1.15)) ** 2) * Math.sin(Math.PI * u) ** 1.6;
    }
  });
  // 허공답보
  make('step', 0.5, (d, n) => {
    let ph = 0;
    const f = svf(1200, 1, 1);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph += (TAU * (150 + 330 * Math.exp(-t * 20))) / sr;
      d[i] = Math.sin(ph) * Math.exp(-t * 11) * 0.8 + f(n1()) * Math.exp(-t * 16) * 0.8;
    }
  });
  // 옷자락
  for (let k = 0; k < 4; k++) make('cloth', 0.15, (d, n) => {
    const f = svf(620 + r() * 500, 0.8, 1);
    const p = 0.1 + r() * 0.2;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      d[i] = f(n1()) * (u < p ? u / p : Math.exp(-(u - p) * 6));
    }
  }, 0.6);
  // 장작불
  for (let k = 0; k < 5; k++) make('crackle', 0.09, (d) => {
    ring(d, 0, 900 + r() * 2600, 0.002 + r() * 0.004, 1);
    ring(d, 0.012 + r() * 0.03, 1500 + r() * 3000, 0.0016, 0.6);
    for (let i = 0; i < 200; i++) d[i] += n1() * (1 - i / 200) * 0.6;
  }, 0.6);
  await breathe();
  // 점호를 알리는 종
  make('bell', 6.5, (d) => {
    for (const [q, dec, a] of [[0.5, 2.3, 0.62], [1, 1.7, 1], [1.183, 1.2, 0.62], [1.506, 0.95, 0.42], [2, 0.8, 0.5], [2.52, 0.5, 0.26], [3.01, 0.36, 0.22], [4.16, 0.2, 0.16]]) {
      ring(d, 0, 174 * q, dec, a);
      ring(d, 0, 174 * q * 1.0032, dec, a * 0.6);
    }
    const f = svf(2300, 1, 1);
    for (let i = 0; i < 0.03 * sr; i++) d[i] += f(n1()) * (1 - i / (0.03 * sr)) * 0.6;
  });
  await breathe();
  // 도끼와 망치
  for (let k = 0; k < 2; k++) make('chop', 0.3, (d) => {
    for (const [f, a] of [[190, 0.9], [410, 0.6], [830, 0.4], [1490, 0.2]]) ring(d, 0, f * (0.95 + r() * 0.1), 0.02, a);
    for (let i = 0; i < 0.02 * sr; i++) d[i] += n1() * (1 - i / (0.02 * sr)) * 0.9;
    ring(d, 0.05, 620, 0.012, 0.2);
  }, 0.8);
  make('clang', 1.1, (d) => {
    for (const [f, dec, a] of [[1270, 0.2, 0.7], [2140, 0.16, 0.8], [3390, 0.12, 0.5], [4870, 0.08, 0.35], [6210, 0.05, 0.2]]) ring(d, 0, f, dec, a);
    for (let i = 0; i < 0.004 * sr; i++) d[i] += n1() * 0.8;
  }, 0.7);
  // 나무토막 두드리는 소리. 차림표를 옮길 때 쓴다
  make('tick', 0.09, (d) => { ring(d, 0, 930, 0.007, 1); ring(d, 0, 1410, 0.004, 0.5); }, 0.6);
  make('tock', 0.16, (d) => { ring(d, 0, 520, 0.016, 1); ring(d, 0, 790, 0.01, 0.5); }, 0.7);

  // 가야금. 뜯은 줄의 떨림이 돌고 돌며 잦아든다
  for (const f0 of [110, 220]) make(`pluck${f0}`, 3, (d, n) => {
    const p = sr / f0;
    const N = Math.floor(p);
    const fr = p - N;
    const line = new Float32Array(N + 2);
    let a = 0;
    for (let i = 0; i < N + 2; i++) {
      a = a * 0.45 + n1() * 0.55;
      line[i] = a * (i < N * 0.13 ? 0.4 : 1);
    }
    let k = 0;
    let y1 = 0;
    const body = svf(320, 2.2, 1);
    const g = f0 > 150 ? 0.9958 : 0.9972;
    for (let i = 0; i < n; i++) {
      const s0 = line[k];
      const s1 = line[(k + 1) % (N + 1)];
      const s = s0 + (s1 - s0) * fr;
      y1 = y1 * 0.42 + s * 0.58;
      line[k] = y1 * g;
      k = (k + 1) % (N + 1);
      d[i] = s + body(s) * 0.35;
    }
  });
  await breathe();
  // 퉁소. 숨소리가 섞인 긴 가락
  make('flute', 3.6, (d, n) => {
    const br = svf(1500, 1.1, 1);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const vib = Math.min(1, Math.max(0, (t - 0.5) / 0.9)) * Math.sin(TAU * 4.9 * t) * 0.011;
      ph += (TAU * 440 * (1 + vib - 0.03 * Math.exp(-t * 14))) / sr;
      const env = Math.min(1, t / 0.12) * (t > 2.7 ? Math.max(0, 1 - (t - 2.7) / 0.9) : 1) * (0.88 + vib * 9);
      d[i] = (Math.sin(ph) + 0.36 * Math.sin(ph * 2) + 0.2 * Math.sin(ph * 3) + 0.07 * Math.sin(ph * 4)) * env * 0.7 + br(n1()) * env * (0.2 + 0.5 * Math.exp(-t * 11));
    }
  }, 0.75);
  await breathe();
  // 북과 장구
  make('drum', 1.4, (d, n) => {
    const lp = svf(420, 0.7, 0);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph += (TAU * (54 + 46 * Math.exp(-t * 30))) / sr;
      d[i] = Math.sin(ph) * Math.exp(-t * 4.4) + Math.sin(ph * 1.593) * Math.exp(-t * 8) * 0.4 + lp(n1()) * Math.exp(-t * 42) * 2.4;
    }
  });
  make('gung', 0.6, (d, n) => {
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph += (TAU * (102 + 60 * Math.exp(-t * 46))) / sr;
      d[i] = Math.sin(ph) * Math.exp(-t * 11) + n1() * Math.exp(-t * 190) * 0.5;
    }
  }, 0.85);
  make('chae', 0.2, (d, n) => {
    const f = svf(2100, 1.6, 1);
    for (let i = 0; i < n; i++) d[i] = f(n1()) * Math.exp(-i / (0.011 * sr));
    ring(d, 0, 640, 0.014, 0.7);
    ring(d, 0, 1130, 0.008, 0.4);
  }, 0.7);
  // 아쟁처럼 낮게 깔리는 소리
  {
    const n = Math.floor(6 * sr);
    const d = new Float32Array(n);
    const f = svf(420, 1.2, 0);
    const v = [55, 55.21, 82.5, 110.3];
    const ph = [0, 0.3, 0.6, 0.2];
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let k = 0; k < 4; k++) {
        ph[k] = (ph[k] + v[k] / sr) % 1;
        s += (ph[k] * 2 - 1) * (k === 2 ? 0.6 : 1);
      }
      d[i] = f(s * 0.2, 330 + 130 * Math.sin((TAU * i) / n * 2)) + n1() * 0.004;
    }
    const m = seam(d, n, 0.8);
    const b = board(m);
    b.copyToChannel(d.subarray(0, m), 0);
    V.drone = [b];
  }
  await breathe();

  // 산골짜기의 메아리
  {
    const n = Math.floor(2.8 * sr);
    const b = board(n, 2);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        lp += (n1() - lp) * (0.5 * Math.exp(-t * 1.1) + 0.06);
        d[i] = lp * Math.exp(-t * 2.3) * Math.min(1, t * 60);
      }
      for (const [at, a] of [[0.31, 0.5], [0.58, 0.32], [0.94, 0.2]]) {
        const s = Math.floor((at + c * 0.023) * sr);
        for (let i = 0; i < 900; i++) d[s + i] += n1() * a * Math.exp(-i / 260);
      }
    }
    V.echo = [b];
  }
  return V;
}
