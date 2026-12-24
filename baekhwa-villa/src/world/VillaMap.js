import * as THREE from 'three';
import { GeoBuilder } from './Builder.js';
import { SashWindow } from './SashWindow.js';
import { ps1, screenMaterial, LightRig, tvMaterial } from '../engine/PS1Material.js';

/**
 * 백화빌라 전체를 한 씬에 짓는다.
 *
 *   x →  동쪽(계단)      z →  남쪽(경비실)      y ↑
 *   1층  y=0    로비 x0..7 z0..4  /  경비실 x0.4..4.4 z4.12..7.2
 *   2층  y=3    계단실 앞 홀 x5.2..7  /  복도 x-7.5..5.2 z1.4..3.1
 *   지하 y=-3   보일러실 x-3.5..7 z0..7.5 (가운데 저수조를 한 바퀴 도는 구조)  /  제단 x-9..-3.62
 *
 * 2층 복도는 1층 현관(x=0)보다 7.5m 더 서쪽으로 뻗어 있다. 건물 밖이어야 할 자리다.
 * 옆 건물과 터서 이어 붙인 것이고, 404호가 그 끝에 있다.
 */
const S0 = 7;
const S1 = 9.7;
const S2 = 11.2;

export class VillaMap {
  constructor(scene, T, monitorTexture) {
    this.scene = scene;
    this.T = T;
    this.root = new THREE.Group();
    scene.add(this.root);
    this.colliders = [];
    this.floors = [];
    this.spots = {};
    this.doors = {};
    this.props = {};
    this.desk = {};
    this.rig = new LightRig();
    this.time = 0;

    const M = {};
    for (const k of [
      'wallLobby', 'wallCorridor', 'wallStair', 'wallBasement', 'wallOffice', 'floorLobby', 'floorCorridor', 'floorOffice', 'floorBasement',
      'stepIron', 'stepStone', 'ceil', 'ceilBasement', 'door101', 'door102', 'door201', 'door202', 'door401', 'doorOffice', 'door3', 'doorIron',
      'mailbox', 'metal', 'metalDark', 'rust', 'board', 'villaPlate', 'brick', 'blockWall', 'asphalt', 'desk', 'deskFront', 'paperEdge', 'calendar',
      'bed', 'fridge', 'cabinet', 'uniform', 'boxCard', 'pipe', 'pipeRed', 'boiler', 'furnace', 'fuseBox', 'gauge', 'valve', 'water', 'luggage',
      'luggage2', 'cloth', 'clothMark', 'portrait', 'idWall', 'candle', 'salt', 'brass', 'rubberShoe', 'robe', 'windowDark',
      'windowLit', 'windowBoard', 'banner', 'signLit', 'meters', 'bins', 'sack', 'tvFront', 'tvWood', 'policeTape', 'studio', 'binNote',
      'flyer',
    ]) M[k] = ps1({ map: T[k], name: k });
    M.gate = ps1({ map: T.gate, dither: 0.998, side: THREE.DoubleSide, name: 'gate' });
    M.bars = ps1({ map: T.bars, cut: 0.5, side: THREE.DoubleSide, name: 'bars' });
    M.glass = ps1({ map: T.glass, dither: 0.95, affine: 0, side: THREE.DoubleSide, name: 'glass' });
    M.black = ps1({ color: [0.01, 0.01, 0.012], name: 'black' });
    M.redPaint = ps1({ color: [0.42, 0.05, 0.04], name: 'red' });
    M.plastic = ps1({ color: [0.52, 0.49, 0.4], name: 'plastic' });
    M.darkPlastic = ps1({ color: [0.09, 0.09, 0.085], name: 'darkPlastic' });
    M.streetGlow = ps1({ map: T.windowDark, emit: [0.35, 0.3, 0.22], name: 'streetGlow' });
    M.plates = {};
    for (const k in T.plates) M.plates[k] = ps1({ map: T.plates[k] });
    M.plates['401'].uniforms.uEmit.value.setScalar(0.08);
    this.M = M;
    this.monitorTexture = monitorTexture;

    this.buildLobby();
    this.buildOffice();
    this.buildStairs();
    this.buildSecondFloor();
    this.buildAlley();
    this.buildBasement();
    this.buildAltar();
    this.buildStreetFront();
    this.buildExteriorSet();
    this.buildBroadcast();
    this.buildEventProps();
    this.buildCameras();
    this.buildNav();
  }

  // ───────── 공용 도구 ─────────

  collide(x0, x1, z0, z1, y0, y1, tag = null) {
    const c = { x0, x1, z0, z1, y0, y1, on: true, tag };
    this.colliders.push(c);
    return c;
  }

  walk(x0, x1, z0, z1, h, surface = 'concrete', zone = '') {
    this.floors.push({ x0, x1, z0, z1, h, surface, zone });
  }

  /** 벽 메시와 충돌 상자를 함께 만든다. 바닥까지 뚫린 구멍만 지나갈 수 있다. */
  wall(b, mat, x0, z0, x1, z1, y0, y1, o = {}) {
    b.wall(mat, x0, z0, x1, z1, y0, y1, o);
    if (o.solid === false) return;
    const L = Math.hypot(x1 - x0, z1 - z0);
    const dx = (x1 - x0) / L;
    const dz = (z1 - z0) / L;
    const nx = -dz;
    const nz = dx;
    const base = o.base ?? y0;
    const gaps = (o.holes ?? []).filter((h) => h[2] <= base + 0.2).sort((p, q) => p[0] - q[0]);
    const seg = (ua, ub) => {
      if (ub - ua < 0.01) return;
      const ax = x0 + dx * ua;
      const az = z0 + dz * ua;
      const bx = x0 + dx * ub;
      const bz = z0 + dz * ub;
      const t = 0.1;
      this.collide(Math.min(ax, bx, ax - nx * t, bx - nx * t), Math.max(ax, bx, ax - nx * t, bx - nx * t), Math.min(az, bz, az - nz * t, bz - nz * t), Math.max(az, bz, az - nz * t, bz - nz * t), y0, y1);
    };
    let u = 0;
    for (const g of gaps) {
      seg(u, g[0]);
      u = g[1];
    }
    seg(u, L);
  }

  spot(id, osd, box, o = {}) {
    this.spots[id] = { id, osd, box, range: o.range ?? 1.9, on: o.on ?? true };
    return this.spots[id];
  }

  /** 벽에 붙은 고정 문. n은 문이 바라보는 방향 */
  staticDoor(b, mat, plate, cx, cz, y, n, w = 0.9, h = 2.05) {
    const F = this.M.metalDark;
    const t = 0.035;
    if (n === 'z+' || n === 'z-') {
      const s = n === 'z+' ? 1 : -1;
      b.box({ front: s > 0 ? mat : null, back: s < 0 ? mat : null, side: null }, cx, y + h / 2, cz + s * t * 0.5, w, h, t, { cell: 0.7 });
      for (const k of [-1, 1]) b.box(F, cx + k * (w / 2 + 0.035), y + h / 2 + 0.02, cz + s * 0.03, 0.07, h + 0.04, 0.06, { cell: 1 });
      b.box(F, cx, y + h + 0.035, cz + s * 0.03, w + 0.14, 0.07, 0.06, { cell: 1 });
      if (plate) b.box({ front: s > 0 ? plate : null, back: s < 0 ? plate : null, side: this.M.plastic }, cx, y + h + 0.19, cz + s * 0.02, 0.3, 0.15, 0.03);
    } else {
      const s = n === 'x+' ? 1 : -1;
      b.box({ right: s > 0 ? mat : null, left: s < 0 ? mat : null, side: null }, cx + s * t * 0.5, y + h / 2, cz, t, h, w, { cell: 0.7 });
      for (const k of [-1, 1]) b.box(F, cx + s * 0.03, y + h / 2 + 0.02, cz + k * (w / 2 + 0.035), 0.06, h + 0.04, 0.07, { cell: 1 });
      b.box(F, cx + s * 0.03, y + h + 0.035, cz, 0.06, 0.07, w + 0.14, { cell: 1 });
      if (plate) b.box({ right: s > 0 ? plate : null, left: s < 0 ? plate : null, side: this.M.plastic }, cx + s * 0.02, y + h + 0.19, cz, 0.03, 0.15, 0.3);
    }
  }

  /** 경첩이 있는 문. leaf는 경첩에서 문 끝까지의 방향 [dx,dz] */
  hingedDoor(id, o) {
    const g = new THREE.Group();
    g.position.set(o.hinge[0], o.hinge[1], o.hinge[2]);
    const b = new GeoBuilder(0.7);
    const w = o.width;
    const h = o.height;
    const t = o.thick ?? 0.04;
    const [dx, dz] = o.leaf;
    if (dx) {
      const m = o.flip ? { front: o.back ?? o.mat, back: o.mat } : { front: o.mat, back: o.back ?? o.mat };
      b.box({ ...m, side: o.edge ?? this.M.metalDark }, (dx * w) / 2, h / 2, 0, w, h, t);
    } else {
      const m = o.flip ? { right: o.back ?? o.mat, left: o.mat } : { right: o.mat, left: o.back ?? o.mat };
      b.box({ ...m, side: o.edge ?? this.M.metalDark }, 0, h / 2, (dz * w) / 2, t, h, w);
    }
    if (o.build) o.build(b);
    b.build(g);
    this.root.add(g);
    const door = {
      id, group: g, open: 0, target: 0, speed: o.speed ?? 1.4, max: o.max ?? 1.5, sign: o.sign ?? 1,
      collider: o.collider ? this.collide(...o.collider, id) : null,
    };
    this.doors[id] = door;
    return door;
  }

  setDoor(id, open, instant = false) {
    const d = this.doors[id];
    if (!d) return;
    d.target = open;
    if (instant) d.open = open;
    if (d.collider) d.collider.on = open < 0.35;
  }

  mesh(b, parent = this.root) {
    const g = b.build();
    parent.add(g);
    return g;
  }

  fluoro(name, x, y, z, along, o) {
    const m = ps1({ color: [0.92, 1, 0.92], emit: 1, fog: 0.75 });
    const b = new GeoBuilder();
    const sx = along === 'x' ? 1.1 : 0.12;
    const sz = along === 'x' ? 0.12 : 1.1;
    b.box(this.M.metalDark, x, y - 0.02, z, sx + 0.08, 0.04, sz + 0.08, { skip: ['top'] });
    b.box(m, x, y - 0.065, z, sx, 0.05, sz, { skip: ['top'] });
    this.mesh(b);
    return this.rig.add({ name, pos: [x, y - 0.25, z], color: [0.72, 0.98, 0.8], range: 5.4, mode: 'fluoro', fixture: m, ...o });
  }

  // ───────── 1층 로비 ─────────

