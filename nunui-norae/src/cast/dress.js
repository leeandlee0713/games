import * as THREE from 'three';
import { cast, drop } from './load.js';

/** 색 자리. tools/blender/folk_wear.py 와 같은 차례다. 자리마다 바탕색과 무늬색 두 가지를 갖는다 */
const SLOT = { sk: 1, hr: 2, top: 3, low: 4, pnt: 5, ssh: 6, wrp: 7, hat: 8, lth: 9, trm: 10, mtl: 11, irs: 12, und: 13, cpe: 14 };

const SETS = {
  ash: { top: ['#8f8b88', '#d3c8ae'], low: ['#77747a', '#c2b595'], und: '#e0d8cb' },
  ink: { top: ['#45414f', '#a8463c'], low: ['#3a3743', '#a8463c'], und: '#b9aea4' },
  soil: { top: ['#86634a', '#d2a873'], low: ['#6b5040', '#c69a68'], und: '#ddcfb8' },
  blue: { top: ['#567196', '#d8dee2'], low: ['#465c7c', '#c9d2da'], und: '#e6e4df' },
  hemp: { top: ['#c0ab88', '#8a6248'], low: ['#a58e6e', '#7a5640'], und: '#efe6d4' },
  rust: { top: ['#9c5146', '#e2ba86'], low: ['#7d4540', '#d8a873'], und: '#ecdcc6' },
  moss: { top: ['#6d7857', '#d3c592'], low: ['#58624a', '#c4b27e'], und: '#e2dbc4' },
  ally: { top: ['#4a7ab8', '#f0cf86'], low: ['#eef0f4', '#4a7ab8'], und: '#f6f4ef', pnt: '#e2e5ec', lth: ['#3a4462', '#ecc46c'], ssh: ['#e9e2d0', '#4a7ab8'], trm: ['#3f86c8', '#f0dca4'], cpe: ['#f6f3ef', '#cfd0da'] },
  capt: { top: ['#33518c', '#f0cf86'], low: ['#f1f1f4', '#b5433e'], und: '#f6f4ef', pnt: '#e2e5ec', lth: ['#2f344c', '#f0c86e'], ssh: ['#b5433e', '#f0d594'], trm: ['#c0463e', '#f0dca4'], cpe: ['#f6f6f9', '#c3cbe0'] },
};
/** 여자들은 저고리와 치마의 빛깔을 달리 입는다 */
const FEM = {
  ash: { top: ['#c3bdb8', '#7d7484'], low: ['#756f7e', '#cfc4ae'] }, ink: { top: ['#94504c', '#e0c093'], low: ['#423d4e', '#a8463c'] }, soil: { top: ['#dcc096', '#8a5a42'], low: ['#805a46', '#dcb680'] },
  blue: { top: ['#e3e4e2', '#4f6e9a'], low: ['#507099', '#dfe4e6'] }, hemp: { top: ['#e2d2b0', '#8a5f48'], low: ['#94715a', '#dcc7a0'] }, rust: { top: ['#ead7b6', '#a04c42'], low: ['#a2534a', '#ebc78e'] }, moss: { top: ['#ddd2ac', '#66754f'], low: ['#6b7a56', '#dccf9e'] },
};
const CLOTHS = {
  oFur: ['#93765c', '#6f553f'], oFurGray: ['#a49fa2', '#7d777d'], oFurW: ['#f3f0ec', '#cfc9c8'], tentA: ['#cbb893', '#93704f'], tentB: ['#a98a68', '#6e5140'], ragRed: ['#b5493f', '#e6c391'], ragAsh: ['#a5a1a0', '#6f6b70'],
  ragBlue: ['#5a7698', '#d6dbe0'], ragInk: ['#4a4656', '#9a8f9c'], oRed: ['#bf3f38', '#f0cc8c'], oRedDark: ['#8e3532', '#d9b07a'], oStraw: ['#d8b878', '#a07a48'], oBandage: ['#eee5d3', '#bfae95'], oBlue: ['#3f6fae', '#e9d7a4'],
};
const HAIR = { hBlack: '#5f5162', hWarm: '#69544f', hBlue: '#505873', hBrown: '#8d6654', hChest: '#9c6d4e', hSand: '#a98a66', hOlive: '#6f6650', hInk: '#474a5c', hAsh: '#8b8799', hWine: '#80484d', hGray: '#d3ced6', hWhite: '#ffffff' };
const IRIS = { amber: '#eba53a', brown: '#bd733a', hazel: '#c99a4e', gray: '#8f9fbd', green: '#7fb868', teal: '#5cb4b0', blue: '#559ae6', violet: '#a487d8', red: '#d8534a', blind: '#dfe3e6' };
const SKIN = { fair: '#fffdfb', rosy: '#fff3ec', tan: '#f3dcca', dark: '#e6c7b0', old: '#f5e2d4' };

