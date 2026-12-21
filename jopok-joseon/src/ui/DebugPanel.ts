import type { DebugActions, DebugStats, Season, Weather } from './HudTypes';

/** 개발 패널 (F2). 접혀 있을 때는 '개발' 꼬리표만 보입니다. 클릭·키 입력은 게임으로 새지 않습니다. */

function make<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function btn(text: string, onClick: () => void, cls = 'jp-btn'): HTMLButtonElement {
  const b = make('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

const SHIELD_EVENTS = ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'pointerdown', 'pointerup', 'wheel', 'keydown', 'keyup'];

const STAT_ROWS: [keyof DebugStats, string][] = [
  ['fps', 'FPS'],
  ['frameMs', 'frame ms'],
  ['drawCalls', 'draw calls'],
  ['triangles', 'triangles'],
  ['npcNear', 'NPC near'],
  ['npcMid', 'NPC mid'],
  ['npcFar', 'NPC far'],
  ['bodies', 'physics'],
  ['heat', 'heat'],
  ['pos', 'pos'],
  ['assetInfo', 'asset'],
];

function fmtStat(key: keyof DebugStats, v: number | string): string {
  if (typeof v === 'string') return v;
  if (key === 'frameMs' || key === 'heat') return v.toFixed(1);
  if (key === 'triangles') return v >= 10000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v));
  return String(Math.round(v));
}

export class DebugPanel {
  readonly el: HTMLDivElement;
  private readonly tab: HTMLButtonElement;
  private readonly panel: HTMLDivElement;
  private readonly content: HTMLDivElement;
  private actions: DebugActions | null = null;
  private open_ = false;
  private statTimer = 0;
  // 상태 표시용
  private timeBtns: { v: number; b: HTMLButtonElement }[] = [];
  private wantedBtns: HTMLButtonElement[] = [];
  private weatherBtns: { v: Weather; b: HTMLButtonElement }[] = [];
  private godBtn: HTMLButtonElement | null = null;
  private marketBtn: HTMLButtonElement | null = null;
  private fiveDayBtn: HTMLButtonElement | null = null;
  private m2Status: HTMLDivElement | null = null;
  private navBtn: HTMLButtonElement | null = null;
  private navOn = false;
  private assetBtn: HTMLButtonElement | null = null;
  private assetMode: HTMLSpanElement | null = null;
  private assetStatus: HTMLDivElement | null = null;
  private saveStatus: HTMLDivElement | null = null;
  // M3
  private seasonBtns: { v: Season; b: HTMLButtonElement }[] = [];
  private factionSel: HTMLSelectElement | null = null;
  private factionRep: HTMLSpanElement | null = null;
  private repBtns: { v: number; b: HTMLButtonElement }[] = [];
  private m3Status: HTMLDivElement | null = null;
  // M4
  private m4Status: HTMLDivElement | null = null;
  private streamLine: HTMLDivElement | null = null;
  private streamTimer = 0;
  private statCells = new Map<keyof DebugStats, HTMLElement>();
  private statCache = new Map<keyof DebugStats, string>();

  constructor() {
    this.el = make('div', 'jp-debug');
    this.tab = btn('개발', () => this.toggle(true), 'jp-debug__tab');
    this.tab.title = '개발 패널 (F2)';
    this.panel = make('div', 'jp-debug__panel jp-paper jp-brush');
    const head = make('div', 'jp-debug__head');
    head.append(make('h3', undefined, '개발 패널 · F2'), btn('접기', () => this.toggle(false)));
    this.content = make('div');
    this.content.appendChild(make('div', 'jp-debug__status', '게임과 연결되기를 기다리는 중…'));
    this.panel.append(head, this.content);
    this.el.append(this.tab, this.panel);
    for (const t of SHIELD_EVENTS) {
      this.el.addEventListener(t, (e) => {
        if (t === 'keydown' || t === 'keyup') {
          // F2 는 HUD 가 처리하도록 통과, 나머지 키는 입력 요소에서만 막음
          const ke = e as KeyboardEvent;
          if (ke.key === 'F2') return;
          const tg = e.target as HTMLElement | null;
          if (tg && (tg.tagName === 'SELECT' || tg.tagName === 'INPUT')) e.stopPropagation();
          return;
        }
        e.stopPropagation();
        if (t === 'contextmenu') e.preventDefault();
        // 단추를 누른 뒤 포커스를 돌려줘서 Space/Enter 가 단추를 다시 누르지 않게 함
        if (t === 'click') {
          const tg = (e.target as HTMLElement | null)?.closest('button');
          if (tg) tg.blur();
        }
      });
    }
    this.el.addEventListener('change', (e) => {
      const tg = e.target;
      if (tg instanceof HTMLSelectElement) tg.blur();
    });
  }