  buildLobby() {
    const M = this.M;
    const b = new GeoBuilder();
    b.floor(M.floorLobby, 0, 7, 0, 4, 0);
    b.ceil(M.ceil, 0, 7, 0, 4, 2.6);
    this.walk(-0.2, 7.05, 0, 4, 0, 'tile', 'lobby');
    this.wall(b, M.wallLobby, 0, 0, 7, 0, 0, 2.6);
    this.wall(b, M.wallLobby, 7, 4, 0, 4, 0, 2.6, { holes: [[0.955, 1.845, 0, 2.05], [2.75, 3.6, 0, 2.05], [4, 6, 0.95, 1.95]] });
    this.wall(b, M.wallLobby, 0, 4, 0, 0, 0, 2.6, { holes: [[1.2, 2.8, 0, 2.15]] });
    this.wall(b, M.wallLobby, 7, 0, 7, 4, 0, 2.6, { holes: [[0, 1.4, 0, 2.6], [1.6, 3, 0, 2.6]] });

    // 현관문: 쇠틀 유리문 두 짝
    b.box(M.metalDark, 0.02, 2.19, 2, 0.12, 0.08, 1.72);
    for (const z of [1.17, 2.83]) b.box(M.metalDark, 0.02, 1.08, z, 0.12, 2.16, 0.07);
    const gateSide = M.metalDark;
    this.hingedDoor('gateL', { hinge: [0.02, 0.01, 1.21], width: 0.79, height: 2.13, leaf: [0, 1], mat: M.gate, back: M.gate, edge: gateSide, sign: -1, max: 1.75 });
    this.hingedDoor('gateR', { hinge: [0.02, 0.01, 2.79], width: 0.79, height: 2.13, leaf: [0, -1], mat: M.gate, back: M.gate, edge: gateSide, sign: 1, max: 1.75 });
    this.gateBlock = this.collide(-0.1, 0.12, 1.2, 2.8, 0, 2.2, 'gate');
    // 안쪽에서 감아 둔 쇠사슬
    const chain = new GeoBuilder();
    for (let i = 0; i < 9; i++) {
      const z = 1.82 + i * 0.045;
      const y = 1.02 + Math.sin((i / 8) * Math.PI) * -0.07;
      chain.box(M.metal, 0.1, y, z, i % 2 ? 0.05 : 0.02, i % 2 ? 0.02 : 0.05, 0.05);
    }
    chain.box(M.brass, 0.12, 0.9, 2.0, 0.035, 0.07, 0.06);
    this.props.gateChain = this.mesh(chain);

    // 우편함, 게시판, 동판
    b.box({ front: M.mailbox, side: M.metal }, 3.4, 1.36, 0.08, 2.0, 0.92, 0.16, { cell: 0.5 });
    b.box({ front: M.board, side: M.metalDark }, 1.3, 1.5, 0.03, 1.4, 1.02, 0.05, { cell: 0.7 });
    b.box({ right: M.villaPlate, side: M.brass }, 0.03, 1.65, 0.62, 0.04, 0.36, 0.9, { cell: 0.5 });
    this.spot('mailbox', 'MAILBOX', [2.4, 0.9, -0.1, 4.4, 1.85, 0.25]);
    this.spot('board', 'NOTICE', [0.6, 1.0, -0.1, 2.0, 2.05, 0.15]);
    this.spot('gate', 'DOOR', [-0.1, 0, 1.2, 0.2, 2.1, 2.8], { range: 1.7 });
    this.collide(2.4, 4.4, 0, 0.17, 0.9, 1.9);

    this.staticDoor(b, M.door101, M.plates['101'], 5.75, 0, 0, 'z+');
    // 102호. 비어 있다는 방이지만 문은 열린다
    for (const k of [-1, 1]) b.box(M.metalDark, 5.6 + k * 0.485, 1.04, 3.98, 0.07, 2.08, 0.1);
    b.box(M.metalDark, 5.6, 2.09, 3.98, 1.04, 0.08, 0.1);
    b.box({ back: M.plates['102'], side: M.plastic }, 5.6, 2.24, 3.98, 0.3, 0.15, 0.03);
    b.floor(M.floorOffice, 4.7, 6.6, 4, 5.8, 0);
    b.wall(M.wallOffice, 6.6, 5.8, 4.7, 5.8, 0, 2.4);
    b.wall(M.wallOffice, 4.7, 5.8, 4.7, 4.12, 0, 2.4);
    b.wall(M.wallOffice, 6.6, 4.12, 6.6, 5.8, 0, 2.4);
    b.wall(M.black, 4.7, 4.12, 6.6, 4.12, 0, 2.4, { holes: [[0.455, 1.345, 0, 2.05]] });
    b.ceil(M.black, 4.7, 6.6, 4.12, 5.8, 2.4);
    b.box({ top: M.cloth, side: M.boxCard }, 5.0, 0.06, 5.3, 0.5, 0.12, 0.8);
    b.box(M.boxCard, 6.2, 0.2, 5.5, 0.5, 0.4, 0.4);
    this.hingedDoor('door102', { hinge: [5.155, 0.005, 4.02], width: 0.89, height: 2.04, leaf: [1, 0], mat: M.door102, back: M.metalDark, flip: true, sign: -1, max: 1.35, speed: 1.6 });
    this.collide(5.1, 6.1, 4.0, 4.12, 0, 2.1);
    this.rig.add({ name: 'room102', pos: [5.7, 1.6, 4.9], color: [0.42, 0.48, 0.56], range: 2.6, mains: false, on: false, min: [4.6, -0.1, 3.0], max: [6.7, 2.45, 5.9] });
    this.spot('door101', 'DOOR', [5.3, 0, -0.1, 6.2, 2.05, 0.15]);
    this.flyer('flyer101', 6.17, 1.3, 0.075);
    this.spot('door102', 'DOOR', [5.15, 0, 3.85, 6.05, 2.05, 4.1]);

    // 소화기, 분리수거함
    b.tube(M.redPaint, [6.72, 0, 3.72], [6.72, 0.46, 3.72], 0.085, 7, { capEnd: true, capMat: M.darkPlastic });
    b.box({ back: M.bins, side: M.darkPlastic, top: M.darkPlastic }, 0.68, 0.35, 3.76, 1.1, 0.7, 0.4, { cell: 0.4 });
    for (const [x, t] of [[0.32, 0], [0.68, 0.05], [1.04, 0]]) b.box(M.darkPlastic, x, 0.72 + t * 0.6, 3.76 + t, 0.34, 0.045, 0.42);
    b.box({ back: M.binNote, side: null }, 0.68, 1.32, 3.985, 0.52, 0.36, 0.02);
    this.collide(0.1, 1.28, 3.28, 3.95, 0, 0.9);
    this.spot('bins', 'TRASH', [0.1, 0, 3.25, 1.28, 0.95, 3.95]);
    // 함 앞에 가지런히 놓이는 흰 봉투. 밤마다 개수가 다르다
    const plastic = [ps1({ color: [0.72, 0.71, 0.66] }), ps1({ color: [0.58, 0.58, 0.55] })];
    this.props.bags = [];
    for (let i = 0; i < 5; i++) {
      const g = new GeoBuilder();
      const bag = plastic[i % 2];
      g.taper(bag, 0, 0, 0.12, 0, [0.13, 0.17], [0.165, 0.19]).taper(bag, 0, 0.12, 0.2, 0, [0.165, 0.19], [0.05, 0.05]).taper(bag, 0, 0.2, 0.26, 0, [0.025, 0.025], [0.09, 0.04]);
      const m = this.mesh(g);
      m.position.set(0.24 + i * 0.225, 0, 3.4);
      m.rotation.y = i * 0.03;
      this.props.bags.push(m);
    }
    b.box(M.metalDark, 0.35, 0.03, 0.5, 0.5, 0.06, 0.62);
    // 노출 배관
    b.tube(M.pipe, [0.1, 2.42, 0.12], [6.95, 2.42, 0.12], 0.05, 6);
    b.tube(M.pipe, [6.86, 0, 3.86], [6.86, 2.6, 3.86], 0.045, 6);
    this.mesh(b);
    this.fluoro('lobby', 3.5, 2.6, 2.05, 'x', { min: [-0.1, -0.2, -0.05], max: [8.8, 2.7, 4.02], gain: 1.25, range: 6.8 });
  }

  // ───────── 경비실 ─────────

  buildOffice() {
    const M = this.M;
    const T = this.T;
    const b = new GeoBuilder();
    const [x0, x1, z0, z1, h] = [0.4, 4.4, 4.12, 7.2, 2.4];
    b.floor(M.floorOffice, x0, x1, z0, z1, 0, 1.6);
    b.ceil(M.ceil, x0, x1, z0, z1, h);
    this.walk(x0, x1, 3.9, z1, 0, 'lino', 'office');
    // 로비를 향한 벽: 창과 문
    this.wall(b, M.wallOffice, x0, z0, x1, z0, 0, h, { holes: [[0.6, 2.6, 0.95, 1.95], [3, 3.85, 0, 2.05]] });
    this.wall(b, M.wallOffice, x1, z1, x0, z1, 0, h);
    this.wall(b, M.wallOffice, x0, z1, x0, z0, 0, h);
    this.wall(b, M.wallOffice, x1, z0, x1, z1, 0, h);
    // 창틀과 문틀의 두께
    b.quad(M.metal, [1, 0.95, 4.12], [3, 0.95, 4.12], [3, 0.95, 4], [1, 0.95, 4]);
    b.quad(M.metal, [1, 1.95, 4], [3, 1.95, 4], [3, 1.95, 4.12], [1, 1.95, 4.12]);
    for (const x of [1.0, 3.0]) b.box(M.metal, x, 1.45, 4.06, 0.05, 1.0, 0.1);
    b.box(M.metal, 2, 0.965, 4.06, 2.04, 0.04, 0.16);
    this.sash = new SashWindow(this);
    for (const x of [3.38, 4.27]) b.box(M.metalDark, x, 1.03, 4.06, 0.06, 2.06, 0.18);
    b.box(M.metalDark, 3.825, 2.08, 4.06, 0.95, 0.07, 0.18);
    this.hingedDoor('office', { hinge: [4.24, 0.01, 4.05], width: 0.82, height: 2.03, leaf: [-1, 0], mat: M.doorOffice, sign: -1, max: 1.7, collider: [3.4, 4.25, 3.98, 4.12, 0, 2.1] });

    // 책상
    b.box({ top: M.desk, side: M.deskFront }, 2, 0.71, 4.54, 2.3, 0.06, 0.82, { cell: 0.6 });
    b.box(M.deskFront, 2, 0.34, 4.2, 2.2, 0.68, 0.04, { cell: 0.8 });
    for (const x of [0.92, 3.08]) b.box(M.deskFront, x, 0.34, 4.54, 0.06, 0.68, 0.76);
    b.box(M.deskFront, 2.75, 0.4, 4.56, 0.55, 0.52, 0.7);
    this.collide(0.85, 3.15, 4.1, 4.97, 0, 1.2, 'desk');

    // 의자 (앉아 있을 때는 감춘다)
    const ch = new GeoBuilder();
    ch.box(M.darkPlastic, 0, 0.45, 0, 0.44, 0.07, 0.42);
    ch.box(M.darkPlastic, 0, 0.78, 0.2, 0.42, 0.46, 0.05);
    ch.tube(M.metal, [0, 0.08, 0], [0, 0.44, 0], 0.03, 5);
    for (let i = 0; i < 4; i++) ch.tube(M.metalDark, [0, 0.09, 0], [Math.cos(i * 1.57) * 0.24, 0.03, Math.sin(i * 1.57) * 0.24], 0.022, 4);
    this.props.chair = this.mesh(ch);
    this.props.chair.position.set(2, 0, 5.45);
    this.spot('chair', 'SEAT', [1.45, 0.2, 5.0, 2.55, 1.25, 5.9], { range: 2.1 });

    // 잠자리와 살림
    b.box({ top: M.bed, side: M.metalDark }, 0.86, 0.32, 6.35, 0.8, 0.12, 1.6);
    b.box(M.cloth, 0.86, 0.43, 6.98, 0.5, 0.12, 0.3);
    this.collide(0.42, 1.28, 5.5, 7.2, 0, 0.6);
    b.box({ back: M.fridge, side: M.metal }, 1.72, 0.42, 6.94, 0.46, 0.84, 0.46);
    b.box({ back: M.cabinet, side: M.metal }, 3.55, 0.85, 6.96, 1.1, 1.7, 0.42);
    this.collide(1.48, 1.96, 6.7, 7.2, 0, 1);
    this.collide(3.0, 4.1, 6.74, 7.2, 0, 1.8);
    b.box({ back: M.calendar, side: M.plastic }, 2.5, 1.5, 7.18, 0.42, 0.62, 0.02);
    b.box({ left: M.uniform, right: M.uniform, side: M.uniform }, 4.33, 1.32, 5.6, 0.1, 0.8, 0.52);
    b.box(M.metalDark, 4.36, 1.76, 5.6, 0.05, 0.05, 0.7);
    this.spot('uniform', 'JACKET', [4.15, 0.85, 5.25, 4.45, 1.8, 5.95]);
    this.spot('calendar', 'CALENDAR', [2.25, 1.15, 7.05, 2.75, 1.85, 7.25]);
    this.spot('bed', 'BED', [0.42, 0.1, 5.5, 1.28, 0.6, 7.2]);
    // 전기난로
    const heat = ps1({ color: [1, 0.4, 0.12], emit: 1 });
    b.box(M.metalDark, 3.95, 0.25, 4.62, 0.12, 0.44, 0.36);
    b.box(heat, 3.88, 0.27, 4.62, 0.02, 0.3, 0.26);
    this.rig.add({ name: 'heater', pos: [3.6, 0.35, 4.7], color: [0.85, 0.3, 0.08], range: 2.3, mode: 'candle', min: [0.3, -0.1, 4.05], max: [4.5, 2.5, 7.3], fixture: heat, gain: 0.75 });
    this.collide(3.84, 4.05, 4.42, 4.82, 0, 0.5);
    this.mesh(b);

    // ── 책상 위 물건들: 마우스를 올리면 밝아지도록 재질을 따로 만든다 ──
    const item = (id, osd, hint, build, box) => {
      const g = new THREE.Group();
      const ib = new GeoBuilder(0.4);
      const mats = [];
      const mk = (o) => {
        const m = ps1({ affine: 0.15, ...o });
        mats.push(m);
        return m;
      };
      build(ib, mk, g);
      ib.build(g);
      this.root.add(g);
      this.desk[id] = { id, osd, hint, group: g, mats, box, glow: 0 };
      return g;
    };
    const top = 0.74;

    item('fax', 'FAX', '팩스', (g, mk) => {
      const body = mk({ map: T.faxBody });
      g.box({ top: mk({ map: T.faxTop }), side: body }, 1.13, top + 0.06, 4.46, 0.42, 0.12, 0.36);
      g.box(body, 1.13, top + 0.14, 4.33, 0.36, 0.05, 0.1);
    }, [0.9, top, 4.26, 1.36, top + 0.2, 4.66]);
    const paperMat = ps1({ color: [0.86, 0.84, 0.76], side: THREE.DoubleSide });
    const fp = new GeoBuilder(0.2);
    fp.quad(paperMat, [-0.12, 0, 0], [0.12, 0, 0], [0.12, 0.17, -0.07], [-0.12, 0.17, -0.07]);
    this.props.faxPaper = this.mesh(fp);
    this.props.faxPaper.position.set(1.13, top + 0.12, 4.42);
    this.props.faxPaper.visible = false;

    // 인터폰 콘솔: 호출등이 켜지는 앞판은 캔버스로 다시 그린다
    const cc = document.createElement('canvas');
    cc.width = 96;
    cc.height = 48;
    this.consoleTex = new THREE.CanvasTexture(cc);
    this.consoleTex.magFilter = this.consoleTex.minFilter = THREE.NearestFilter;
    this.consoleTex.generateMipmaps = false;
    this.lamps = {};
    this.drawConsole();
    item('intercom', 'INTERCOM', '인터폰', (g, mk) => {
      const body = mk({ map: T.faxBody, color: [0.8, 0.84, 0.86] });
      const face = mk({ map: this.consoleTex, emit: 0.16 });
      g.quad(face, [1.42, top + 0.02, 4.6], [1.9, top + 0.02, 4.6], [1.9, top + 0.21, 4.46], [1.42, top + 0.21, 4.46], { nu: 1, nv: 1 });
      g.quad(body, [1.42, top + 0.21, 4.46], [1.9, top + 0.21, 4.46], [1.9, top + 0.21, 4.36], [1.42, top + 0.21, 4.36]);
      g.quad(body, [1.9, top, 4.6], [1.9, top, 4.36], [1.9, top + 0.21, 4.36], [1.9, top + 0.21, 4.46]);
      g.quad(body, [1.42, top, 4.36], [1.42, top, 4.6], [1.42, top + 0.21, 4.46], [1.42, top + 0.21, 4.36]);
      g.box(mk({ color: [0.1, 0.1, 0.1] }), 1.36, top + 0.1, 4.5, 0.07, 0.2, 0.09);
    }, [1.32, top, 4.34, 1.92, top + 0.24, 4.62]);

    item('phone', 'TELEPHONE', '전화기', (g, mk) => {
      const body = mk({ map: T.phoneBody });
      g.box({ top: mk({ map: T.phoneTop }), side: body }, 1.32, top + 0.035, 4.8, 0.26, 0.07, 0.24);
      const hs = mk({ map: T.phoneBody, color: [0.75, 0.75, 0.75] });
      g.box(hs, 1.245, top + 0.095, 4.8, 0.05, 0.035, 0.24);
      g.box(hs, 1.245, top + 0.08, 4.71, 0.065, 0.05, 0.06);
      g.box(hs, 1.245, top + 0.08, 4.89, 0.065, 0.05, 0.06);
    }, [1.17, top, 4.66, 1.47, top + 0.14, 4.94]);

    item('rulebook', 'RULEBOOK', '백화빌라 관리수칙집', (g, mk) => {
      g.matrix = new THREE.Matrix4().makeRotationY(0.09).setPosition(1.63, top, 4.79);
      g.box({ top: mk({ map: T.rulebook }), side: mk({ map: T.paperEdge }) }, 0, 0.022, 0, 0.24, 0.044, 0.27);
      g.matrix = null;
    }, [1.495, top, 4.64, 1.77, top + 0.07, 4.94]);

    item('register', 'REGISTER', '입주자 명부 · 택배 대장', (g, mk) => {
      g.matrix = new THREE.Matrix4().makeRotationY(-0.05).setPosition(1.935, top, 4.79);
      g.box({ top: mk({ map: T.register }), side: mk({ map: T.paperEdge }) }, 0, 0.018, 0, 0.25, 0.036, 0.26);
      g.matrix = null;
    }, [1.785, top, 4.64, 2.08, top + 0.06, 4.94]);

    item('log', 'LOGBOOK', '민원 및 업무처리 일지', (g, mk) => {
      g.matrix = new THREE.Matrix4().makeRotationY(0.04).setPosition(2.255, top, 4.785);
      g.box({ top: mk({ map: T.logbook }), side: mk({ map: T.paperEdge }) }, 0, 0.026, 0, 0.26, 0.052, 0.28);
      g.tube(mk({ map: T.metalDark, color: [1.6, 1.6, 1.9] }), [-0.1, 0.06, 0.1], [0.06, 0.06, 0.06], 0.007, 5, { capEnd: true });
      g.matrix = null;
    }, [2.1, top, 4.62, 2.42, top + 0.08, 4.95]);

    item('cctv', 'CCTV', '감시 화면', (g, mk, grp) => {
      const body = mk({ map: T.monitorBody });
      const m = new THREE.Matrix4().makeRotationY(-0.3).setPosition(2.66, top, 4.42);
      g.matrix = m;
      g.box({ front: mk({ map: T.monitorFront }), side: body }, 0, 0.19, 0, 0.46, 0.36, 0.3);
      g.taper(body, 0, 0.04, 0.34, -0.22, [0.34, 0.16], [0.34, 0.16]);
      g.matrix = null;
      const s = new GeoBuilder(1);
      this.monitorMat = screenMaterial(this.monitorTexture);
      s.matrix = m;
      s.quad(this.monitorMat, [-0.187, 0.075, 0.156], [0.187, 0.075, 0.156], [0.187, 0.335, 0.156], [-0.187, 0.335, 0.156], { nu: 1, nv: 1 });
      s.build(grp);
    }, [2.42, top, 4.2, 2.94, top + 0.4, 4.62]);

    item('flashlight', 'EXIT', '손전등 · 외근 나가기', (g, mk) => {
      const m = mk({ map: T.metalDark, color: [1.5, 1.5, 1.4] });
      g.tube(m, [2.56, top + 0.03, 4.86], [2.78, top + 0.03, 4.78], 0.026, 6, { capStart: true });
      g.tube(mk({ map: T.brass }), [2.78, top + 0.03, 4.78], [2.86, top + 0.034, 4.75], 0.03, 6, { r1: 0.043, capEnd: true, capMat: mk({ color: [0.9, 0.88, 0.7], emit: 0.2 }) });
      const k = mk({ map: T.brass });
      g.box(k, 2.93, top + 0.008, 4.86, 0.05, 0.012, 0.05);
      g.box(k, 2.96, top + 0.008, 4.82, 0.015, 0.012, 0.08);
      g.box(k, 2.9, top + 0.008, 4.81, 0.015, 0.012, 0.07);
    }, [2.52, top, 4.7, 3.02, top + 0.09, 4.94]);

    // 디지털 시계
    const kc = document.createElement('canvas');
    kc.width = 48;
    kc.height = 18;
    this.clockTex = new THREE.CanvasTexture(kc);
    this.clockTex.magFilter = this.clockTex.minFilter = THREE.NearestFilter;
    this.clockTex.generateMipmaps = false;
    const cb = new GeoBuilder();
    this.clockMat = ps1({ map: this.clockTex, emit: 0.9, affine: 0 });
    cb.box({ front: this.clockMat, side: M.darkPlastic }, 2.12, top + 0.05, 4.3, 0.24, 0.1, 0.09, { cell: 1 });
    this.mesh(cb);
    this.drawClock(22 * 60);

    // 책상 스탠드, 컵라면, 연필꽂이
    const lb = new GeoBuilder();
    const bulb = ps1({ color: [1, 0.85, 0.55], emit: 1 });
    lb.tube(M.darkPlastic, [3.05, top, 4.3], [3.05, top + 0.02, 4.3], 0.08, 8, { capEnd: true });
    lb.tube(M.darkPlastic, [3.05, top + 0.02, 4.3], [3.06, top + 0.36, 4.27], 0.012, 4);
    lb.tube(M.darkPlastic, [3.06, top + 0.36, 4.27], [2.94, top + 0.43, 4.42], 0.012, 4);
    lb.tube(M.redPaint, [2.93, top + 0.46, 4.43], [2.9, top + 0.36, 4.47], 0.035, 7, { r1: 0.095 });
    lb.disc(bulb, [2.902, top + 0.368, 4.468], [-0.25, -1, 0.35], 0.06, 6);
    lb.tube(M.redPaint, [1.02, top, 4.9], [1.02, top + 0.09, 4.9], 0.042, 7, { r1: 0.05 });
    this.mesh(lb);
    this.rig.add({ name: 'lamp', pos: [2.72, top + 0.4, 4.72], color: [1.05, 0.76, 0.42], range: 3.9, min: [0.3, -0.1, 4.02], max: [4.5, 2.5, 7.3], fixture: bulb, gain: 1.15 });
    this.rig.add({ name: 'monitorGlow', pos: [2.5, 1.05, 4.95], color: [0.16, 0.5, 0.25], range: 1.7, min: [0.3, 0, 4.05], max: [4.5, 2.5, 7.3], gain: 0.6 });
    // 경비실 불빛이 창 너머에 선 사람의 얼굴까지 닿는 자리. 엔딩에서만 켠다
    this.rig.add({ name: 'sill', pos: [2.25, 1.62, 4.75], color: [0.95, 0.74, 0.46], range: 3.2, min: [0.3, -0.1, 2.4], max: [4.5, 2.5, 4.02], mains: false, on: false, gain: 1.1 });
    this.deskCam = { pos: new THREE.Vector3(2.02, 1.3, 5.66), look: new THREE.Vector3(2.02, 0.97, 4.4), fov: 60 };
  }

