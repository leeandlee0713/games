import { assemble, recipe } from './dress.js';
import { Fig } from './Fig.js';
import { Bones, looks } from './Figure.js';
import { Human } from './Human.js';
import { cast } from './load.js';
import { Mood } from './Mood.js';

/** 길게 쥐는 물건. 주먹 속을 비스듬히 지난다 */
const SHAFT = /stick|cane|crutch|broom|axe|hammer|ladle|spear|brush|flute|sword/;

/**
 * 몸에 지닌 것을 쥐는 자리. on 마디에서 잰 거리 p, 엄지가 향하는 쪽 d, 팔꿈치가 향하는 쪽 bend.
 * two 면 두 손으로 쥔다. 오른손을 적고 왼손은 뒤집어 쓴다. up 은 왼손이 d 를 따라 더 올라간 거리
 */
export const HOLD = {
  hilt: { on: 'hip', p: [0.208, 0.104, 0.198], d: [-0.149, 0.697, 0.702], bend: [1, -0.15, -0.45], calm: true },
  yoke: { on: 'chest', two: true, p: [0.43, 0.291, -0.089], d: [1, -0.04, 0.01], bend: [0.6, -0.7, 0.3] },
  strap: { on: 'chest', two: true, p: [0.112, 0.07, 0.094], d: [0.29, 0.95, -0.1], bend: [0.55, -0.5, -0.65] },
  // 퉁소. 취구가 아랫입술에 닿는다
  flute: { on: 'head', two: true, up: 0.135, p: [0, -0.2275, 0.3718], d: [0, 0.669, -0.743], bend: [0.6, -0.8, -0.1] },
};
/** 칼집 곁에 세운 벽. 망토는 이 벽을 넘지 않는다 */
const WALL = { p: [0.222, 0.985, 0.13], q: [0.345, 0.52, -0.34], n: [0.967, 0, 0.253], in: 0.29 };

/** 배역 한 줄을 뼈와 옷을 갖춘 한 사람으로 만든다 */
export function person(d, i) {
  const rec = recipe(d, i);
  const K = cast.kinds.folk;
  const skel = K.forms[rec.form];
  const h = new Human(skel, { wide: rec.wide, seed: 300 + i, grown: rec.form === 'kid' ? 0.66 : 1 });
  const look = looks(K, `${rec.head}/a`);
  look.uPal = { value: rec.pal };
  look.uFaceRect.value.set(...K.cells[rec.cell]);
  const lods = ['a', 'b', 'c'].map((l) => assemble(rec, l, Bones));
  h.measure(lods[1], rec.wide);
  h.rec = rec;
  h.prop = SHAFT.test([d.prop ?? ''].flat().join(' '));
  h.size = rec.scale;
  h.tall = h.b.bp[h.i.head + 1] + K.forms[rec.form].H * 0.95;
  h.fig = new Fig('folk', lods, h.b, look, { tall: h.tall, r: h.tall * 0.78 * Math.max(1, rec.wide * 0.9), slots: true, dark: 2 });
  h.fig.root.scale.setScalar(rec.scale);
  h.mood = new Mood(look, i);
  h.mood.gain = d.kid ? 1 : d.old ? 0.74 : 0.86;
  if (rec.parts.includes('man.mantle') && /sword/.test(d.prop)) h.wall = WALL;
  return h;
}
