import type { HanyangMapData, ZoneDef } from '../core/types';
import { pointInOBB, pointInRect } from '../core/MathUtil';

export interface HideZone {
  id: string;
  type: 'anchae' | 'gibang';
  name: string;
  cx: number;
  cz: number;
  hw: number;
  hd: number;
  rot: number;
  /** 숨을 수 있는 방문 (월드 좌표, 문 바로 바깥) */
  doors: { x: number; z: number; yaw: number }[];
  /** 대문 (남자 포졸이 기다리는 곳) */
  gate: { x: number; z: number };
}

export interface AreaRect {
  id: string;
  cx: number;
  cz: number;
  hw: number;
  hd: number;
  rot: number;
}

/** 지명·특수 구역 조회 */
export class Zones {
  private zones: ZoneDef[];
  readonly hide: HideZone[] = [];
  readonly gwana: AreaRect[] = [];
  /** 대궐 담장 안 (함부로 들면 금군이 덮침) */
  readonly palace: (AreaRect & { gateX: number; gateZ: number })[] = [];
  readonly wallZ: number;

  constructor(map: HanyangMapData) {
    this.zones = [...map.zones].sort((a, b) => b.priority - a.priority);
    this.wallZ = map.wall.points[0][1];
  }

  zoneAt(x: number, z: number): ZoneDef | null {
    for (const zn of this.zones) if (pointInRect(x, z, zn.rect)) return zn;
    return null;
  }

  /** HUD 지명 — 도성 안은 '한양부 ' 접두 */
  nameAt(x: number, z: number): string {
    const zn = this.zoneAt(x, z);
    if (!zn) return z > this.wallZ ? '성저십리' : '한양부';
    return zn.inside ? `한양부 ${zn.name}` : zn.name;
  }

  insideWall(z: number): boolean {
    return z < this.wallZ;
  }

  hideZoneAt(x: number, z: number, margin = 0): HideZone | null {
    for (const h of this.hide) if (pointInOBB(x, z, h.cx, h.cz, h.hw, h.hd, h.rot, margin)) return h;
    return null;
  }

  palaceAt(x: number, z: number): (AreaRect & { gateX: number; gateZ: number }) | null {
    for (const g of this.palace) if (pointInOBB(x, z, g.cx, g.cz, g.hw, g.hd, g.rot)) return g;
    return null;
  }

  gwanaAt(x: number, z: number): AreaRect | null {
    for (const g of this.gwana) if (pointInOBB(x, z, g.cx, g.cz, g.hw, g.hd, g.rot)) return g;
    return null;
  }
}