  drawClock(min) {
    const x = this.clockTex.image.getContext('2d');
    x.fillStyle = '#120504';
    x.fillRect(0, 0, 48, 18);
    const m = ((Math.floor(min) % 1440) + 1440) % 1440;
    const t = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    x.font = '15px Galmuri14';
    x.textAlign = 'center';
    x.textBaseline = 'top';
    x.fillStyle = '#ff3b22';
    x.fillText(t, 24, 1);
    this.clockTex.needsUpdate = true;
  }

  drawConsole() {
    const x = this.consoleTex.image.getContext('2d');
    x.fillStyle = '#3e4a50';
    x.fillRect(0, 0, 96, 48);
    x.strokeStyle = '#7d8d94';
    x.strokeRect(0.5, 0.5, 95, 47);
    const keys = ['101', '102', '201', '202', '301', '302', '401', '000', '현관'];
    x.font = '8px Galmuri7';
    x.textAlign = 'center';
    x.textBaseline = 'top';
    keys.forEach((k, i) => {
      const cx = 11 + (i % 5) * 18.5;
      const cy = 5 + Math.floor(i / 5) * 18;
      const on = this.lamps[k];
      x.fillStyle = '#c4bca0';
      x.fillRect(Math.round(cx) - 8, cy + 6, 17, 9);
      x.fillStyle = '#1c1812';
      x.fillText(k, cx, cy + 6);
      x.fillStyle = '#17120e';
      x.fillRect(cx - 3, cy - 1, 6, 6);
      x.fillStyle = on ? '#ff5a30' : '#4a1c14';
      x.fillRect(cx - 2, cy, 4, 4);
    });
    x.fillStyle = this.lamps.alarm ? '#ffd23a' : '#4a4014';
    x.fillRect(5, 41, 6, 4);
    x.fillStyle = '#c4bca0';
    x.textAlign = 'left';
    x.fillText('보일러 · 전등 이상', 14, 39);
    this.consoleTex.needsUpdate = true;
  }

  lamp(key, on) {
    if (this.lamps[key] === on) return;
    this.lamps[key] = on;
    this.drawConsole();
  }

  // ───────── 계단실 ─────────

  /** 낮은 끝(xl,yl) → 높은 끝(xh,yh) */
  flight(b, mat, xl, yl, xh, yh, z0, z1, surface) {
    const n = 9;
    const run = (xh - xl) / n;
    const rise = (yh - yl) / n;
    for (let i = 0; i < n; i++) {
      const x = xl + i * run;
      const y = yl + i * rise;
      if (run > 0) {
        b.quad(mat, [x, y, z0], [x, y, z1], [x, y + rise, z1], [x, y + rise, z0], { uv: [0, 0, 1.4, 0.5], nu: 2, nv: 1, shade: 0.6 });
        b.quad(mat, [x, y + rise, z1], [x + run, y + rise, z1], [x + run, y + rise, z0], [x, y + rise, z0], { uv: [0, 0, 1, 1.4], nu: 1, nv: 2 });
      } else {
        b.quad(mat, [x, y, z1], [x, y, z0], [x, y + rise, z0], [x, y + rise, z1], { uv: [0, 0, 1.4, 0.5], nu: 2, nv: 1, shade: 0.6 });
        b.quad(mat, [x + run, y + rise, z1], [x, y + rise, z1], [x, y + rise, z0], [x + run, y + rise, z0], { uv: [0, 0, 1, 1.4], nu: 1, nv: 2 });
      }
    }
    const lo = Math.min(xl, xh);
    const hi = Math.max(xl, xh);
    this.walk(lo - 0.02, hi + 0.02, z0, z1, (x) => yl + ((Math.min(hi, Math.max(lo, x)) - xl) / (xh - xl)) * (yh - yl), surface, 'stairs');
  }

  buildStairs() {
    const M = this.M;
    const b = new GeoBuilder();
    const W = M.wallStair;
    const o = { us: 2.5, vs: 2.5, vb: 0 };
    this.wall(b, W, S0, 0, S2, 0, -3, 5.6, o);
    this.wall(b, W, S2, 3, S0, 3, -3, 5.6, o);
    this.wall(b, W, S2, 0, S2, 3, -3, 5.6, o);
    this.wall(b, W, S1, 1.4, S0, 1.4, -3, 5.6, o);
    this.wall(b, W, S0, 1.6, S1, 1.6, -3, 5.6, o);
    this.wall(b, W, S1, 1.6, S1, 1.4, -3, 5.6, o);
    // 서쪽 벽(+x를 보는 면): 층마다 개구부가 달라 띠로 나눈다
    this.wall(b, W, S0, 3, S0, 0, -3, -0.3, { ...o, holes: [[1.6, 3, -3, -0.6]] });
    b.wall(W, S0, 3, S0, 0, -0.3, 2.8, { ...o, holes: [[0, 1.4, 0, 2.6], [1.6, 3, 0, 2.6]] });
    this.wall(b, W, S0, 3, S0, 0, 2.8, 5.6, { ...o, base: 3, holes: [[0, 1.4, 3, 5.4]] });

    this.flight(b, M.stepStone, S0, 0, S1, 1.5, 0, 1.4, 'concrete');
    this.flight(b, M.stepStone, S1, 1.5, S0, 3, 1.6, 3, 'concrete');
    this.flight(b, M.stepIron, S1, -1.5, S0, 0, 1.6, 3, 'iron');
    this.flight(b, M.stepIron, S0, -3, S1, -1.5, 0, 1.4, 'iron');
    b.floor(M.floorLobby, S1, S2, 0, 3, 1.5);
    b.floor(M.stepIron, S1, S2, 0, 3, -1.5, 1);
    this.walk(S1 - 0.02, S2, 0, 3, 1.5, 'concrete', 'stairs');
    this.walk(S1 - 0.02, S2, 0, 3, -1.5, 'iron', 'stairs');
    // 천장(윗단의 밑면)
    const slope = (x0, y0, x1, y1, z0, z1) => b.quad(M.ceil, [x0, y0, z0], [x1, y1, z0], [x1, y1, z1], [x0, y0, z1], { uv: [0, 0, 1.1, 0.6] });
    slope(S0, 2.6, S1, 4.1, 0, 1.4);
    slope(S0, 5.6, S1, 4.1, 1.6, 3);
    b.ceil(M.ceil, S1, S2, 0, 3, 4.1);
    slope(S0, 2.6, S1, 1.25, 1.6, 3);
    slope(S0, -0.35, S1, 1.25, 0, 1.4);
    b.ceil(M.ceilBasement, S1, S2, 0, 3, 1.25);

    // 층계참 창문: 바깥 가로등 빛만 희미하다
    b.box({ left: M.streetGlow, side: M.metalDark }, S2 - 0.03, 2.95, 1.5, 0.05, 0.9, 1.2);
    // 손잡이
    b.tube(M.redPaint, [S0 + 0.1, 0.92, 1.34], [S1, 2.42, 1.34], 0.025, 5);
    b.tube(M.redPaint, [S1, 2.42, 1.66], [S0 + 0.1, 3.92, 1.66], 0.025, 5);
    b.tube(M.rust, [S0 + 0.1, 0.86, 1.66], [S1, -0.62, 1.66], 0.025, 5);
    b.tube(M.rust, [S1, -0.62, 1.34], [S0 + 0.1, -2.12, 1.34], 0.025, 5);
    this.mesh(b);

    const box = { min: [6.6, -3.2, -0.05], max: [11.3, 5.7, 3.05] };
    this.fluoro('stairUp', 10.45, 4.1, 1.5, 'z', { min: [6.6, 0.8, -0.05], max: [11.3, 5.7, 3.05], range: 6, gain: 1.15, mode: 'fluoro' });
    this.rig.add({ name: 'stairMoon', pos: [10.6, 2.9, 1.5], color: [0.34, 0.28, 0.18], range: 4.4, ...box, min: [6.6, 1.2, -0.05], mains: false });
    const bulb = ps1({ color: [1, 0.72, 0.36], emit: 1 });
    const lb = new GeoBuilder();
    lb.tube(M.darkPlastic, [10.45, 1.25, 1.5], [10.45, 0.98, 1.5], 0.01, 4);
    lb.tube(bulb, [10.45, 0.98, 1.5], [10.45, 0.88, 1.5], 0.035, 6, { capEnd: true });
    this.mesh(lb);
    this.rig.add({ name: 'stairDown', pos: [10.45, 0.75, 1.5], color: [0.95, 0.6, 0.3], range: 6, min: [6.6, -3.2, -0.05], max: [11.3, 1.4, 3.05], fixture: bulb, gain: 1.2, mode: 'fluoro' });
  }

