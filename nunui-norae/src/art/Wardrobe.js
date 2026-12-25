import { Paint, clamp, fbm, hex, smooth } from './Paint.js';
import { mul, plain } from './Cloth.js';

const furry = (seed, a, b) => {
  const p = new Paint(64, 64, seed);
  p.fill(a).grime(0.6, 1.25, 6, seed);
  for (let i = 0; i < 420; i++) {
    const x = p.r() * 64;
    const y = p.r() * 64;
    p.line(x, y, x + (p.r() - 0.5) * 3, y + 3 + p.r() * 3, p.r() < 0.5 ? b : mul(a, 0.55), 0.7);
  }
  return p.quant(24);
};

/** 밧줄과 쇠붙이처럼 온 마을이 나눠 쓰는 조각 */
export function wardrobe(kit) {
  const add = (n, p, o) => kit.add(n, p, o);
  add('oRope', plain(707, '#8b744e', 0.6, 1.3, ['#5f4c2e']));
  add('oSteel', plain(663, '#8f959a', 0.6, 1.4));
  add('oIron', plain(664, '#4a4a4e', 0.6, 1.4, ['#6b4a34', '#33333a']));
  add('oWoodD', plain(666, '#4c3826', 0.65, 1.25, ['#33261a']));
  add('oRed', plain(667, '#8f1d1a', 0.72, 1.2));
  add('oBlue', plain(669, '#3d5f8a', 0.8, 1.14));
}

export { Paint, clamp, fbm, furry, hex, mul, plain, smooth };
