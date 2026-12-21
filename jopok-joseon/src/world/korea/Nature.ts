import type { KoreaGeo, KoreaWorldData } from './KoreaGeo';
import { vnoise } from './KoreaGeo';

/**
 * 팔도의 자연: 구운 지도 자료에 없는 샛강·지류와 호수·저수지.
 * 좌표는 위경도로 적어 두고, 불러올 때 같은 투영으로 옮겨 지형에 파 넣습니다.
 */

type River = KoreaWorldData['rivers'][number] & { ford?: boolean };

/** [이름, 너비, [[위도, 경도], ...] 발원 → 하구 (마지막 점은 큰 강·바다에 닿음)] */
const STREAMS: [string, string, number, [number, number][]][] = [
  ['hantan', '한탄강', 22, [[38.62, 127.33], [38.36, 127.28], [38.2, 127.2], [38.1, 127.1], [38.0, 127.06]]],
  ['nam', '남강', 26, [[35.62, 127.72], [35.42, 127.88], [35.27, 127.98], [35.19, 128.08], [35.3, 128.32], [35.38, 128.47]]],
  ['geumho', '금호강', 22, [[36.12, 129.18], [35.97, 128.93], [35.92, 128.72], [35.89, 128.58], [35.86, 128.46]]],
  ['hyeongsan', '형산강', 20, [[35.68, 129.18], [35.84, 129.21], [35.95, 129.3], [36.02, 129.4]]],
  ['taehwa', '태화강', 18, [[35.62, 129.05], [35.56, 129.22], [35.54, 129.32], [35.52, 129.42]]],
  ['mangyeong', '만경강', 22, [[35.98, 127.25], [35.88, 127.08], [35.88, 126.92], [35.86, 126.72]]],
  ['dongjin', '동진강', 18, [[35.58, 126.96], [35.68, 126.84], [35.75, 126.66]]],
  ['sapgyo', '삽교천', 18, [[36.58, 126.75], [36.72, 126.8], [36.86, 126.84], [36.95, 126.83]]],
  ['anseong', '안성천', 16, [[37.02, 127.32], [36.99, 127.12], [36.97, 126.92]]],
  ['jaeryeong', '재령강', 22, [[38.32, 125.7], [38.5, 125.75], [38.66, 125.86], [38.8, 125.92]]],
  ['daeryeong', '대령강', 22, [[40.3, 125.1], [40.0, 125.2], [39.78, 125.33], [39.62, 125.45]]],
  ['hongcheon', '홍천강', 18, [[37.74, 128.22], [37.69, 127.92], [37.7, 127.7], [37.66, 127.5]]],
  ['seom', '섬강', 16, [[37.5, 128.08], [37.36, 127.95], [37.3, 127.82], [37.27, 127.72]]],
  ['gyeongan', '경안천', 14, [[37.23, 127.22], [37.36, 127.27], [37.48, 127.3]]],
  ['miho', '미호천', 18, [[36.88, 127.56], [36.72, 127.47], [36.6, 127.38], [36.47, 127.28]]],
  ['gap', '갑천', 16, [[36.2, 127.3], [36.33, 127.36], [36.43, 127.4], [36.5, 127.38]]],
  ['hwang', '황강', 18, [[35.68, 127.86], [35.58, 128.05], [35.56, 128.2], [35.55, 128.35]]],
  ['naeseong', '내성천', 18, [[36.86, 128.62], [36.72, 128.5], [36.63, 128.36], [36.58, 128.27]]],
  ['banbyeon', '반변천', 18, [[36.34, 129.12], [36.45, 128.98], [36.55, 128.8], [36.56, 128.72]]],
  ['seongcheon', '성천강', 22, [[40.22, 127.38], [40.02, 127.48], [39.9, 127.55], [39.8, 127.62]]],
  ['tamjin', '탐진강', 16, [[34.86, 126.95], [34.72, 126.9], [34.64, 126.88], [34.54, 126.86]]],
  ['osip', '오십천', 14, [[37.3, 129.06], [37.38, 129.12], [37.44, 129.18]]],
  ['namdae', '남대천', 14, [[37.68, 128.74], [37.74, 128.86], [37.77, 128.95]]],
  ['yeseong2', '예성강 지류 · 남천', 14, [[38.55, 126.4], [38.38, 126.35], [38.22, 126.32]]],
];

export interface Lake {
  name: string;
  x: number;
  z: number;
  r: number;
  level: number;
  depth: number;
  ph: number[];
  sx: number;
  sz: number;
}

/** [이름, 위도, 경도, 반지름(월드 단위), 가로·세로 비] — 1791년에 있던 호수·못·저수지 */
const LAKES: [string, number, number, number, number][] = [
  ['천지', 42.006, 128.056, 46, 1.2],
  ['백록담', 33.361, 126.533, 14, 1],
  ['경포호', 37.796, 128.907, 52, 0.8],
  ['화진포', 38.472, 128.44, 44, 1.3],
  ['송지호', 38.335, 128.52, 24, 1],
  ['영랑호', 38.215, 128.578, 28, 1.1],
  ['청초호', 38.19, 128.587, 24, 0.9],
  ['의림지', 37.172, 128.211, 18, 1],
  ['벽골제', 35.769, 126.846, 38, 1.6],
  ['공검지', 36.537, 128.177, 18, 1.2],
  ['합덕제', 36.79, 126.78, 20, 1.4],
  ['황지', 37.164, 128.986, 9, 1],
  ['연지(함흥)', 39.93, 127.5, 16, 1],
  ['광한루 연못', 35.403, 127.38, 10, 1.5],
];