//          머리(tools/blender/folk_head.py), 살갗 칸(folk_paint.py 의 FACES), 눈빛, 살빛, 앞머리
const FACE = {
  // 여자 열은 저마다 제 얼굴이 있다: 막소홍, 달래, 한설, 서문란, 청아, 여화, 방 유모, 은씨, 화영
  fW1: ['W1', 0, 'brown', 'tan', 'loose'], fW2: ['W2', 1, 'amber', 'rosy', 'full'], fW3: ['W3', 2, 'hazel', 'fair', 'sweep'], fW4: ['W4', 3, 'teal', 'fair', 'curtain'], fW5: ['W5', 4, 'green', 'rosy', 'tuft'],
  fW6: ['W6', 5, 'violet', 'fair', 'veil'], fW7: ['W7', 6, 'brown', 'rosy', 'comb'], fW8: ['W8', 7, 'gray', 'fair', 'part'], fW9: ['W9', 8, 'red', 'fair', 'curtain'],
  fM1: ['M5', 21, 'brown', 'tan'], fM2: ['M2', 10, 'gray', 'old'], fM3: ['M3', 12, 'amber', 'dark'], fM4: ['M1', 19, 'brown', 'rosy'], fM5: ['M3', 13, 'amber', 'tan'], fM6: ['M6', 22, 'brown', 'tan'],
  fO1: ['O1', 14, 'brown', 'old'], fO2: ['O2', 15, 'gray', 'old'], fO5: ['O2', 15, 'blind', 'old'], fElder: ['O2', 16, 'amber', 'old'], fO3: ['O3', 17, 'gray', 'old'], fO4: ['O4', 18, 'brown', 'old'],
  fK1: ['K1', 23, 'amber', 'rosy'], fK2: ['K2', 24, 'brown', 'tan'], fK3: ['K3', 25, 'red', 'fair'], fK4: ['K4', 26, 'hazel', 'rosy'],
  fI1: ['M4', 20, 'blue', 'fair'], fI2: ['M5', 21, 'gray', 'tan'], fI3: ['M1', 19, 'blue', 'fair'], fI4: ['W10', 9, 'blue', 'fair', 'blunt'], fI5: ['M2', 10, 'blue', 'tan'],
};

const list = (x) => (x ? [x].flat() : []);
const hex = (h) => new THREE.Color(h);

