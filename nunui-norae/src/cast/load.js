import * as THREE from 'three';
import { MESH, META, PICS } from '../assets/cast.js';
import { unpack } from './unpack.js';

const bytes = (s) => {
  const b = atob(s);
  const a = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
  return a;
};
const inflate = async (s) => new Uint8Array(await new Response(new Blob([bytes(s)]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());

/** 그래픽 카드에 올린 뒤에는 이쪽 사본을 버려 기억 자리를 아낀다. BufferAttribute 의 onUpload 에 건다 */
export const drop = function () {
  this.array = null;
};

/** moods 는 표정과 입모양의 표. 한 줄이 꼭짓점 하나, 칸 하나가 모양 하나다 */
export const cast = { kinds: META.kinds, mo: META.mo, pics: {}, geo: {}, raw: null, moods: null };

const picture = async (s, name) => {
  const im = await createImageBitmap(new Blob([bytes(s)], { type: 'image/webp' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const t = new THREE.Texture(im);
  t.flipY = false;
  t.colorSpace = THREE.NoColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = /face|msk/.test(name) ? 2 : 8;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  t.onUpdate = () => im.close();
  return t;
};

/** 눌러 담은 그물 하나를 편다. 살펴볼 것이 있으면 처음 그리기 전에 본다. 그린 뒤에는 배열이 비워진다 */
export function geometry(m) {
  const b = cast.raw.buffer;
  const g = new THREE.BufferGeometry();
  const at = (name, T, o, n, norm) => g.setAttribute(name, new THREE.BufferAttribute(new T(b, o, m.n * n), n, norm).onUpload(drop));
  at('aP', Uint16Array, m.P, 4, true);
  at('aN', Int16Array, m.N, 4, true);
  at('aU', Uint16Array, m.U, 2, true);
  at('aB', Uint8Array, m.B, 4, false);
  at('aW', Uint8Array, m.W, 4, true);
  at('aX', Uint8Array, m.X, 4, true);
  if (m.S !== undefined) at('aS', Int16Array, m.S, 4, true);
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(b, m.I, m.t * 3), 1).onUpload(drop));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
  return g;
}

/** 무손실로 따로 담은 얼굴 칸을 마을 사람 그림판에 올린다 */
export function seal(gl) {
  const { folk, folkface } = cast.pics;
  gl.copyTextureToTexture(folkface, folk, null, new THREE.Vector2(0, 0));
  folkface.dispose();
  folkface.image.close();
  delete cast.pics.folkface;
}

export async function loadCast(rest = null) {
  const names = Object.keys(PICS);
  const [raw, ...pics] = await Promise.all([inflate(MESH), ...names.map((n) => picture(PICS[n], n))]);
  cast.raw = await unpack(raw, META.kinds, META.bytes, META.mo, rest);
  const { at, w, h, names: K } = META.mo;
  cast.moods = new THREE.DataTexture(new Int16Array(cast.raw.buffer, at, w * K.length * h * 4), w * K.length, h, THREE.RGBAIntegerFormat, THREE.ShortType);
  cast.moods.onUpdate = (t) => (t.image.data = null);
  cast.moods.internalFormat = 'RGBA16I';
  cast.moods.needsUpdate = true;
  names.forEach((n, i) => (cast.pics[n] = pics[i]));
  return cast;
}