  get isOpen(): boolean {
    return this.open_;
  }

  toggle(open?: boolean): boolean {
    const next = open ?? !this.open_;
    if (next === this.open_) return this.open_;
    this.open_ = next;
    this.el.classList.toggle('is-open', next);
    if (next) {
      if (document.pointerLockElement) document.exitPointerLock();
      this.refreshStates();
      this.refreshStats(true);
      this.refreshStream();
    } else {
      const a = document.activeElement;
      if (a instanceof HTMLElement && this.el.contains(a)) a.blur();
    }
    return this.open_;
  }

  attach(actions: DebugActions): void {
    this.actions = actions;
    this.build();
    if (this.open_) {
      this.refreshStates();
      this.refreshStats(true);
    }
  }

  /** 매 프레임 (HUDManager.update 에서) */
  update(dt: number): void {
    if (!this.open_ || !this.actions) return;
    this.statTimer += dt;
    if (this.statTimer >= 0.25) {
      this.statTimer = 0;
      this.refreshStats(false);
      this.refreshStates();
    }
    this.streamTimer += dt;
    if (this.streamTimer >= 0.5) {
      this.streamTimer = 0;
      this.refreshStream();
    }
  }

  private safe<T>(f: () => T, fallback: T): T {
    try {
      return f();
    } catch {
      return fallback;
    }
  }