  // ───────── 2층 ─────────

  buildSecondFloor() {
    const M = this.M;
    const b = new GeoBuilder();
    const Y = 3;
    const C = 5.4;
    b.floor(M.floorCorridor, 5.2, 7, 0, 3.1, Y);
    b.floor(M.floorCorridor, -7.5, 5.2, 1.4, 3.1, Y);
    b.ceil(M.ceil, 5.2, 7, 0, 3.1, C);
    b.ceil(M.ceil, -7.5, 5.2, 1.4, 3.1, C);
    this.walk(5.2, 7.05, 0, 3.1, Y, 'tile', 'f2');
    this.walk(-7.5, 5.25, 1.4, 3.1, Y, 'tile', 'f2');
    this.wall(b, M.wallCorridor, 5.2, 0, 7, 0, Y, C);
    this.wall(b, M.wallCorridor, 5.2, 1.4, 5.2, 0, Y, C);
    this.wall(b, M.wallCorridor, 7, 0, 7, 3.1, Y, C, { holes: [[1.6, 3, Y, C]] });
    this.wall(b, M.wallCorridor, -7.5, 1.4, 5.2, 1.4, Y, C, { holes: [[10.1, 11, Y, Y + 2.05]] });
    this.wall(b, M.wallCorridor, 7, 3.1, -7.5, 3.1, Y, C, { holes: [[6.55, 7.45, Y, Y + 2.05]] });
    // 복도 끝 창문. 한 짝은 열려 있어 뒷골목이 내려다보인다
    this.wall(b, M.wallCorridor, -7.5, 3.1, -7.5, 1.4, Y, C, { holes: [[0.4, 1.3, Y + 0.95, Y + 2.0]] });
    for (const y of [Y + 0.94, Y + 2.01]) b.box(M.metalDark, -7.55, y, 2.25, 0.16, 0.05, 1.0);
    for (const z of [1.79, 2.25, 2.71]) b.box(M.metalDark, -7.55, Y + 1.475, z, z === 2.25 ? 0.05 : 0.16, 1.05, 0.045);
    b.quad(M.glass, [-7.54, Y + 0.96, 2.7], [-7.54, Y + 0.96, 2.25], [-7.54, Y + 2, 2.25], [-7.54, Y + 2, 2.7], { nu: 1, nv: 1 });
    this.spot('window2', 'WINDOW', [-7.7, Y + 0.85, 1.75, -7.4, Y + 2.1, 2.75], { range: 2.1 });

    // 3층 계단을 막은 철문. 사슬을 두 번 감았다
    this.staticDoor(b, M.door3, null, 7, 0.74, Y, 'x-', 1.28, 2.2);
    this.spot('iron3', 'DOOR', [6.8, Y, 0.05, 7.05, Y + 2.3, 1.4]);

    const frame = (cx, z, s) => {
      for (const k of [-1, 1]) b.box(M.metalDark, cx + k * 0.485, Y + 1.04, z + s * 0.02, 0.07, 2.08, 0.1);
      b.box(M.metalDark, cx, Y + 2.09, z + s * 0.02, 1.04, 0.08, 0.1);
    };
    // 201호 (북쪽). 문 안쪽에는 흰 천을 친 작은 공간만 있다
    frame(3.05, 1.4, 1);
    b.box({ front: M.plates['201'], side: M.plastic }, 3.05, Y + 2.24, 1.42, 0.3, 0.15, 0.03);
    const a1 = [2.3, 3.8, -0.3, 1.3];
    b.floor(M.floorCorridor, a1[0], a1[1], a1[2], 1.4, Y);
    b.wall(M.cloth, a1[0], a1[2], a1[1], a1[2], Y, C, { us: 1.4 });
    b.wall(M.cloth, a1[0], a1[3], a1[0], a1[2], Y, C, { us: 1.4 });
    b.wall(M.cloth, a1[1], a1[2], a1[1], a1[3], Y, C, { us: 1.4 });
    b.wall(M.black, a1[1], a1[3], a1[0], a1[3], Y, C, { holes: [[0.3, 1.2, Y, Y + 2.05]] });
    b.ceil(M.black, a1[0], a1[1], a1[2], a1[3], C);
    this.hingedDoor('d201', { hinge: [3.5, Y + 0.005, 1.38], width: 0.89, height: 2.04, leaf: [-1, 0], mat: M.door201, back: M.metalDark, sign: 1, max: 1.35, speed: 0.9 });
    this.collide(2.55, 3.55, 1.28, 1.4, Y, Y + 2.1);
    this.rig.add({ name: 'room201', pos: [3.05, Y + 1.0, 0.5], color: [1, 0.62, 0.3], range: 3.4, mode: 'candle', mains: false, on: false, min: [2.2, Y - 0.1, -0.4], max: [3.9, C, 3.2] });
    this.spot('d201', 'DOOR', [2.6, Y, 1.25, 3.5, Y + 2.05, 1.55]);
    this.flyer('flyer201', 2.58, Y + 1.24, 1.47);

    // 202호 (남쪽). 마지막 밤에는 문걸이 체인이 바깥쪽에 채워져 있다
    frame(0, 3.1, -1);
    b.box({ back: M.plates['202'], side: M.plastic }, 0, Y + 2.24, 3.08, 0.3, 0.15, 0.03);
    const a2 = [-0.8, 0.8, 3.2, 4.7];
    b.floor(M.floorOffice, a2[0], a2[1], 3.1, a2[3], Y);
    b.wall(M.wallOffice, a2[1], a2[3], a2[0], a2[3], Y, C);
    b.wall(M.wallOffice, a2[0], a2[3], a2[0], a2[2], Y, C);
    b.wall(M.wallOffice, a2[1], a2[2], a2[1], a2[3], Y, C);
    b.wall(M.black, a2[0], a2[2], a2[1], a2[2], Y, C, { holes: [[0.35, 1.25, Y, Y + 2.05]] });
    b.ceil(M.black, a2[0], a2[1], a2[2], a2[3], C);
    b.box(M.boxCard, 0.55, Y + 0.3, 4.4, 0.4, 0.6, 0.4);
    this.hingedDoor('d202', { hinge: [-0.45, Y + 0.005, 3.12], width: 0.89, height: 2.04, leaf: [1, 0], mat: M.door202, back: M.metalDark, flip: true, sign: 1, max: 1.35, speed: 1.1 });
    this.collide(-0.5, 0.5, 3.1, 3.22, Y, Y + 2.1);
    const hc = new GeoBuilder();
    for (let i = 0; i < 6; i++) hc.box(M.brass, 0.44 + (i % 2) * 0.012, Y + 1.42 - Math.sin((i / 5) * Math.PI) * 0.035, 3.03 + i * 0.012, i % 2 ? 0.012 : 0.03, i % 2 ? 0.035 : 0.014, 0.014);
    hc.box(M.brass, 0.47, Y + 1.33, 3.03, 0.05, 0.07, 0.025);
    this.props.lock202 = this.mesh(hc);
    this.rig.add({ name: 'room202', pos: [0.3, Y + 1.7, 4.0], color: [0.4, 0.5, 0.62], range: 2.4, mains: false, on: false, min: [-0.9, Y - 0.1, 3.0], max: [0.9, C, 4.8] });
    this.spot('d202', 'DOOR', [-0.45, Y + 0.5, 2.95, 0.45, Y + 2.05, 3.25]);
    this.gap202 = new THREE.Vector3(0.45, Y + 1.45, 3.12);

    // 제습용이라는 소금 자루. 터진 자리로 소금이 흘러 있다
    const sb = new GeoBuilder();
    sb.taper({ side: M.sack, top: M.sack }, 0, 0, 0.36, 0, [0.42, 0.26], [0.34, 0.2]);
    sb.taper(M.sack, 0, 0.36, 0.42, 0, [0.34, 0.2], [0.09, 0.08]).taper(M.sack, 0, 0.42, 0.5, 0, [0.09, 0.08], [0.2, 0.12]);
    sb.tube(M.salt, [-0.2, 0, -0.13], [-0.2, 0.05, -0.13], 0.13, 8, { r1: 0.02 });
    sb.tube(M.salt, [-0.36, 0, -0.06], [-0.36, 0.02, -0.06], 0.07, 6, { r1: 0.01 });
    this.props.salt = this.mesh(sb);
    this.props.salt.position.set(0.74, Y, 2.92);
    // 자루에 걸린 흰 실오라기. 202호 문틈까지 이어져 있다
    const tb = new GeoBuilder(2);
    const thread = ps1({ color: [0.92, 0.9, 0.82], side: THREE.DoubleSide, fog: 0.6 });
    for (const [x0, y0, x1, y1, z] of [[0.05, 0.44, -0.14, 0.2, -0.16], [-0.14, 0.2, -0.3, 0.04, -0.15], [-0.3, 0.02, -0.62, 0.02, 0.06], [0.1, 0.46, 0.16, 0.16, -0.15], [-0.62, 0.02, -0.86, 0.02, 0.14]]) {
      tb.quad(thread, [x0 - 0.008, y0, z], [x0 + 0.008, y0 + 0.012, z], [x1 + 0.008, y1 + 0.012, z], [x1 - 0.008, y1, z]);
    }
    this.props.threads = this.mesh(tb);
    this.props.threads.position.set(0.74, Y, 2.92);
    this.spot('salt', 'SALT', [0.48, Y - 0.05, 2.7, 0.98, Y + 0.55, 3.1], { range: 2.0 });

    // 막아 버린 203호 자리
    for (const k of [-1, 1]) b.box(M.metalDark, -3.6 + k * 0.485, Y + 1.04, 1.42, 0.07, 2.08, 0.1);
    b.box({ front: M.brick, side: M.brick }, -3.6, Y + 1.03, 1.41, 0.9, 2.05, 0.04, { us: 0.7 });
    this.spot('brick', 'WALL', [-4.05, Y, 1.25, -3.15, Y + 2.05, 1.55]);

    // 벽돌 자리에 나타나는 401호
    const dq = new GeoBuilder();
    this.staticDoor(dq, M.door401, M.plates['401'], -3.6, 1.43, Y, 'z+', 0.9, 2.06);
    this.props.door401 = this.mesh(dq);
    this.spot('door401', 'DOOR', [-4.05, Y, 1.25, -3.15, Y + 2.05, 1.6], { on: false });

    // 복도 살림
    b.box({ back: M.fridge, side: M.metal }, -2.1, Y + 0.45, 2.93, 0.5, 0.9, 0.3);
    this.collide(-2.36, -1.84, 2.76, 3.1, Y, Y + 1);
    b.box(M.boxCard, 4.3, Y + 0.16, 2.93, 0.4, 0.32, 0.3);
    this.collide(4.08, 4.52, 2.76, 3.1, Y, Y + 0.5);
    b.tube(M.pipe, [-7.45, C - 0.12, 1.52], [5.2, C - 0.12, 1.52], 0.05, 6);
    b.box(M.metal, 1.7, Y + 1.6, 3.07, 0.5, 0.4, 0.08);
    // 벽면 계량기
    b.box({ front: M.meters, side: M.metal }, 4.35, Y + 1.52, 1.45, 0.96, 0.6, 0.1, { cell: 0.4 });
    for (const x of [4.05, 4.35, 4.65]) b.tube(M.pipe, [x, Y + 1.82, 1.45], [x, C, 1.45], 0.02, 4);
    this.spot('meters', 'METER', [3.82, Y + 1.15, 1.3, 4.88, Y + 1.9, 1.6]);
    this.mesh(b);

    const box = { min: [-7.6, 2.9, -0.05], max: [7.1, 5.5, 3.15] };
    this.fluoro('f2a', 4.5, C, 2.25, 'x', { ...box, range: 5.6, gain: 0.95 });
    this.fluoro('f2b', 0.1, C, 2.25, 'x', { ...box, range: 5.0, gain: 0.85, mode: 'dying' });
    this.fluoro('f2c', -4.6, C, 2.25, 'x', { ...box, range: 4.2, gain: 0.4, mode: 'dying', on: false });
    // 골목 가로등이 창으로 넘어온 빛
    this.rig.add({ name: 'win2', pos: [-7.1, Y + 1.6, 2.2], color: [0.62, 0.46, 0.26], range: 3.0, mains: false, ...box });
  }

