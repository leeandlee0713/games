import * as THREE from 'three';
import { GeoBuilder } from './Builder.js';
import { ps1 } from '../engine/PS1Material.js';
import { Paint, fbm } from '../engine/ProceduralTextures.js';

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// 창구멍은 x 1~3, y 0.95~1.95. 문턱 위로 0.985 부터가 유리짝이다
const [Y0, Y1] = [0.985, 1.95];
const [STILE, RAIL, THICK] = [0.05, 0.034, 0.034];
/** 오른짝이 끝까지 밀려나는 거리 */
export const TRAVEL = 0.91;
/** 두 짝이 서 있는 홈. 왼짝은 방 안쪽, 오른짝은 로비 쪽이라 겹쳐도 서로 닿지 않는다 */
export const TRACK = { L: 4.088, R: 4.036 };

/** 닦지 않은 유리. 가운데는 맑고, 틀을 따라 묵은 때와 빗물 자국이 끼어 있다. clean 은 손이 자주 닿아 맑은 쪽(-1 왼쪽, 1 오른쪽) */
function paintPane(seed, clean) {
  const p = new Paint(96, 96, seed);
  const f = fbm(seed + 1, 5, 4);
  const g = fbm(seed + 6, 16, 2);
  p.map((r, gg, b, x, y) => {
    const u = (x + 0.5) / 96;
    const v = (y + 0.5) / 96;
    const near = (d, side) => d / (side === clean ? 0.045 : 0.12);
    const d = Math.min(near(u, -1), near(1 - u, 1), v / 0.16, (1 - v) / 0.13) + (f(u, v) - 0.5) * 1.5;
    let a = 0.78 * smooth(0.95, 0, d);
    // 위에서 흘러내리다 마른 줄
    const run = f(Math.floor(u * 30) / 30, 0.37);
    if (run > 0.55) a = Math.max(a, 0.3 * smooth(0.08 + (run - 0.55) * 2.2, 0, v));
    const k = 0.5 + 0.6 * g(v, u);
    const c = f(u + 0.3, v + 0.6) > 0.55 ? [88, 82, 64] : [56, 60, 54];
    return [c[0] * k, c[1] * k, c[2] * k, clamp(a) * 255];
  });
  return p.tex(false);
}

/**
 * 경비실에서 로비를 내다보는 미닫이창. 짝마다 따로 떨어진 덩어리다.
 * 왼짝은 붙박이로 두고 움직이는 길을 만들지 않았다. 열리는 것은 언제나 오른짝 하나다.
 */
export class SashWindow {
  constructor(map) {
    const { T } = map;
    const alu = ps1({ map: T.metal, color: [1.08, 1.08, 1.04], name: 'sash' });
    const dark = ps1({ map: T.metalDark, name: 'sashPull' });
    this.panes = {};
    for (const [name, x0, x1, seed] of [['L', 1.025, 2.025, 17], ['R', 1.975, 2.975, 29]]) {
      const z = TRACK[name];
      const b = new GeoBuilder(1);
      const glass = ps1({ map: paintPane(seed, name === 'L' ? 1 : -1), dither: 0.97, affine: 0, snap: 0.6, side: THREE.DoubleSide, name: 'pane' });
      const w = x1 - x0;
      const mid = (Y0 + Y1) / 2;
      for (const x of [x0 + STILE / 2, x1 - STILE / 2]) b.box(alu, x, mid, z, STILE, Y1 - Y0, THICK, { us: 0.5 });
      for (const y of [Y0 + RAIL / 2, Y1 - RAIL / 2]) b.box(alu, (x0 + x1) / 2, y, z, w - STILE * 2, RAIL, THICK * 0.86, { us: 0.5 });
      b.quad(glass, [x0 + STILE, Y0 + RAIL, z], [x1 - STILE, Y0 + RAIL, z], [x1 - STILE, Y1 - RAIL, z], [x0 + STILE, Y1 - RAIL, z], { nu: 2, nv: 2 });
      // 바깥쪽 세로대에 파인 손걸이
      const px = name === 'L' ? x0 + STILE / 2 : x1 - STILE / 2;
      b.box(dark, px, 1.43, z, STILE * 0.42, 0.12, THICK + 0.004);
      this.panes[name] = map.mesh(b);
    }
    this.reset();
  }

  /** 오른짝을 왼짝 뒤로 d 미터만큼 민다 */
  slide(d) {
    this.open = clamp(d, 0, TRAVEL);
    this.panes.R.position.x = -this.open;
  }

  reset() {
    this.slide(0);
  }
}