  private build(): void {
    const a = this.actions;
    if (!a) return;
    const c = this.content;
    c.replaceChildren();
    this.timeBtns = [];
    this.wantedBtns = [];
    this.weatherBtns = [];
    this.seasonBtns = [];
    this.repBtns = [];
    this.statCells.clear();
    this.statCache.clear();

    const sec = (): HTMLDivElement => {
      const s = make('div', 'jp-debug__sec');
      c.appendChild(s);
      return s;
    };
    const row = (parent: HTMLElement, label: string): HTMLDivElement => {
      const r = make('div', 'jp-debug__row');
      r.appendChild(make('span', 'jp-debug__lbl', label));
      parent.appendChild(r);
      return r;
    };

    // ── 시간
    const sTime = sec();
    const rScale = row(sTime, '시간 배속');
    for (const v of [1, 10, 60]) {
      const b = btn(`${v}x`, () => {
        a.setTimeScale(v);
        this.refreshStates();
      });
      this.timeBtns.push({ v, b });
      rScale.appendChild(b);
    }
    const rJump = row(sTime, '건너뛰기');
    const jumps: [Parameters<DebugActions['jumpTo']>[0], string][] = [
      ['injeong', '인정 직전'],
      ['paru', '파루 직전'],
      ['noon', '정오'],
      ['dusk', '해 질 녘'],
      ['midnight', '자정'],
    ];
    for (const [t, label] of jumps) rJump.appendChild(btn(label, () => a.jumpTo(t)));

    // ── 수배 · 날씨 · 에셋
    const sWorld = sec();
    const rWanted = row(sWorld, '수배');
    for (let i = 0; i <= 5; i++) {
      const b = btn(String(i), () => {
        a.setWanted(i);
        this.refreshStates();
      }, 'jp-btn is-red');
      this.wantedBtns.push(b);
      rWanted.appendChild(b);
    }
    const rWeather = row(sWorld, '날씨');
    const weathers: [Weather, string][] = [
      ['clear', '맑음'],
      ['rain', '비'],
      ['fog', '안개'],
      ['snow', '눈'],
      ['storm', '장마 폭우'],
    ];
    for (const [w, label] of weathers) {
      const b = btn(label, () => {
        a.setWeather(w);
        this.refreshStates();
      });
      this.weatherBtns.push({ v: w, b });
      rWeather.appendChild(b);
    }
    const rAsset = row(sWorld, '에셋');
    this.assetBtn = btn('Procedural ↔ GLB', () => {
      const ab = this.assetBtn;
      if (!ab) return;
      ab.disabled = true;
      if (this.assetStatus) this.assetStatus.textContent = '전환하는 중…';
      a.toggleAssetMode()
        .then((msg) => {
          if (this.assetStatus) this.assetStatus.textContent = msg;
        })
        .catch((err: unknown) => {
          if (this.assetStatus) this.assetStatus.textContent = `실패: ${err instanceof Error ? err.message : String(err)}`;
        })
        .finally(() => {
          ab.disabled = false;
          this.refreshStates();
        });
    });
    this.assetMode = make('span', 'jp-debug__status');
    rAsset.append(this.assetBtn, this.assetMode);
    this.assetStatus = make('div', 'jp-debug__status');
    sWorld.appendChild(this.assetStatus);

    // ── 플레이어
    const sPlayer = sec();
    const rP = row(sPlayer, '플레이어');
    rP.append(
      btn('모든 병기 지급', () => a.giveAllWeapons()),
      btn('회복', () => a.heal()),
      btn('+1냥', () => a.addMoney(100)),
    );
    const rG = row(sPlayer, '');
    this.godBtn = btn('무적', () => {
      a.toggleGod();
      this.refreshStates();
    }, 'jp-btn is-red');
    this.marketBtn = btn('난전 개장', () => {
      a.toggleMarket();
      this.refreshStates();
    });
    this.navBtn = btn('길찾기 격자', () => {
      this.navOn = a.toggleNavDebug();
      this.refreshStates();
    });
    rG.append(this.godBtn, this.marketBtn, this.navBtn);

    // ── M2: 장날 · 복색 · 탈것 · 옥사
    const sM2 = sec();
    const rMarket = row(sM2, '5일장');
    this.fiveDayBtn = btn('5일장 강제 개장', () => {
      const open = a.toggleFiveDayMarket();
      this.setM2(open ? '5일장을 열었소.' : '5일장을 거두었소.');
      this.refreshStates();
    });
    rMarket.appendChild(this.fiveDayBtn);
    const rOutfit = row(sM2, '복색');
    const outfitSel = make('select');
    const plain = make('option', undefined, '평복');
    plain.value = '';
    outfitSel.appendChild(plain);
    for (const o of this.safe(() => a.outfitIds(), [])) {
      const op = make('option', undefined, o.name);
      op.value = o.id;
      outfitSel.appendChild(op);
    }
    rOutfit.append(
      outfitSel,
      btn('입기', () => {
        a.wearOutfit(outfitSel.value === '' ? null : outfitSel.value);
        this.setM2(`${outfitSel.selectedOptions[0]?.textContent ?? '평복'} 차림으로 갈아입었소.`);
      }),
      btn('복색 모두 얻기', () => {
        a.giveAllOutfits();
        this.setM2('모든 복색을 얻었소.');
      }),
    );
    const rVeh = row(sM2, '탈것');
    const vehSel = make('select');
    for (const v of this.safe(() => a.vehicleTypes(), [])) {
      const op = make('option', undefined, v.name);
      op.value = v.id;
      vehSel.appendChild(op);
    }
    rVeh.append(vehSel, btn('부르기', () => {
      if (!vehSel.value) return;
      a.spawnVehicle(vehSel.value);
      this.setM2(`${vehSel.selectedOptions[0]?.textContent ?? '탈것'}을(를) 불렀소.`);
    }));
    const rJail = row(sM2, '옥사');
    rJail.appendChild(btn('옥사로 보내기', () => {
      a.sendToJail();
      this.setM2('옥사에 갇혔소.');
    }, 'jp-btn is-red'));
    this.m2Status = make('div', 'jp-debug__status');
    sM2.appendChild(this.m2Status);

    // ── M3: 계절 · 돌발 사건 · 세력 평판
    const sM3 = sec();
    sM3.appendChild(make('div', 'jp-debug__cap', 'M3 · 계절 · 사건 · 세력'));
    const rSeason = row(sM3, '계절');
    const seasons: [Season, string][] = [
      ['spring', '봄'],
      ['summer', '여름'],
      ['autumn', '가을'],
      ['winter', '겨울'],
    ];
    for (const [sv, label] of seasons) {
      const b = btn(label, () => {
        a.setSeason(sv);
        this.setM3(`${label}으로 철을 바꾸었소.`);
        this.refreshStates();
      });
      this.seasonBtns.push({ v: sv, b });
      rSeason.appendChild(b);
    }
    const rEvent = row(sM3, '사건');
    const evSel = make('select');
    for (const ev of this.safe(() => a.eventTypes(), [])) {
      const op = make('option', undefined, ev.name);
      op.value = ev.id;
      evSel.appendChild(op);
    }
    rEvent.append(evSel, btn('일으키기', () => {
      if (!evSel.value) return;
      a.triggerEvent(evSel.value);
      this.setM3(`${evSel.selectedOptions[0]?.textContent ?? '사건'} — 일이 터졌소.`);
    }, 'jp-btn is-red'));
    const rFac = row(sM3, '세력');
    const facSel = make('select');
    for (const f of this.safe(() => a.factionList(), [])) {
      const op = make('option', undefined, f.name);
      op.value = f.id;
      facSel.appendChild(op);
    }
    facSel.addEventListener('change', () => this.refreshStates());
    this.factionSel = facSel;
    this.factionRep = make('span', 'jp-debug__rep', '');
    rFac.append(facSel, this.factionRep);
    const rRep = row(sM3, '평판');
    const reps: [number, string][] = [
      [-100, '−100 적대'],
      [-40, '−40'],
      [0, '0'],
      [40, '+40'],
      [100, '+100 동맹'],
    ];
    for (const [v, label] of reps) {
      const b = btn(label, () => {
        if (!facSel.value) return;
        a.setFactionRep(facSel.value, v);
        this.setM3(`${facSel.selectedOptions[0]?.textContent ?? '세력'} 평판을 ${v > 0 ? '+' : ''}${v}(으)로 맞추었소.`);
        this.refreshStates();
      }, v < 0 ? 'jp-btn is-red' : 'jp-btn');
      this.repBtns.push({ v, b });
      rRep.appendChild(b);
    }
    this.m3Status = make('div', 'jp-debug__status');
    sM3.appendChild(this.m3Status);

    // ── M4: 팔도 — 거점 · 역참 순간이동 · 스트리밍
    const sM4 = sec();
    sM4.appendChild(make('div', 'jp-debug__cap', 'M4 · 팔도'));
    const hubs = this.safe(() => a.hubList(), []);
    const rHub = row(sM4, '거점');
    rHub.classList.add('jp-debug__row--wrap');
    if (hubs.length === 0) rHub.appendChild(make('span', 'jp-debug__status', '거점 자료 없음'));
    for (const hb of hubs) {
      const b = btn(hb.name, () => {
        a.teleportHub(hb.id);
        this.setM4(`${hb.name}(${hb.province})(으)로 옮겼소.`);
      });
      b.title = `${hb.province} · ${hb.id}`;
      rHub.appendChild(b);
    }
    const rSt = row(sM4, '역참');
    const stSel = make('select');
    const stations = this.safe(() => a.stationList(), []);
    // 대로별로 묶음
    const byRoad = new Map<string, { id: string; name: string }[]>();
    for (const st of stations) {
      const list = byRoad.get(st.road) ?? [];
      list.push(st);
      byRoad.set(st.road, list);
    }
    for (const [road, list] of byRoad) {
      const og = make('optgroup');
      og.label = road || '기타';
      for (const st of list) {
        const op = make('option', undefined, st.name);
        op.value = st.id;
        og.appendChild(op);
      }
      stSel.appendChild(og);
    }
    rSt.append(stSel, btn('이동', () => {
      if (!stSel.value) return;
      a.teleportStation(stSel.value);
      this.setM4(`${stSel.selectedOptions[0]?.textContent ?? '역참'}에 닿았소.`);
    }));
    const rStream = row(sM4, '스트림');
    this.streamLine = make('div', 'jp-debug__stream', '–');
    rStream.appendChild(this.streamLine);
    this.m4Status = make('div', 'jp-debug__status');
    sM4.appendChild(this.m4Status);

    // ── 순간이동
    const sTp = sec();
    const rTp = row(sTp, '순간이동');
    const tpSel = make('select');
    for (const t of this.safe(() => a.teleports(), [])) {
      const o = make('option', undefined, t.name);
      o.value = t.name;
      tpSel.appendChild(o);
    }
    rTp.append(tpSel, btn('가기', () => {
      if (tpSel.value) a.teleport(tpSel.value);
    }));
    const rNpc = row(sTp, 'NPC');
    const npcSel = make('select');
    for (const t of this.safe(() => a.npcTypes(), [])) {
      const o = make('option', undefined, t);
      o.value = t;
      npcSel.appendChild(o);
    }
    rNpc.append(npcSel, btn('부르기', () => {
      if (npcSel.value) a.spawnNpc(npcSel.value);
    }));

    // ── 저장
    const sSave = sec();
    const rS = row(sSave, '기록');
    this.saveStatus = make('div', 'jp-debug__status');
    rS.append(
      btn('저장', () => {
        a.save()
          .then(() => this.setSave('저장하였소.'))
          .catch((err: unknown) => this.setSave(`저장 실패: ${err instanceof Error ? err.message : String(err)}`));
      }),
      btn('불러오기', () => {
        a.load()
          .then((ok) => this.setSave(ok ? '불러왔소.' : '저장된 기록이 없소.'))
          .catch((err: unknown) => this.setSave(`불러오기 실패: ${err instanceof Error ? err.message : String(err)}`));
      }),
    );
    sSave.appendChild(this.saveStatus);

    // ── 통계
    const sStats = sec();
    const dl = make('dl', 'jp-debug__stats');
    for (const [key, label] of STAT_ROWS) {
      const dd = make('dd', undefined, '–');
      dl.append(make('dt', undefined, label), dd);
      this.statCells.set(key, dd);
    }
    sStats.appendChild(dl);
  }