  // ───────── 2층 복도 끝 창문에서 내려다보이는 뒷골목 ─────────

  buildAlley() {
    const M = this.M;
    const b = new GeoBuilder(1.2);
    b.floor(M.asphalt, -14.4, -7.6, -5, 9.4, 0, 1.6);
    b.wall(M.brick, -14.4, 9.4, -14.4, -5, 0, 9, { us: 1.1, vs: 1.1 });
    b.wall(M.blockWall, -14.4, -5, -7.6, -5, 0, 2.6, { us: 4.6, vs: 2.3 });
    b.wall(M.blockWall, -7.6, 9.4, -14.4, 9.4, 0, 2.6, { us: 4.6, vs: 2.3 });
    for (const [z, y] of [[-2.2, 1.9], [6.6, 1.9], [2.4, 4.9], [-2.2, 4.9], [6.6, 4.9]]) b.box({ right: M.windowDark, side: M.metalDark }, -14.36, y, z, 0.1, 1.1, 1.3, { cell: 0.7 });
    b.tube(M.pipe, [-14.25, 0, 4.4], [-14.25, 9, 4.4], 0.06, 5);
    b.box(M.metal, -14.1, 0.7, -0.4, 0.5, 0.6, 0.85);
    // 전봇대와 갓을 쓴 가로등
    b.tube(M.pipe, [-13.5, 0, 3.7], [-13.5, 5.6, 3.7], 0.12, 6, { r1: 0.09 });
    b.tube(M.metalDark, [-13.5, 4.5, 3.7], [-12.2, 4.75, 3.3], 0.03, 4);
    const lamp = ps1({ color: [1, 0.82, 0.5], emit: 1 });
    b.box({ top: M.metalDark, side: M.metalDark, bottom: lamp }, -12.1, 4.72, 3.27, 0.42, 0.1, 0.22);
    // 쌓아 둔 소금 자루, 바닥에 둥글게 뿌린 소금
    for (let i = 0; i < 5; i++) b.box({ top: M.sack, side: M.sack }, -13.75 + (i % 2) * 0.06, 0.1 + (i >> 1) * 0.19, 0.95 + (i % 2) * 0.78, 0.5, 0.18, 0.72, { cell: 0.8 });
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const [x, z] = [-11.1 + Math.cos(a) * 1.05, 2.35 + Math.sin(a) * 1.05];
      b.tube(M.salt, [x, 0, z], [x, 0.045, z], 0.09, 5, { r1: 0.015 });
    }
    // 빨랫줄에 널어 둔 흰 광목
    b.tube(M.black, [-14.3, 2.9, 7.4], [-7.7, 2.8, 7.0], 0.01, 3);
    const hang = ps1({ map: this.T.cloth, side: THREE.DoubleSide });
    for (const [x, w, h] of [[-13.2, 1.1, 1.9], [-11.7, 1.25, 2.1], [-10.2, 1.1, 1.6]]) {
      b.quad(hang, [x - w / 2, 2.86 - h, 7.36], [x + w / 2, 2.86 - h, 7.22], [x + w / 2, 2.86, 7.24], [x - w / 2, 2.86, 7.32], { cell: 0.5 });
    }
    const g = this.mesh(b);
    // 창밖을 보는 눈에만 보인다. CCTV 에는 잡히지 않는 자리다
    g.traverse((o) => o.layers.set(1));
    const box = { min: [-14.6, -0.1, -5.2], max: [-7.62, 9.2, 9.6] };
    this.rig.add({ name: 'alley', pos: [-11.5, 3.7, 2.9], color: [1.25, 0.88, 0.5], range: 8.5, mains: false, ...box, fixture: lamp, gain: 3.0 });
    this.alleySpot = new THREE.Vector3(-11.1, 0, 2.35);
  }

  // ───────── 지하 보일러실 ─────────

  buildBasement() {
    const M = this.M;
    const b = new GeoBuilder();
    const Y = -3;
    const C = -0.6;
    b.floor(M.floorBasement, -3.5, 7, 0, 7.5, Y, 2.6);
    b.ceil(M.ceilBasement, -3.5, 7, 0, 7.5, C);
    this.walk(-3.65, 7.05, 0, 7.5, Y, 'wet', 'b1');
    this.wall(b, M.wallBasement, -3.5, 0, 7, 0, Y, C);
    this.wall(b, M.wallBasement, 7, 7.5, -3.5, 7.5, Y, C);
    this.wall(b, M.wallBasement, 7, 0, 7, 7.5, Y, C, { holes: [[0, 1.4, Y, C]] });
    this.wall(b, M.wallBasement, -3.5, 7.5, -3.5, 0, Y, C, { holes: [[1.2, 2.3, Y, Y + 2.1]] });

    // 가운데 저수조: 이 덩어리를 끼고 한 바퀴를 돈다
    const [tx0, tx1, tz0, tz1] = [0.2, 3.6, 2, 4.6];
    this.wall(b, M.wallBasement, tx1, tz0, tx0, tz0, Y, C);
    this.wall(b, M.wallBasement, tx0, tz1, tx1, tz1, Y, C);
    this.wall(b, M.wallBasement, tx0, tz0, tx0, tz1, Y, C);
    b.wall(M.wallBasement, tx1, tz1, tx1, tz0, Y, C, { holes: [[0.7, 1.9, Y + 0.85, Y + 1.75]] });
    this.collide(tx1 - 0.1, tx1, tz0, tz1, Y, C);
    b.floor(M.water, tx1 - 1.6, tx1, tz0 + 0.1, tz1 - 0.1, Y + 0.72, 1.6);
    b.wall(M.black, tx1 - 1.6, tz1 - 0.1, tx1 - 1.6, tz0 + 0.1, Y + 0.7, C);
    b.wall(M.wallBasement, tx1 - 1.6, tz0 + 0.1, tx1, tz0 + 0.1, Y + 0.7, C);
    b.wall(M.wallBasement, tx1, tz1 - 0.1, tx1 - 1.6, tz1 - 0.1, Y + 0.7, C);
    for (const z of [2.7, 3.9]) b.box(M.rust, tx1 + 0.02, Y + 1.3, z, 0.06, 0.96, 0.06);
    for (const y of [Y + 0.85, Y + 1.75]) b.box(M.rust, tx1 + 0.02, y, 3.3, 0.06, 0.06, 1.24);
    const shoe = new GeoBuilder();
    shoe.taper(M.rubberShoe, 0, 0, 0.05, 0, [0.09, 0.25], [0.06, 0.2]);
    this.props.tankShoe = this.mesh(shoe);
    this.props.tankShoe.position.set(3.05, Y + 0.72, 3.15);
    this.props.tankShoe.rotation.y = 0.8;
    this.spot('tank', 'WATER TANK', [3.4, Y + 0.7, 2.6, 3.8, Y + 1.85, 4.0]);

    // 두꺼비집: 북쪽 통로 맨 끝
    b.box({ right: M.fuseBox, side: M.metal }, -3.41, Y + 1.45, 1.0, 0.18, 0.72, 0.6);
    b.tube(M.pipe, [-3.42, Y + 1.8, 0.85], [-3.42, C, 0.85], 0.03, 5);
    b.tube(M.pipe, [-3.42, Y + 1.8, 1.0], [-3.42, C, 1.0], 0.03, 5);
    b.tube(M.pipe, [-3.42, Y + 1.8, 1.15], [-3.42, C, 1.15], 0.03, 5);
    const led = ps1({ color: [1, 0.15, 0.08], emit: 1 });
    b.box(led, -3.31, Y + 1.89, 1.0, 0.04, 0.04, 0.04);
    this.rig.add({ name: 'fuseLed', pos: [-3.1, Y + 1.85, 1.0], color: [0.75, 0.08, 0.04], range: 1.6, mains: false, mode: 'alarm', fixture: led, min: [-3.6, Y - 0.1, -0.1], max: [0.1, C + 0.1, 3] });
    this.spot('fuse', 'FUSE BOX', [-3.6, Y + 0.9, 0.6, -3.2, Y + 2.0, 1.4]);

    // 보일러와 밸브: 남쪽 통로
    b.tube(M.boiler, [0.3, Y + 0.95, 6.72], [2.5, Y + 0.95, 6.72], 0.66, 10, { vs: 2.2, capEnd: true, capStart: true, capMat: M.rust });
    for (const x of [0.6, 2.2]) b.box(M.metalDark, x, Y + 0.18, 6.72, 0.14, 0.36, 1.0);
    this.collide(0.2, 2.6, 6.0, 7.5, Y, Y + 1.7, 'boiler');
    b.tube(M.pipe, [1.4, Y + 1.55, 6.72], [1.4, C, 6.72], 0.12, 7);
    b.tube(M.pipeRed, [2.5, Y + 1.05, 7.1], [4.6, Y + 1.05, 7.1], 0.08, 7);
    b.tube(M.pipeRed, [4.6, Y + 1.05, 7.1], [4.6, C, 7.1], 0.08, 7);
    b.tube(M.pipe, [2.5, Y + 0.6, 7.25], [6.9, Y + 0.6, 7.25], 0.06, 6);
    b.tube(M.pipeRed, [3.5, Y + 1.05, 7.1], [3.5, Y + 1.05, 6.86], 0.05, 6);
    b.tube(M.pipe, [3.9, Y + 1.05, 7.1], [3.9, Y + 1.42, 7.1], 0.03, 5);
    b.disc(M.gauge, [3.9, Y + 1.5, 7.02], [0, 0, -1], 0.13, 10);
    b.tube(M.metalDark, [3.9, Y + 1.5, 7.14], [3.9, Y + 1.5, 7.03], 0.13, 10);
    const vb = new GeoBuilder();
    for (let i = 0; i < 8; i++) {
      const p = (k) => [Math.cos((k / 8) * Math.PI * 2) * 0.17, Math.sin((k / 8) * Math.PI * 2) * 0.17, 0];
      vb.tube(M.valve, p(i), p(i + 1), 0.02, 5);
      if (i % 2 === 0) vb.tube(M.valve, [0, 0, 0], p(i), 0.013, 4);
    }
    vb.tube(M.metal, [0, 0, 0.05], [0, 0, -0.03], 0.03, 6, { capEnd: true });
    this.props.valve = this.mesh(vb);
    this.props.valve.position.set(3.5, Y + 1.05, 6.84);
    this.collide(2.6, 4.8, 6.95, 7.5, Y, C);
    this.spot('valve', 'VALVE', [3.15, Y + 0.7, 6.6, 4.1, Y + 1.7, 7.2]);

    // 소각로
    b.box({ back: M.furnace, side: M.rust }, 6.1, Y + 0.7, 6.75, 1.1, 1.4, 1.1, { cell: 0.7 });
    this.fireMat = ps1({ map: this.T.furnaceGlow, cut: 0.5, emit: 1 });
    b.quad(this.fireMat, [6.65, Y, 6.19], [5.55, Y, 6.19], [5.55, Y + 1.4, 6.19], [6.65, Y + 1.4, 6.19], { nu: 1, nv: 1 });
    b.tube(M.pipe, [6.1, Y + 1.4, 6.9], [6.1, C, 6.9], 0.16, 7);
    this.collide(5.5, 6.7, 6.18, 7.5, Y, Y + 1.6);
    this.rig.add({ name: 'fire', pos: [6.05, Y + 0.65, 5.85], color: [1.1, 0.46, 0.12], range: 4.4, mains: false, mode: 'fire', on: false, fixture: this.fireMat, min: [3.0, Y - 0.1, 1.5], max: [7.1, C + 0.1, 7.6] });
    this.spot('furnace', 'INCINERATOR', [5.5, Y + 0.2, 5.95, 6.7, Y + 1.5, 6.4]);

    // 철문
    for (const z of [5.16, 6.34]) b.box(M.rust, -3.5, Y + 1.06, z, 0.18, 2.14, 0.1);
    b.box(M.rust, -3.5, Y + 2.15, 5.75, 0.18, 0.12, 1.28);
    this.hingedDoor('iron', { hinge: [-3.48, Y + 0.01, 6.28], width: 1.06, height: 2.08, leaf: [0, -1], mat: M.doorIron, back: M.rust, edge: M.rust, thick: 0.07, sign: -1, max: 1.7, speed: 0.55, collider: [-3.62, -3.42, 5.2, 6.3, Y, Y + 2.1] });
    this.spot('iron', 'DOOR', [-3.7, Y, 5.15, -3.3, Y + 2.1, 6.35], { range: 2.0 });

    // 야반도주했다는 사람들이 두고 간 짐
    const bag = (m, x, z, r, w = 0.5, h = 0.66, d = 0.24) => {
      b.matrix = new THREE.Matrix4().makeRotationY(r).setPosition(x, Y, z);
      b.box({ front: m, back: m, side: m }, 0, h / 2, 0, w, h, d);
      b.matrix = null;
    };
    bag(M.luggage, -3.05, 2.75, 1.45);
    bag(M.luggage2, -3.1, 3.35, 1.7, 0.46, 0.56);
    bag(M.luggage, -2.72, 3.15, 1.2, 0.42, 0.44);
    bag(M.luggage2, -3.12, 3.95, 1.55, 0.5, 0.7);
    b.box(M.boxCard, -3.15, Y + 0.2, 4.45, 0.45, 0.4, 0.42);
    this.collide(-3.5, -2.5, 2.4, 4.7, Y, Y + 0.8);
    this.spot('luggage', 'LUGGAGE', [-3.5, Y, 2.4, -2.45, Y + 0.95, 4.7]);
    this.spot('stain', 'WALL', [-1.9, Y + 0.6, -0.15, 0.1, Y + 2.1, 0.12]);

    // 천장 배관과 벽걸이 인터폰
    b.tube(M.pipe, [-3.4, C - 0.16, 1.7], [6.95, C - 0.16, 1.7], 0.07, 6);
    b.tube(M.pipeRed, [-3.4, C - 0.14, 5.0], [6.95, C - 0.14, 5.0], 0.06, 6);
    b.tube(M.pipe, [5.0, C - 0.3, 0.05], [5.0, C - 0.3, 7.4], 0.09, 7);
    b.box({ left: M.plastic, side: M.plastic }, 6.96, Y + 1.45, 1.85, 0.06, 0.3, 0.2);
    b.box(M.darkPlastic, 6.91, Y + 1.45, 1.9, 0.05, 0.22, 0.06);
    const pl = ps1({ color: [1, 0.3, 0.12], emit: 0 });
    this.b1PhoneMat = pl;
    b.box(pl, 6.92, Y + 1.55, 1.79, 0.03, 0.04, 0.04);
    this.spot('phoneB1', 'INTERCOM', [6.7, Y + 1.1, 1.6, 7.0, Y + 1.8, 2.1], { range: 2.1 });
    this.mesh(b);

    // 전임자의 메모가 떨어지는 자리
    const mb = new GeoBuilder();
    mb.quad(ps1({ color: [0.9, 0.87, 0.76], emit: 0.1 }), [-0.1, 0.008, 0.07], [0.09, 0.008, 0.08], [0.1, 0.012, -0.07], [-0.08, 0.008, -0.06]);
    this.props.memo = this.mesh(mb);
    this.props.memo.position.set(5.3, Y + 0.004, 5.95);
    this.props.memo.rotation.y = 0.5;
    this.props.memo.visible = false;
    this.spot('memo', 'LETTER', [4.98, Y - 0.1, 5.63, 5.62, Y + 0.35, 6.27], { on: false, range: 2.3 });

    const box = { min: [-3.6, Y - 0.1, -0.05], max: [7.6, C + 0.05, 7.6] };
    const bulb = ps1({ color: [1, 0.76, 0.4], emit: 1 });
    const lb = new GeoBuilder();
    lb.tube(M.darkPlastic, [5.7, C, 1.1], [5.7, C - 0.28, 1.1], 0.01, 4);
    lb.tube(bulb, [5.7, C - 0.28, 1.1], [5.7, C - 0.38, 1.1], 0.036, 6, { capEnd: true });
    this.mesh(lb);
    this.rig.add({ name: 'b1a', pos: [5.7, C - 0.5, 1.1], color: [1, 0.66, 0.32], range: 6, ...box, fixture: bulb, gain: 1.2, mode: 'fluoro' });
    this.fluoro('b1b', 3.3, C, 5.9, 'x', { ...box, range: 5.6, gain: 1.0, mode: 'fluoro' });
    this.fluoro('b1c', -1.7, C, 3.4, 'z', { ...box, max: [0.25, C + 0.05, 7.6], range: 4.6, gain: 0.55, mode: 'dying' });
  }

  // ───────── 제단 ─────────

  buildAltar() {
    const M = this.M;
    const b = new GeoBuilder();
    const Y = -3;
    const C = -0.5;
    const [x0, x1, z0, z1] = [-9, -3.62, 3.4, 8.2];
    b.floor(M.floorBasement, x0, x1, z0, z1, Y, 2.6);
    b.ceil(M.ceilBasement, x0, x1, z0, z1, C);
    this.walk(x0, x1 + 0.1, z0, z1, Y, 'concrete', 'altar');
    this.wall(b, M.cloth, x0, z0, x1, z0, Y, C, { us: 2 });
    this.wall(b, M.cloth, x1, z1, x0, z1, Y, C, { us: 2 });
    this.wall(b, M.cloth, x0, z1, x0, z0, Y, C, { us: 2 });
    this.wall(b, M.cloth, x1, z0, x1, z1, Y, C, { us: 2, holes: [[1.8, 2.9, Y, Y + 2.1]] });
    b.quad(M.rust, [-3.62, Y + 2.1, 5.2], [-3.5, Y + 2.1, 5.2], [-3.5, Y + 2.1, 6.3], [-3.62, Y + 2.1, 6.3]);

    // 제단
    b.box({ top: M.cloth, side: M.cloth }, -8.45, Y + 0.42, 5.3, 0.7, 0.84, 2.2, { cell: 0.6 });
    this.collide(-8.8, -8.08, 4.2, 6.4, Y, Y + 1.2);
    b.box({ right: M.portrait, side: M.brass }, -8.86, Y + 1.55, 5.3, 0.05, 0.86, 0.66, { cell: 0.5 });
    for (const z of [4.35, 6.25]) b.box({ right: M.clothMark, side: null }, -8.92, Y + 1.32, z, 0.03, 1.95, 0.8, { cell: 0.6 });
    b.tube(M.brass, [-8.35, Y + 0.84, 5.3], [-8.35, Y + 0.95, 5.3], 0.08, 8, { r1: 0.14 });
    b.tube(M.salt, [-8.35, Y + 0.93, 5.3], [-8.35, Y + 1.05, 5.3], 0.12, 8, { r1: 0.02 });
    this.flames = [];
    const flame = ps1({ color: [1, 0.72, 0.28], emit: 1, side: THREE.DoubleSide });
    this.flameMat = flame;
    for (const z of [4.45, 4.75, 5.85, 6.15]) {
      b.tube(M.candle, [-8.3, Y + 0.84, z], [-8.3, Y + 1.02, z], 0.025, 5, { capEnd: true });
      const f = new GeoBuilder();
      f.quad(flame, [-0.018, 0, 0], [0.018, 0, 0], [0.003, 0.075, 0], [-0.003, 0.075, 0]);
      f.quad(flame, [0, 0, 0.018], [0, 0, -0.018], [0, 0.075, -0.003], [0, 0.075, 0.003]);
      const g = this.mesh(f);
      g.position.set(-8.3, Y + 1.03, z);
      this.flames.push(g);
    }
    this.spot('altar', 'ALTAR', [-8.9, Y + 0.6, 4.2, -8.0, Y + 1.9, 6.4], { range: 2.1 });

    // 북쪽 벽: 입주자 사진. 그 아래 줄지어 놓인 신발
    b.box({ front: M.idWall, side: M.metalDark }, -6.1, Y + 1.45, 3.43, 2.6, 1.3, 0.04, { cell: 0.7 });
    this.spot('photos', 'PHOTOS', [-7.4, Y + 0.8, 3.25, -4.8, Y + 2.1, 3.6]);
    for (let i = 0; i < 7; i++) {
      for (const k of [-0.055, 0.055]) {
        b.matrix = new THREE.Matrix4().makeRotationY((i % 3) * 0.08 - 0.08).setPosition(-7.3 + i * 0.38 + k, Y, 3.68);
        b.taper(M.rubberShoe, 0, 0, 0.055, 0, [0.085, 0.24], [0.06, 0.19]);
        b.matrix = null;
      }
    }
    this.spot('shoes', 'SHOES', [-7.5, Y - 0.05, 3.45, -4.85, Y + 0.4, 3.95]);

    // 남쪽 벽: 옷걸이에 걸린 흰 두루마기
    b.tube(M.metalDark, [-6.8, Y + 1.95, 8.02], [-4.0, Y + 1.95, 8.02], 0.018, 5);
    for (let i = 0; i < 5; i++) b.taper(M.robe, -6.5 + i * 0.58, Y + 0.55, Y + 1.88, 7.98, [0.46, 0.16], [0.36, 0.12]);
    this.spot('robes', 'ROBE', [-6.9, Y + 0.5, 7.7, -3.9, Y + 2.05, 8.2]);

    // 쇠창살 칸
    const [cx, cz] = [-7.3, 6.75];
    b.quad(M.bars, [cx, Y, 8.2], [cx, Y, cz], [cx, C, cz], [cx, C, 8.2], { uv: [0, 0, 1.6, 2.6] });
    b.quad(M.bars, [x0, Y, cz], [cx - 0.8, Y, cz], [cx - 0.8, C, cz], [x0, C, cz], { uv: [0, 0, 1, 2.6] });
    this.collide(cx - 0.04, cx + 0.04, cz, z1, Y, C);
    this.collide(x0, cx - 0.8, cz - 0.04, cz + 0.04, Y, C);
    this.hingedDoor('cell', { hinge: [cx - 0.8, Y, cz], width: 0.8, height: 2.45, leaf: [1, 0], mat: M.bars, back: M.bars, edge: M.metalDark, thick: 0.02, sign: 1, max: 1.5, collider: [cx - 0.8, cx, cz - 0.04, cz + 0.04, Y, C] });
    this.spot('cell', 'CELL', [cx - 1.0, Y + 0.2, cz - 0.25, cx + 0.2, Y + 2.2, cz + 0.4], { range: 2.1 });
    b.box({ top: M.cloth, side: M.boxCard }, -8.5, Y + 0.06, 7.7, 0.8, 0.12, 0.7);
    // 바닥 방석
    for (const [x, z] of [[-6.8, 4.9], [-6.8, 5.7], [-6.0, 4.9], [-6.0, 5.7]]) b.box({ top: M.cloth, side: M.cloth }, x, Y + 0.035, z, 0.5, 0.07, 0.5);
    this.mesh(b);

    const box = { min: [-9.1, Y - 0.1, 3.3], max: [-3.0, C + 0.05, 8.3] };
    this.rig.add({ name: 'altarL', pos: [-7.7, Y + 1.35, 4.6], color: [1.05, 0.64, 0.3], range: 4.2, mode: 'candle', mains: false, on: false, ...box, fixture: flame });
    this.rig.add({ name: 'altarR', pos: [-7.7, Y + 1.35, 6.1], color: [1.05, 0.6, 0.27], range: 4.4, mode: 'candle', mains: false, on: false, ...box });
  }

  // ───────── 현관 앞 골목 (CCTV와 유리문 너머로 보이는 부분) ─────────

  buildStreetFront() {
    const M = this.M;
    const b = new GeoBuilder(1.4);
    b.floor(M.asphalt, -7, 0, -4, 8, 0, 1.6);
    b.wall(M.brick, 0, -4, 0, 8, 0, 3.4, { us: 1.1, vs: 1.1, holes: [[5.2, 6.8, 0, 2.2]] });
    b.wall(M.blockWall, -6.4, 8, -6.4, -4, 0, 2.3, { us: 4.6, vs: 2.3 });
    b.box(M.metalDark, -0.5, 2.38, 2, 1.0, 0.08, 2.0);
    b.tube(M.pipe, [-5.6, 0, 0.1], [-5.6, 4.4, 0.1], 0.11, 7);
    b.tube(M.metalDark, [-5.6, 4.3, 0.1], [-4.6, 4.45, 0.5], 0.04, 5);
    const lamp = ps1({ color: [1, 0.84, 0.56], emit: 1 });
    b.box(lamp, -4.5, 4.38, 0.55, 0.34, 0.1, 0.18);
    b.box(M.boxCard, -5.9, 0.25, 4.4, 0.6, 0.5, 0.6);
    b.box(M.cloth, -5.7, 0.18, 5.2, 0.8, 0.36, 0.6);
    this.mesh(b);
    const box = { min: [-7.2, -0.1, -4.2], max: [0.6, 3.0, 8.2] };
    this.rig.add({ name: 'street', pos: [-4.2, 2.95, 0.9], color: [1, 0.78, 0.46], range: 7.6, mains: false, ...box, fixture: lamp, gain: 0.95 });
    const porch = ps1({ color: [0.9, 1, 0.92], emit: 1 });
    const pb = new GeoBuilder();
    pb.box(porch, -0.55, 2.31, 2, 0.3, 0.06, 0.3);
    this.mesh(pb);
    this.rig.add({ name: 'porch', pos: [-0.75, 2.1, 2], color: [0.72, 0.92, 0.78], range: 3.4, ...box, fixture: porch, gain: 0.8 });
  }

  // ───────── 건물 전경 세트 (타이틀 · 탈출 장면) ─────────

  buildExteriorSet() {
    const M = this.M;
    const g = new THREE.Group();
    g.position.set(200, 0, 0);
    const b = new GeoBuilder(1.5);
    const W = 6.2;
    const H = 8.7;
    b.quad(M.asphalt, [-16, 0, 16], [16, 0, 16], [16, 0, 0], [-16, 0, 0], { uv: [0, 0, 18, 9] });
    b.wall(M.brick, -W, 0, W, 0, 0, H, { us: 1.5, vs: 1.5, holes: [[4.5, 6.3, 0, 2.35]] });
    b.box(M.metalDark, 0, H + 0.12, -0.1, W * 2 + 0.3, 0.26, 0.5);
    for (const y of [2.95, 5.75]) b.box(M.metalDark, 0, y, 0.02, W * 2, 0.12, 0.1);
    this.facadeWindows = [];
    const win = (x, y, mat, w = 1.35, h = 1.15) => {
      const m = ps1({ map: this.T[mat], emit: mat === 'windowLit' ? 0.9 : 0.05 });
      b.box({ front: m, side: M.metalDark }, x, y, 0.03, w, h, 0.08, { cell: 0.7 });
      this.facadeWindows.push({ x, y, m, map: this.T[mat], emit: mat === 'windowLit' ? 0.9 : 0.05 });
    };
    const xs = [-4.7, -2.2, 1.6, 4.4];
    for (const x of xs.slice(2)) win(x, 1.6, 'windowDark');
    win(-4.7, 1.6, 'windowDark');
    xs.forEach((x, i) => win(x, 4.4, i === 1 ? 'windowLit' : 'windowDark'));
    xs.forEach((x, i) => win(x, 7.2, i % 2 ? 'windowBoard' : 'windowDark'));
    // 현관
    b.wall(M.black, -1.7, -0.5, 0.1, -0.5, 0, 2.35);
    b.quad(M.gate, [-1.65, 0, -0.1], [-0.8, 0, -0.1], [-0.8, 2.25, -0.1], [-1.65, 2.25, -0.1]);
    b.quad(M.gate, [-0.8, 0, -0.1], [0.05, 0, -0.1], [0.05, 2.25, -0.1], [-0.8, 2.25, -0.1]);
    b.box(M.metalDark, -0.8, 2.5, 0.55, 2.3, 0.1, 1.2);
    b.box({ front: M.villaPlate, side: M.brass }, -0.8, 2.72, 0.95, 1.6, 0.36, 0.08);
    const sign = ps1({ map: this.T.signLit, emit: 0.75 });
    this.signMat = sign;
    b.box({ front: sign, side: M.metalDark }, 0.86, 4.2, 0.36, 0.72, 1.9, 0.16);
    b.box({ front: M.banner, side: null }, 0.6, 6.02, 0.12, 5.4, 0.62, 0.02, { cell: 0.9 });
    // 가스 배관, 실외기
    for (const x of [-3.45, 3.1, 5.6]) b.tube(M.pipe, [x, 0, 0.12], [x, H, 0.12], 0.05, 5);
    for (const [x, y] of [[-4.7, 3.45], [4.4, 6.25], [1.9, 3.4]]) b.box(M.metal, x, y, 0.3, 0.8, 0.52, 0.4);
    // 옆 건물의 검은 덩어리. 왼쪽 건물과는 벽이 붙어 있다
    b.box(M.brick, -11.2, 4.7, -1.2, 9.9, 9.4, 3, { us: 1.7, shade: 0.42 });
    b.box(M.blockWall, 10.6, 3.6, -0.4, 8.4, 7.2, 3, { us: 5, shade: 0.4 });
    b.box({ front: M.blockWall, side: M.blockWall }, 8.6, 0.95, 2.2, 5.6, 1.9, 0.2);
    // 전봇대와 전선
    b.tube(M.pipe, [-5.4, 0, 3.4], [-5.4, 8.6, 3.4], 0.15, 7, { r1: 0.11 });
    b.box(M.metalDark, -5.4, 7.9, 3.4, 1.6, 0.1, 0.1);
    for (const [y, z] of [[7.95, 3.4], [7.5, 3.4], [7.05, 3.5]]) {
      b.tube(M.black, [-16, y + 0.8, z + 2], [-5.4, y, z], 0.02, 3);
      b.tube(M.black, [-5.4, y, z], [15, y + 0.9, z - 1.6], 0.02, 3);
    }
    b.tube(M.metalDark, [-5.4, 5.6, 3.4], [-4.3, 5.9, 3.9], 0.04, 5);
    const lamp = ps1({ color: [1, 0.84, 0.56], emit: 1 });
    b.box(lamp, -4.2, 5.86, 3.95, 0.42, 0.12, 0.24);
    for (const [x, z, s] of [[-3.7, 0.7, 0.5], [-3.1, 0.6, 0.4], [-3.45, 1.1, 0.42], [3.6, 0.6, 0.5]]) b.box(M.cloth, x, s * 0.42, z, s * 1.3, s * 0.85, s, { shade: 0.35 });
    b.build(g);
    this.scene.add(g);
    this.extSet = g;
    // 설계도에는 없는 네 번째 층
    const f = new GeoBuilder(1.5);
    const R = H + 0.25;
    f.wall(M.brick, -W, 0, W, 0, R, R + 2.75, { us: 1.5, vs: 1.5 });
    f.box(M.metalDark, 0, R + 2.87, -0.1, W * 2 + 0.3, 0.26, 0.5);
    xs.forEach((x, i) => {
      const m = ps1({ map: this.T[i === 1 ? 'windowWatch' : 'windowBoard'], emit: i === 1 ? 0.95 : 0.03 });
      f.box({ front: m, side: M.metalDark }, x, R + 1.42, 0.03, 1.35, 1.15, 0.08, { cell: 0.7 });
    });
    this.fourth = this.mesh(f, g);
    const box = { min: [180, -1, -4], max: [220, 12, 20] };
    this.rig.add({ name: 'extStreet', pos: [196, 5.6, 4.1], color: [1.1, 0.82, 0.48], range: 11, mains: false, ...box });
    this.rig.add({ name: 'extSign', pos: [200.9, 4.2, 1.4], color: [0.55, 0.62, 0.5], range: 3.4, mains: false, mode: 'fluoro', ...box, fixture: sign, gain: 0.85 });
    this.rig.add({ name: 'extPorch', pos: [199.2, 2.2, 1.1], color: [0.6, 0.8, 0.66], range: 3.6, mains: false, ...box });
    this.rig.add({ name: 'extDawn', pos: [204, 11, 16], color: [0.42, 0.5, 0.62], range: 34, mains: false, on: false, ...box });
    this.titleCam = { pos: new THREE.Vector3(201.3, 1.55, 10.8), look: new THREE.Vector3(198.1, 3.7, 0), fov: 52 };
  }

  // ───────── 엔딩의 안테나 TV 와 뉴스 스튜디오 ─────────

  buildBroadcast() {
    const M = this.M;
    const [X, Z] = [300, 0];
    const b = new GeoBuilder(0.4);
    b.floor(M.floorOffice, X - 2.4, X + 2.4, -1.2, 3.4, 0, 1.2);
    // 네 발로 선 나무 상자형 브라운관 TV
    for (const [x, z] of [[-0.3, -0.16], [0.3, -0.16], [-0.3, 0.16], [0.3, 0.16]]) b.taper(M.tvWood, X + x, 0, 0.1, z, [0.03, 0.03], [0.05, 0.05]);
    b.box({ front: M.tvFront, side: M.tvWood, top: M.tvWood }, X, 0.36, 0, 0.72, 0.52, 0.42, { cell: 0.36 });
    b.taper(M.darkPlastic, X, 0.16, 0.56, -0.3, [0.5, 0.2], [0.42, 0.16]);
    // 실내 안테나와 은박지
    b.taper(M.darkPlastic, X + 0.06, 0.62, 0.665, -0.02, [0.12, 0.09], [0.07, 0.05]);
    b.tube(M.metal, [X + 0.05, 0.66, -0.02], [X - 0.3, 1.18, -0.1], 0.006, 4, { capEnd: true });
    b.tube(M.metal, [X + 0.07, 0.66, -0.02], [X + 0.36, 1.1, -0.06], 0.006, 4, { capEnd: true });
    b.box(M.metal, X - 0.3, 1.18, -0.1, 0.05, 0.04, 0.03).box(M.metal, X + 0.36, 1.1, -0.06, 0.045, 0.045, 0.03);
    b.tube(M.black, [X + 0.3, 0.12, -0.2], [X + 1.5, 0.01, -0.9], 0.009, 3);
    this.mesh(b);
    const s = new GeoBuilder(1);
    this.tvMat = tvMaterial();
    s.quad(this.tvMat, [X - 0.298, 0.187, 0.2125], [X + 0.152, 0.187, 0.2125], [X + 0.152, 0.555, 0.2125], [X - 0.298, 0.555, 0.2125], { nu: 1, nv: 1 });
    this.tvScreen = this.mesh(s);
    this.rig.add({ name: 'tv', pos: [X - 0.07, 0.42, 0.62], color: [0.5, 0.66, 0.95], range: 2.5, mains: false, on: false, min: [X - 4, -0.1, -2], max: [X + 4, 3, 5] });
    this.tvCam = { pos: new THREE.Vector3(X + 0.02, 0.62, 2.05), look: new THREE.Vector3(X, 0.5, 0), fov: 44 };
    // 크레딧이 오르는 동안의 자리. 텔레비전이 왼쪽으로 비켜 앉고 오른쪽이 비어 있다
    this.tvNear = { pos: new THREE.Vector3(X + 0.17, 0.42, 1.32), look: new THREE.Vector3(X + 0.17, 0.36, 0), fov: 44 };

    // 뉴스 스튜디오
    const S = 330;
    const n = new GeoBuilder(0.8);
    const back = ps1({ map: this.T.studio, emit: 0.55 });
    n.box({ front: back, side: null }, S, 1.6, -1.3, 4.4, 2.6, 0.05, { cell: 0.8 });
    n.box({ front: M.tvWood, top: M.desk, side: M.tvWood }, S, 0.55, 0.62, 2.0, 1.1, 0.5);
    n.box({ top: M.paperEdge, side: M.paperEdge }, S + 0.02, 1.108, 0.66, 0.3, 0.014, 0.22);
    n.tube(M.black, [S - 0.3, 1.1, 0.7], [S - 0.24, 1.28, 0.62], 0.01, 4).tube(M.black, [S - 0.24, 1.28, 0.62], [S - 0.22, 1.34, 0.6], 0.022, 5, { capEnd: true });
    this.mesh(n);
    this.rig.add({ name: 'studio', pos: [S - 0.7, 2.3, 1.9], color: [1.05, 0.98, 0.88], range: 5, mains: false, on: false, gain: 1.25, min: [S - 4, -1, -3], max: [S + 4, 4, 6] });
    this.studio = new THREE.Vector3(S, 0, 0);
    // 실종자 사진의 뒷배경
    const wall = new GeoBuilder(1);
    wall.wall(ps1({ color: [0.5, 0.54, 0.56] }), S - 1, -0.75, S + 1, -0.75, 0.8, 2.3);
    this.photoWall = this.mesh(wall);
    this.photoWall.visible = false;
    // 순찰차 경광등. 건물 앞과 제단 앞
    const ext = { min: [180, -1, -4], max: [220, 12, 20] };
    const beacon = { range: 9, mains: false, mode: 'alarm', on: false };
    this.rig.add({ name: 'copRed', pos: [197.2, 1.5, 5.4], color: [1.7, 0.24, 0.16], ...beacon, ...ext });
    this.rig.add({ name: 'copBlue', pos: [203.2, 1.5, 5.4], color: [0.26, 0.5, 1.8], ...beacon, ...ext });
    this.rig.add({ name: 'copLamp', pos: [-4.6, -1.0, 6.6], color: [0.9, 0.95, 1], range: 6, mains: false, on: false, min: [-9.1, -3.1, 3.3], max: [-3.0, -0.45, 8.3] });
  }

  // ───────── 사건 때만 나타나는 것들 ─────────

  buildEventProps() {
    const M = this.M;
    const prop = (name, fn, cell = 0.6) => {
      const b = new GeoBuilder(cell);
      fn(b);
      this.props[name] = this.mesh(b);
      this.props[name].visible = false;
    };
    // 창턱에 놓고 간 택배 상자
    prop('parcel', (b) => b.box(M.boxCard, 1.5, 1.09, 4.05, 0.3, 0.2, 0.2));
    // 마지막 날 아침 창턱에 올라오는 것
    prop('pay', (b) => {
      const env = ps1({ color: [0.78, 0.68, 0.46] });
      b.box(env, 1.6, 1.0, 4.09, 0.27, 0.028, 0.13);
      b.box(M.redPaint, 1.6, 1.015, 4.09, 0.05, 0.004, 0.05);
    });
    prop('whiteCloth', (b) => {
      b.box(M.cloth, 2.36, 1.003, 4.09, 0.34, 0.035, 0.15);
      b.box(M.clothMark, 2.36, 1.03, 4.09, 0.3, 0.022, 0.13);
    });
    // 201호로 들어갈 굵은소금 네 포대
    prop('saltBags', (b) => {
      for (let i = 0; i < 4; i++) b.box({ top: M.cloth, side: M.cloth }, 1.75 + (i % 2) * 0.03, 0.09 + i * 0.17, 3.7, 0.72, 0.16, 0.42);
    });
    this.saltBlock = this.collide(1.35, 2.15, 3.45, 3.95, 0, 0.8);
    this.saltBlock.on = false;
    // 무언가를 끌고 간 젖은 자국: 2층 계단에서 현관까지
    const wet = ps1({ map: this.T.shadow, color: [0.55, 0.6, 0.7], dither: 0.95, affine: 0 });
    prop('drag', (b) => {
      const path = [[7.0, 0.75], [5.6, 1.2], [4.2, 1.75], [2.8, 2.0], [1.4, 2.0], [0.2, 2.0]];
      for (let i = 0; i < path.length - 1; i++) {
        const [x0, z0] = path[i];
        const [x1, z1] = path[i + 1];
        const L = Math.hypot(x1 - x0, z1 - z0);
        const nx = (-(z1 - z0) / L) * 0.3;
        const nz = ((x1 - x0) / L) * 0.3;
        const e = 0.28;
        const ax = x0 - ((x1 - x0) / L) * e;
        const az = z0 - ((z1 - z0) / L) * e;
        const bx = x1 + ((x1 - x0) / L) * e;
        const bz = z1 + ((z1 - z0) / L) * e;
        const y = 0.008 + i * 0.0015;
        b.quad(wet, [ax + nx, y, az + nz], [ax - nx, y, az - nz], [bx - nx, y, bz - nz], [bx + nx, y, bz + nz], { nu: 1, nv: 2 });
      }
    });
    // 책상 위에 벗어 놓은 관리실 열쇠
    prop('keys', (b) => {
      b.tube(M.metal, [2.02, 0.75, 4.55], [2.02, 0.756, 4.55], 0.035, 8, { capEnd: true });
      for (const [x, z, r] of [[2.07, 4.6, 0.6], [2.0, 4.64, 1.7], [1.94, 4.59, 2.6]]) {
        b.matrix = new THREE.Matrix4().makeRotationY(r).setPosition(x, 0.752, z);
        b.box(M.brass, 0, 0, 0, 0.03, 0.007, 0.03).box(M.brass, 0.05, 0, 0, 0.075, 0.006, 0.011).box(M.brass, 0.078, 0, 0.01, 0.012, 0.006, 0.012);
        b.matrix = null;
      }
    });
    // 뉴스 화면에서 현관과 제단 앞에 쳐진 출입금지 띠
    prop('tape', (b) => {
      const tape = ps1({ map: this.T.policeTape, side: THREE.DoubleSide });
      const strip = (p, q, y, h = 0.09) => b.quad(tape, [p[0], y, p[1]], [q[0], y + 0.03, q[1]], [q[0], y + 0.03 + h, q[1]], [p[0], y + h, p[1]], { uv: [0, 0, Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.72, 1] });
      strip([197.0, 1.9], [201.4, 1.9], 0.92, 0.12);
      strip([196.4, 0.5], [200.4, 1.5], 1.25, 0.12);
      strip([-5.2, 8.1], [-5.4, 3.5], -2.05);
      strip([-5.5, 8.1], [-5.2, 3.5], -1.72);
    });
    // 2층 분전함
    this.spot('panel2', 'FUSE BOX', [1.42, 4.38, 2.95, 1.98, 4.84, 3.16]);
    // 정전 때 도는 붉은 비상등
    const red = { color: [0.95, 0.09, 0.05], mains: false, mode: 'alarm', on: false };
    this.rig.add({ name: 'em1', pos: [3.5, 2.35, 2.05], range: 6.4, min: [-0.1, -0.2, -0.05], max: [8.8, 2.7, 4.02], ...red });
    this.rig.add({ name: 'em2', pos: [2.4, 5.2, 2.25], range: 6.4, min: [-7.6, 2.9, -0.05], max: [7.1, 5.5, 3.15], ...red });
    this.rig.add({ name: 'emS', pos: [10.4, 1.9, 1.5], range: 6.6, min: [6.6, -3.2, -0.05], max: [11.3, 5.7, 3.05], ...red });
    this.rig.add({ name: 'emB', pos: [4.9, -0.95, 3.2], range: 7.4, min: [-3.6, -3.1, -0.05], max: [7.6, -0.5, 7.6], ...red });
  }

  /** 바깥에서 올려다본 창문마다 흰 사람이 선다 */
  watchers(on, i = null) {
    this.facadeWindows.forEach((w, k) => {
      if (i != null && i !== k) return;
      w.m.uniforms.map.value = on ? this.T.windowWatch : w.map;
      w.m.uniforms.uEmit.value.setScalar(on ? 0.62 : w.emit);
    });
  }

  lightWindow(i, on) {
    const w = this.facadeWindows[i];
    w.m.uniforms.map.value = on ? this.T.windowLit : w.map;
    w.m.uniforms.uEmit.value.setScalar(on ? 0.9 : w.emit);
  }

  /** 한 층이 더 생기고, 불은 그 층에만 켜진다 */
  fourthFloor(on) {
    this.fourth.visible = on;
    this.facadeWindows.forEach((w) => {
      if (w.map !== this.T.windowLit) return;
      w.m.uniforms.map.value = on ? this.T.windowDark : w.map;
      w.m.uniforms.uEmit.value.setScalar(on ? 0.05 : w.emit);
    });
    this.rig.get('extSign').on = !on;
  }

  /** 문틈에 반쯤 꽂힌 종이. 위쪽 절반이 앞으로 처져 있다 */
  flyer(id, x, y, z) {
    const b = new GeoBuilder();
    const m = this.M.flyer;
    b.quad(m, [-0.07, 0, 0], [0.07, 0, 0], [0.07, 0.17, 0.012], [-0.07, 0.17, 0.012], { uv: [0, 0, 1, 0.55], nu: 1, nv: 1 });
    b.quad(m, [-0.07, 0.17, 0.012], [0.07, 0.17, 0.012], [0.068, 0.29, 0.07], [-0.074, 0.285, 0.06], { uv: [0, 0.55, 1, 1], nu: 1, nv: 1 });
    const mesh = this.mesh(b);
    mesh.position.set(x, y, z);
    this.props[id] = mesh;
    this.spot(id, 'LETTER', [x - 0.15, y - 0.1, z - 0.1, x + 0.15, y + 0.36, z + 0.16]);
  }

  /** 셋째 날부터 2층에, 넷째 날부터는 1층 문틈에도 흰 종이가 꽂힌다 */
  flyers(day) {
    this.props.flyer201.visible = this.spots.flyer201.on = day >= 3;
    this.props.flyer101.visible = this.spots.flyer101.on = day >= 4;
    this.flyerFall = 0;
    this.dropFlyer(0);
  }

  /** 201호가 열리면 꽂혀 있던 종이가 바닥으로 떨어진다. k 는 0(문틈)에서 1(바닥)까지 */
  dropFlyer(k) {
    const f = this.props.flyer201;
    const e = k * k;
    f.position.set(2.58 - Math.sin(k * 5) * 0.09, 4.24 - e * 1.225, 1.47 + k * 0.42);
    f.rotation.set(-e * 1.47, Math.sin(k * 7) * 0.5 * k, Math.sin(k * 9) * 0.35 * (1 - k));
    if (k >= 1) this.spots.flyer201.on = false;
  }

  /** 분리수거함 앞에 놓인 봉투의 수 */
  bags(n) {
    this.props.bags.forEach((b, i) => (b.visible = i < n));
  }

  /** 벽돌로 막은 자리가 401호 문이 된다 */
  brick401(on) {
    this.props.door401.visible = on;
    this.spots.door401.on = on;
    this.spots.brick.on = !on;
  }

  /** 하룻밤을 새로 시작할 때의 상태로 되돌린다 */
  reset(day) {
    for (const id in this.doors) this.setDoor(id, 0, true);
    for (const id in this.lamps) this.lamps[id] = false;
    this.drawConsole();
    this.rig.reset();
    this.sash.reset();
    for (const k of ['faxPaper', 'memo', 'parcel', 'saltBags', 'drag', 'pay', 'whiteCloth', 'keys', 'door401', 'threads', 'lock202', 'tape']) this.props[k].visible = false;
    this.watchers(false);
    this.fourthFloor(false);
    this.photoWall.visible = false;
    this.props.gateChain.visible = day === 5;
    this.bags([0, 1, 1, 4, 5, 5][day] ?? 0);
    this.flyers(day);
    this.brick401(false);
    this.props.chair.visible = false;
    this.props.valve.rotation.z = 0;
    this.props.salt.visible = true;
    this.b1PhoneMat.uniforms.uEmit.value.setScalar(0);
    this.gateBlock.on = true;
    this.saltBlock.on = false;
    this.spots.memo.on = false;
    this.monitorMat.uniforms.uOn.value = 1;
    for (const id in this.desk) this.desk[id].glow = 0;
  }

  buildCameras() {
    const cam = (name, sub, pos, look, fov) => {
      const c = new THREE.PerspectiveCamera(fov, 4 / 3, 0.05, 60);
      c.position.set(...pos);
      c.lookAt(...look);
      c.updateMatrixWorld();
      return { name, sub, cam: c };
    };
    this.cctv = [
      cam('CAM 1', '1F 현관', [-0.18, 1.98, 2.62], [-1.9, 1.02, 1.62], 74),
      cam('CAM 2', '2F 복도', [6.75, 5.28, 2.85], [1.4, 3.55, 2.1], 66),
      cam('CAM 3', 'B1 보일러실', [6.8, -0.75, 0.25], [2.4, -2.35, 3.5], 80),
    ];
  }

  // ───────── 추격자가 쓰는 길 ─────────

  buildNav() {
    const N = {
      b1e: [6.1, 0.75, -3], b1n: [3.4, 1.0, -3], b1nw: [-0.4, 1.0, -3], b1fuse: [-2.3, 1.1, -3], b1w: [-1.5, 3.3, -3], b1sw: [-1.5, 5.6, -3],
      b1s: [1.6, 5.3, -3], b1se: [4.6, 5.35, -3], b1em: [5.2, 3.3, -3], iron: [-2.9, 5.75, -3], alt1: [-4.6, 5.75, -3], alt2: [-6.4, 5.75, -3],
      s1: [7.4, 0.7, -2.8], s2: [9.9, 0.7, -1.5], s3: [10.4, 1.5, -1.5], s4: [9.9, 2.3, -1.5], s5: [7.3, 2.3, -0.15], l1: [6.4, 2.3, 0], l2: [6.4, 0.8, 0],
      l3: [3.9, 2.0, 0], gate: [0.7, 2.0, 0], off1: [3.82, 3.5, 0], off2: [3.82, 4.7, 0], off3: [2.9, 5.6, 0],
      u1: [7.4, 0.7, 0.2], u2: [9.9, 0.7, 1.5], u3: [10.4, 1.5, 1.5], u4: [9.9, 2.3, 1.5], u5: [7.3, 2.3, 2.85], f1: [6.2, 2.3, 3], f2: [3.0, 2.25, 3],
      f3: [0, 2.25, 3], f4: [-3.5, 2.25, 3], f5: [-6.4, 2.25, 3],
    };
    const E = [
      ['b1e', 'b1n'], ['b1n', 'b1nw'], ['b1nw', 'b1fuse'], ['b1fuse', 'b1w'], ['b1nw', 'b1w'], ['b1w', 'b1sw'], ['b1sw', 'b1s'], ['b1s', 'b1se'], ['b1se', 'b1em'],
      ['b1em', 'b1e'], ['b1sw', 'iron'], ['iron', 'alt1'], ['alt1', 'alt2'], ['b1e', 's1'], ['s1', 's2'], ['s2', 's3'], ['s3', 's4'], ['s4', 's5'], ['s5', 'l1'],
      ['l1', 'l2'], ['l1', 'l3'], ['l2', 'l3'], ['l3', 'gate'], ['l3', 'off1'], ['off1', 'off2'], ['off2', 'off3'], ['l2', 'u1'], ['u1', 'u2'], ['u2', 'u3'],
      ['u3', 'u4'], ['u4', 'u5'], ['u5', 'f1'], ['f1', 'f2'], ['f2', 'f3'], ['f3', 'f4'], ['f4', 'f5'],
    ];
    this.nav = { nodes: {}, edges: {} };
    for (const k in N) {
      this.nav.nodes[k] = new THREE.Vector3(N[k][0], N[k][2], N[k][1]);
      this.nav.edges[k] = [];
    }
    for (const [a, c] of E) {
      const d = this.nav.nodes[a].distanceTo(this.nav.nodes[c]);
      this.nav.edges[a].push([c, d]);
      this.nav.edges[c].push([a, d]);
    }
  }

  nearestNode(p) {
    let best = null;
    let bd = 1e9;
    for (const k in this.nav.nodes) {
      const n = this.nav.nodes[k];
      const d = Math.hypot(n.x - p.x, n.z - p.z) + Math.abs(n.y - p.y) * 3;
      if (d < bd) {
        bd = d;
        best = k;
      }
    }
    return best;
  }

  /** 다익스트라. 노드가 서른 개 남짓이라 매번 새로 찾아도 가볍다. */
  path(from, to) {
    const dist = { [from]: 0 };
    const prev = {};
    const open = new Set([from]);
    while (open.size) {
      let cur = null;
      for (const k of open) if (cur === null || dist[k] < dist[cur]) cur = k;
      if (cur === to) break;
      open.delete(cur);
      for (const [n, d] of this.nav.edges[cur]) {
        const nd = dist[cur] + d;
        if (nd < (dist[n] ?? 1e9)) {
          dist[n] = nd;
          prev[n] = cur;
          open.add(n);
        }
      }
    }
    const out = [to];
    let c = to;
    while (prev[c]) {
      c = prev[c];
      out.unshift(c);
    }
    return { nodes: out, length: dist[to] ?? 1e9 };
  }

  // ───────── 질의 ─────────

  /** 현재 높이에서 디딜 수 있는 바닥. 없으면 null */
  floorAt(x, z, y) {
    let best = null;
    for (const f of this.floors) {
      if (x < f.x0 || x > f.x1 || z < f.z0 || z > f.z1) continue;
      const h = typeof f.h === 'function' ? f.h(x, z) : f.h;
      if (h > y + 0.5 || h < y - 0.75) continue;
      if (!best || h > best.y) best = { y: h, surface: f.surface, zone: f.zone };
    }
    return best;
  }

  /** 두 점 사이가 벽으로 막혔는지 (눈높이 기준) */
  blocked(a, c) {
    const n = Math.ceil(Math.hypot(c.x - a.x, c.z - a.z) / 0.12);
    const y = a.y;
    for (let i = 1; i < n; i++) {
      const x = a.x + ((c.x - a.x) * i) / n;
      const z = a.z + ((c.z - a.z) * i) / n;
      for (const k of this.colliders) if (k.on && y > k.y0 && y < k.y1 && x > k.x0 && x < k.x1 && z > k.z0 && z < k.z1) return true;
    }
    return false;
  }

  update(dt) {
    this.time += dt;
    for (const id in this.doors) {
      const d = this.doors[id];
      if (Math.abs(d.open - d.target) > 0.0005) {
        const s = d.speed * dt;
        d.open += Math.max(-s, Math.min(s, d.target - d.open));
      }
      d.group.rotation.y = d.sign * d.open * d.max;
    }
    for (const id in this.desk) {
      const it = this.desk[id];
      it.cur = (it.cur ?? 0) + ((it.glow ?? 0) - (it.cur ?? 0)) * Math.min(1, dt * 14);
      for (const m of it.mats) m.uniforms.uBoost.value = it.cur;
    }
    if (this.flyerFall < 1 && this.doors.d201.open > 0.04 && this.props.flyer201.visible) {
      this.flyerFall = Math.min(1, this.flyerFall + dt * 0.8);
      this.dropFlyer(this.flyerFall);
    }
    this.props.tankShoe.position.y = -2.28 + Math.sin(this.time * 0.9) * 0.008;
    this.props.tankShoe.rotation.y = 0.8 + this.time * 0.02;
    const fl = this.rig.get('altarL');
    for (let i = 0; i < this.flames.length; i++) {
      this.flames[i].visible = fl.on;
      this.flames[i].scale.y = 0.85 + 0.25 * Math.sin(this.time * 9 + i * 2.1);
    }
    this.M.water.uniforms.uUvOff.value.set(Math.sin(this.time * 0.2) * 0.05, this.time * 0.01);
  }
}