export function extraRivers(geo: KoreaGeo): River[] {
  const out: River[] = [];
  const base = geo.data.rivers.slice();
  for (const [id, name, width, pts] of STREAMS) {
    const P = pts.map(([lat, lon]) => geo.project(lat, lon));
    // 하구: 가장 가까운 큰 강 줄기 점에 붙임
    const [ex, ez] = P[P.length - 1];
    let join: { x: number; z: number; level: number } | null = null, jd = 900;
    for (const r of base) {
      for (let i = 0; i < r.pts.length / 2; i++) {
        const d = Math.hypot(r.pts[i * 2] - ex, r.pts[i * 2 + 1] - ez);
        if (d < jd) {
          jd = d;
          join = { x: r.pts[i * 2], z: r.pts[i * 2 + 1], level: r.levels[i] };
        }
      }
    }
    if (join) P[P.length - 1] = [join.x, join.z];
    // 촘촘히 + 굽이
    const path: number[] = [];
    let total = 0;
    for (let s = 0; s < P.length - 1; s++) {
      const [ax, az] = P[s], [bx, bz] = P[s + 1];
      const L = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.ceil(L / 45));
      const nx = -(bz - az) / L, nz = (bx - ax) / L;
      for (let k = 0; k < n; k++) {
        const t = k / n;
        const amp = Math.min(60, L * 0.08) * Math.sin(Math.PI * t);
        const w = (vnoise((total + t * L) / 160, id.length * 3.1, 11) - 0.5) * 2 * amp;
        path.push(ax + (bx - ax) * t + nx * w, az + (bz - az) * t + nz * w);
      }
      total += L;
    }
    path.push(P[P.length - 1][0], P[P.length - 1][1]);
    const n = path.length / 2;
    // 수위: 발원에서 하구로 내려가기만
    const levels: number[] = [];
    let lv = Infinity;
    for (let i = 0; i < n; i++) {
      const h = geo.demAt(path[i * 2], path[i * 2 + 1]);
      lv = Math.min(lv, h - 1.6);
      levels.push(lv);
    }
    const floor = join ? join.level : geo.seaY;
    for (let i = 0; i < n; i++) levels[i] = Math.max(levels[i], floor + (n - 1 - i) * 0.02);
    for (let i = 1; i < n; i++) levels[i] = Math.min(levels[i], levels[i - 1]);
    const widths: number[] = [];
    for (let i = 0; i < n; i++) widths.push(width * (0.55 + 0.45 * (i / (n - 1))));
    out.push({ id, name, hanja: name, width, pts: path, levels, widths, ford: true });
  }
  return out;
}

export function buildLakes(geo: KoreaGeo): Lake[] {
  const out: Lake[] = [];
  for (const [name, lat, lon, r, aspect] of LAKES) {
    let [x, z] = geo.project(lat, lon);
    // 산정 호수는 지도 봉우리 자리에
    const peak = name === '천지' ? '백두산' : name === '백록담' ? '한라산' : null;
    const pk = peak ? geo.data.peaks.find((q) => q.name === peak) : null;
    if (pk) {
      x = pk.x;
      z = pk.z;
    }
    if (geo.inHanyang(x, z, 50)) continue;
    const ph = [name.length * 1.7, name.charCodeAt(0) * 0.013, name.charCodeAt(name.length - 1) * 0.021];
    const sx = Math.sqrt(aspect), sz = 1 / Math.sqrt(aspect);
    let rim = Infinity;
    for (let a = 0; a < 24; a++) {
      const ang = (a / 24) * Math.PI * 2;
      rim = Math.min(rim, geo.demAt(x + Math.sin(ang) * r * sx * 1.35, z + Math.cos(ang) * r * sz * 1.35));
    }
    const level = Math.max(geo.seaY + 0.35, Math.min(rim, geo.demAt(x, z) + 1.2) - 0.35);
    out.push({ name, x, z, r, level, depth: 1.6 + r / 18, ph, sx, sz });
  }
  return out;
}

/** 호숫가 정규 거리 (1 = 물가) */
export function lakeQ(l: Lake, x: number, z: number): number {
  const dx = (x - l.x) / l.sx, dz = (z - l.z) / l.sz;
  const a = Math.atan2(dx, dz);
  const rr = l.r * (1 + 0.18 * Math.sin(3 * a + l.ph[0]) + 0.1 * Math.sin(5 * a + l.ph[1]) + 0.06 * Math.sin(8 * a + l.ph[2]));
  return Math.hypot(dx, dz) / rr;
}
