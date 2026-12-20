import * as THREE from 'three';

/**
 * 현판·깃발용 한자 텍스처.
 * 캔버스에 붓글씨 느낌의 굵은 명조 계열 글꼴로 한자를 쓰고, 키별로 캐시합니다.
 * 웹폰트가 늦게 로드되면 document.fonts.ready 이후 한 번 다시 그립니다.
 */

const FONT_STACK = '"Noto Serif KR","Noto Serif CJK KR","Batang","바탕","SimSun",serif';

export interface HanjaOpts {
  vertical?: boolean;
  fg?: string;
  bg?: string;
  border?: string;
  size?: number;
}

interface InternalOpts extends HanjaOpts {
  /** 세로 텍스처의 최소 세로/가로 비 (깃발용) */
  tall?: number;
}

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const texCache = new Map<string, THREE.CanvasTexture>();
const matCache = new Map<string, THREE.MeshStandardMaterial>();

function makeCanvas(w: number, h: number): { canvas: HTMLCanvasElement | OffscreenCanvas; g: Ctx2D | null } {
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return { canvas: c, g: c.getContext('2d') };
  }
  const oc = new OffscreenCanvas(w, h);
  return { canvas: oc, g: oc.getContext('2d') };
}

function buildTexture(text: string, o: InternalOpts): THREE.CanvasTexture {
  const vertical = !!o.vertical;
  const fg = o.fg ?? '#f0e2b0';
  const bg = o.bg ?? '#2a1d13';
  const border = o.border ?? '#9c7a3c';
  const size = Math.max(32, Math.round(o.size ?? 128));
  const chars = Array.from(text.length ? text : ' ');
  const n = chars.length;
  const pad = Math.round(size * 0.38);
  const gap = Math.round(size * 0.1);
  let W = vertical ? size + pad * 2 : n * size + (n - 1) * gap + pad * 2;
  let H = vertical ? n * size + (n - 1) * gap + pad * 2 : size + pad * 2;
  if (vertical && o.tall && H / W < o.tall) H = Math.round(W * o.tall);
  W = Math.max(8, W);
  H = Math.max(8, H);

  const { canvas, g } = makeCanvas(W, H);

  const draw = (): void => {
    if (!g) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    // 바탕의 은은한 결 (목판·천)
    g.globalAlpha = 0.06;
    g.fillStyle = '#000000';
    for (let y = 0; y < H; y += Math.max(3, Math.round(size * 0.05))) {
      g.fillRect(0, y, W, Math.max(1, Math.round(size * 0.012)));
    }
    g.globalAlpha = 1;
    if (border !== 'none') {
      const lw = Math.max(2, size * 0.1);
      g.strokeStyle = border;
      g.lineWidth = lw;
      g.strokeRect(lw / 2, lw / 2, W - lw, H - lw);
      g.lineWidth = Math.max(1, size * 0.025);
      const ins = lw * 1.6;
      g.strokeRect(ins, ins, W - ins * 2, H - ins * 2);
    }
    g.fillStyle = fg;
    g.strokeStyle = fg;
    g.lineJoin = 'round';
    g.lineWidth = Math.max(1, size * 0.025);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `900 ${Math.round(size * 0.84)}px ${FONT_STACK}`;
    g.shadowColor = 'rgba(0,0,0,0.35)';
    g.shadowBlur = size * 0.04;
    g.shadowOffsetX = size * 0.015;
    g.shadowOffsetY = size * 0.015;
    const totalV = n * size + (n - 1) * gap;
    for (let i = 0; i < n; i++) {
      let cx: number;
      let cy: number;
      if (vertical) {
        cx = W / 2;
        cy = (H - totalV) / 2 + i * (size + gap) + size / 2;
      } else {
        cx = pad + i * (size + gap) + size / 2;
        cy = H / 2;
      }
      // 획을 한 번 더 둘러 붓 자국처럼 굵게
      g.strokeText(chars[i], cx, cy + size * 0.03);
      g.fillText(chars[i], cx, cy + size * 0.03);
    }
    g.shadowColor = 'rgba(0,0,0,0)';
    g.shadowBlur = 0;
  };
  draw();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.userData.aspect = W / H;
  tex.needsUpdate = true;

  if (typeof document !== 'undefined' && document.fonts && document.fonts.status !== 'loaded') {
    document.fonts.ready
      .then(() => {
        draw();
        tex.needsUpdate = true;
      })
      .catch(() => undefined);
  }
  return tex;
}

/** 한자 텍스처 (키별 캐시). userData.aspect = 가로/세로 */
export function hanjaTexture(
  text: string,
  opts?: { vertical?: boolean; fg?: string; bg?: string; border?: string; size?: number },
): THREE.CanvasTexture {
  const o: InternalOpts = { ...(opts ?? {}) };
  const key = JSON.stringify(['t', text, !!o.vertical, o.fg ?? '', o.bg ?? '', o.border ?? '', o.size ?? 0]);
  let t = texCache.get(key);
  if (!t) {
    t = buildTexture(text, o);
    texCache.set(key, t);
  }
  return t;
}

/** 현판 머티리얼 — 짙은 목판 바탕에 금빛 글씨. userData.aspect = 가로/세로 */
export function plaqueMaterial(text: string, vertical = false): THREE.MeshStandardMaterial {
  const key = `plaque|${text}|${vertical ? 1 : 0}`;
  let m = matCache.get(key);
  if (!m) {
    const tex = hanjaTexture(text, { vertical, fg: '#f0e0a8', bg: '#26190f', border: '#b08a45', size: 128 });
    m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.72, metalness: 0.0 });
    m.name = `plaque_${text}`;
    m.userData.aspect = tex.userData.aspect as number;
    matCache.set(key, m);
  }
  return m;
}

/** 주막 깃발 머티리얼 — 흰 무명천에 먹글씨, 양면. userData.aspect = 가로/세로 */
export function bannerMaterial(text: string): THREE.MeshStandardMaterial {
  const key = `banner|${text}`;
  let m = matCache.get(key);
  if (!m) {
    const tKey = JSON.stringify(['banner', text]);
    let tex = texCache.get(tKey);
    if (!tex) {
      tex = buildTexture(text, { vertical: true, fg: '#17130f', bg: '#efe8d6', border: '#b8402e', size: 160, tall: 2.2 });
      texCache.set(tKey, tex);
    }
    m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
    m.name = `banner_${text}`;
    m.userData.aspect = tex.userData.aspect as number;
    matCache.set(key, m);
  }
  return m;
}