/** 배역 한 줄을 조각 이름과 색으로 푼다 */
export function recipe(d, i) {
  const set = d.set ?? 'ash';
  const S = { ...SETS[set], ...(d.fem ? FEM[set] : null) };
  const ally = set === 'ally' || set === 'capt';
  const form = d.kid ? 'kid' : d.old ? 'elder' : d.fem ? 'woman' : 'man';
  const [head, cell0, eye, skin, fringe] = FACE[d.face];
  const cell = d.face === 'fM2' && i % 2 ? 11 : cell0;
  const props = list(d.prop);
  const parts = [head];
  const own = (...n) => n.forEach((x) => parts.push(`${form}.${x}`));

  // 옷
  if (ally) own('guard', 'boots', 'gslv');
  else {
    if (d.fem) own('dress', 'feet');
    else own(form === 'kid' ? 'work' : form === 'elder' ? 'coat' : /ink|blue|moss/.test(set) && !/axe|wood|hammer/.test(props) ? 'coat' : 'work', 'legs');
    own(d.lost ? 'stump' : (form === 'elder' || form === 'woman') && i % 2 ? 'wslv' : 'slv');
  }
  if (set === 'capt') own('mantle');
  const apron = form === 'woman' && (d.apron ?? /ladle/.test(props));
  if (apron) own('apron');
  if (!ally && !apron && !d.vest && !d.bib) own(d.fem ? 'bow' : 'tie');
  if (d.bib) own('bib');
  if (d.vest) own('vest');
  if (d.shawl && d.hat !== 'hood') own('shawl');
  if (d.muffler) own('muffler');
  if ((d.collar || (ally && !d.fem && (d.hat === 'fur' || set === 'capt'))) && !d.muffler && !d.vest) own('ruff');

  // 머리
  const cap = d.hat && d.hat !== 'band';
  const hair = d.hair ?? (d.fem ? 'bun' : 'knot');
  if (!d.bald) {
    parts.push(cap ? 'under' : { tail: 'horse' }[hair] ?? (hair === 'long' && set === 'capt' ? 'half' : hair));
    // 빗어 넘긴 머리는 쓰거나 두른 것이 없을 때만 한다
    const bare = !d.hat;
    const front = d.front ?? (
      d.kid ? ['full', 'sweep', 'full'][i % 3]
      : d.old ? (d.fem ? (bare ? 'comb' : 'part') : bare ? 'slick' : 'loose')
      : d.fem ? fringe
      : bare && /fM1|fM3|fM5|fM6|fI1|fI2/.test(d.face) ? 'slick'
      : /fM1|fM3|fM5|fI2/.test(d.face) ? 'loose'
      : ['sweep', 'part'][i % 2]);
    parts.push(front + (d.hat && d.hat !== 'straw' ? '_' : ''));
    if (set === 'capt') parts.push('guan');
    if (d.fem && !d.old && !cap && !d.muffler && hair !== 'long') parts.push('locks');
  }
  if (d.hat === 'hood') own('hood');
  else if (d.hat) parts.push(d.hat);
  if (d.beard) parts.push(d.muffler && d.beard.len < 0.105 ? 'bdx' : d.beard.len < 0.105 ? 'bds' : d.beard.len < 0.19 ? 'bdm' : 'bdl');
  if (d.face === 'fM5') parts.push('patch');
  parts.push(...props);

  // 색
  const hr = HAIR[d.hairMat ?? (d.old ? (i % 2 ? 'hWhite' : 'hGray') : ['hBlack', 'hWarm', 'hBlue', 'hBrown', 'hWarm'][i % 5])];
  const ssh = S.ssh ?? [['#c9ad7c', '#8e6a45'], ['#8e3a36', '#d9b07a'], ['#5f4a3f', '#c49a6c']][i % 3];
  const c = {
    sk: SKIN[d.skin ?? skin], hr, top: S.top, low: S.low, pnt: S.pnt ?? [['#6d6870'], ['#4b4652'], ['#6a5344']][i % 3], ssh, wrp: CLOTHS[d.shawl ?? d.muffler ?? 'tentA'], hat: CLOTHS[d.hatMat ?? (d.hat === 'fur' ? 'tentB' : 'oFur')],
    lth: S.lth ?? (props.includes('patch') ? ['#3a3236'] : ['#b99a6c', '#7d6040']), trm: S.trm ?? CLOTHS[['oRedDark', 'tentB', 'ragBlue', 'oRed'][i % 4]], mtl: ally ? '#e8c06c' : '#a9a49f', irs: [IRIS[d.eye ?? eye], '#ffffff'], und: S.und,
    cpe: S.cpe ?? CLOTHS[d.collar ?? (d.hatMat === 'oFurW' ? 'oFurW' : 'oFur')],
  };
  if (d.face === 'fM5' && !ally) c.lth = ['#4a3c38', '#8a6a42'];
  if (d.muffler && d.shawl) c.wrp = CLOTHS[d.shawl];
  if (d.bib) c.lth = ['#7a5140', '#c08a58'];
  const pal = Array.from({ length: 32 }, () => new THREE.Vector3(0.8, 0.8, 0.8));
  for (const [k, v] of Object.entries(c)) {
    const [a, b = a] = [v].flat();
    const A = hex(a), B = hex(b);
    pal[SLOT[k] * 2].set(A.r, A.g, A.b);
    pal[SLOT[k] * 2 + 1].set(B.r, B.g, B.b);
  }
  return { form, head, cell, parts, pal, scale: d.kid ? (d.scale ?? 0.7) / 0.7 : d.old || d.fem ? (d.scale ?? 0.94) / 0.94 : d.scale ?? 1, wide: d.wide ?? 1, blind: d.face === 'fO5' };
}

/** 턱 끝은 머리 뼈마디에서 이만큼 아래다(머리 단위) */
const CHIN = 0.024 / 0.246;
const ease = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** 아래 얼굴의 길이를 몸집에 맞춘다. tools/blender/base.py 의 squat 와 같은 셈이다 */
const squat = (y, k) => y - (1 - k) * 0.42 * ease(0, 0.42, y) * ease(1.06, 0.42, y);