  private setM2(msg: string): void {
    if (this.m2Status) this.m2Status.textContent = msg;
  }

  private setM3(msg: string): void {
    if (this.m3Status) this.m3Status.textContent = msg;
  }

  private setM4(msg: string): void {
    if (this.m4Status) this.m4Status.textContent = msg;
  }

  private refreshStream(): void {
    const a = this.actions;
    const el = this.streamLine;
    if (!a || !el) return;
    const t = this.safe(() => a.streamInfo(), '–') || '–';
    if (el.textContent !== t) el.textContent = t;
  }

  private setSave(msg: string): void {
    if (this.saveStatus) this.saveStatus.textContent = msg;
  }

  private refreshStates(): void {
    const a = this.actions;
    if (!a) return;
    const ts = this.safe(() => a.getTimeScale(), 1);
    for (const { v, b } of this.timeBtns) b.classList.toggle('is-on', Math.abs(ts - v) < 0.01);
    const wl = this.safe(() => a.getWanted(), 0);
    this.wantedBtns.forEach((b, i) => b.classList.toggle('is-on', i === wl));
    const w = this.safe<Weather>(() => a.getWeather(), 'clear');
    for (const { v, b } of this.weatherBtns) b.classList.toggle('is-on', v === w);
    const god = this.safe(() => a.isGod(), false);
    if (this.godBtn) {
      this.godBtn.classList.toggle('is-on', god);
      this.godBtn.textContent = god ? '무적 켜짐' : '무적';
    }
    const market = this.safe(() => a.isMarketOpen(), false);
    if (this.marketBtn) {
      this.marketBtn.classList.toggle('is-on', market);
      this.marketBtn.textContent = market ? '난전 철수' : '난전 개장';
    }
    const five = this.safe(() => a.isFiveDayMarketOpen(), false);
    if (this.fiveDayBtn) {
      this.fiveDayBtn.classList.toggle('is-on', five);
      const t = five ? '5일장 철수 (열림)' : '5일장 강제 개장';
      if (this.fiveDayBtn.textContent !== t) this.fiveDayBtn.textContent = t;
    }
    if (this.navBtn) this.navBtn.classList.toggle('is-on', this.navOn);
    const season = this.safe<Season>(() => a.getSeason(), 'spring');
    for (const { v, b } of this.seasonBtns) b.classList.toggle('is-on', v === season);
    const fs = this.factionSel;
    if (fs && this.factionRep) {
      const f = fs.value ? this.safe(() => a.factionList(), []).find((x) => x.id === fs.value) : undefined;
      const rep = f ? Math.round(f.rep) : null;
      const t = rep === null ? '' : `현재 ${rep > 0 ? '+' : ''}${rep}`;
      if (this.factionRep.textContent !== t) this.factionRep.textContent = t;
      this.factionRep.classList.toggle('is-neg', rep !== null && rep < 0);
      this.factionRep.classList.toggle('is-pos', rep !== null && rep > 0);
      for (const { v, b } of this.repBtns) b.classList.toggle('is-on', rep === v);
    }
    const mode = this.safe(() => a.getAssetMode(), 'procedural-lowpoly');
    if (this.assetMode) {
      const t = mode === 'astra-glb-pbr' ? '현재: GLB (PBR)' : '현재: Procedural';
      if (this.assetMode.textContent !== t) this.assetMode.textContent = t;
    }
  }

  private refreshStats(force: boolean): void {
    const a = this.actions;
    if (!a || this.statCells.size === 0) return;
    let st: DebugStats;
    try {
      st = a.stats();
    } catch {
      return;
    }
    for (const [key] of STAT_ROWS) {
      const cell = this.statCells.get(key);
      if (!cell) continue;
      const v = fmtStat(key, st[key]);
      if (force || this.statCache.get(key) !== v) {
        this.statCache.set(key, v);
        cell.textContent = v;
      }
    }
  }
}