const binds = {};
/** 몸집마다 뼈가 놓인 자리 */
const bindOf = (form, Bones) => (binds[form] ??= new Bones(cast.kinds.folk.forms[form]));

/** 고른 조각을 한 그물로 묶는다 */
export function assemble(rec, lod, Bones) {
  const K = cast.kinds.folk;
  const raw = cast.raw.buffer;
  const [lo, sz] = K.box;
  const ms = rec.parts.map((p) => [p, K.parts[`${p}/${lod}`]]).filter(([p, m]) => m || console.warn('없는 조각', p));
  const n = ms.reduce((a, [, m]) => a + m.n, 0);
  const t = ms.reduce((a, [, m]) => a + m.t, 0);
  const A = { P: new Uint16Array(n * 4), N: new Int16Array(n * 4), U: new Uint16Array(n * 2), B: new Uint8Array(n * 4), W: new Uint8Array(n * 4), X: new Uint8Array(n * 4), S: new Int16Array(n * 4) };
  const I = n > 65535 ? new Uint32Array(t * 3) : new Uint16Array(t * 3);
  const man = bindOf('man', Bones), me = bindOf(rec.form, Bones);
  // 살갗 무늬는 첫 칸에 맞춰 빚었으므로 이 사람의 칸으로 옮긴다
  const [fu, fv, fw, fh] = K.face, [cu, cv, cw, ch] = K.cells[rec.cell];
  let v = 0, k = 0;
  for (const [p, m] of ms) {
    const g = (T, o, c) => new T(raw, o, m.n * c);
    const P = g(Uint16Array, m.P, 4), X = g(Uint8Array, m.X, 4), U = g(Uint16Array, m.U, 2);
    const root = K.roots[p];
    if (root && (root === 'head' || rec.form !== 'man')) {
      // 머리와 소품은 남자 뼈대에 맞춰 빚었으므로 이 사람의 마디와 얼굴 길이로 옮긴다
      const b = man.id[root] * 3;
      const head = root === 'head', Hm = K.forms.man.H;
      const s = head ? K.forms[rec.form].H / K.forms.man.H : rec.form === 'kid' ? 0.72 : 1;
      for (let j = 0; j < 3; j++) {
        const a = man.bp[b + j], q = me.bp[b + j];
        for (let i = 0; i < m.n; i++) {
          let x = lo[j] + (P[i * 4 + j] / 65535) * sz[j] - a;
          if (head && j === 1) x = squat(x / Hm + CHIN, K.forms[rec.form].sq) * Hm - CHIN * Hm;
          x = x * s + q;
          A.P[(v + i) * 4 + j] = Math.round(((x - lo[j]) / sz[j]) * 65535);
        }
      }
    } else A.P.set(P, v * 4);
    A.N.set(g(Int16Array, m.N, 4), v * 4);
    A.B.set(g(Uint8Array, m.B, 4), v * 4);
    A.W.set(g(Uint8Array, m.W, 4), v * 4);
    A.X.set(X, v * 4);
    if (m.S !== undefined) A.S.set(g(Int16Array, m.S, 4), v * 4);
    for (let i = 0; i < m.n; i++) {
      const skin = X[i * 4] < 2;
      A.U[(v + i) * 2] = skin ? (cu + ((U[i * 2] / 65535 - fu) * cw) / fw) * 65535 + 0.5 : U[i * 2];
      A.U[(v + i) * 2 + 1] = skin ? (cv + ((U[i * 2 + 1] / 65535 - fv) * ch) / fh) * 65535 + 0.5 : U[i * 2 + 1];
    }
    const J = new Uint16Array(raw, m.I, m.t * 3);
    for (let i = 0; i < J.length; i++) I[k + i] = J[i] + v;
    v += m.n;
    k += J.length;
  }
  const G = new THREE.BufferGeometry();
  const at = (name, a, c, norm) => G.setAttribute(name, new THREE.BufferAttribute(a, c, norm).onUpload(drop));
  at('aP', A.P, 4, true);
  at('aN', A.N, 4, true);
  at('aU', A.U, 2, true);
  at('aB', A.B, 4, false);
  at('aW', A.W, 4, true);
  at('aX', A.X, 4, true);
  at('aS', A.S, 4, true);
  G.setIndex(new THREE.BufferAttribute(I, 1).onUpload(drop));
  G.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
  return { geo: G, lo, sz, S: 0, n, t };
}
