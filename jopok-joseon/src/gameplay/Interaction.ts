import type { GameContext } from '../core/GameContext';
import type { Interactable } from '../world/HanyangWorld';
import { formatMoney } from '../core/MathUtil';

/** 혜민서 약값: 다친 만큼 비례, 가진 돈의 feeRatioCap 까지만 (빈털터리는 무료 — 혜민서는 가난한 백성을 치료하던 관청) */
function hyeminseoFee(ctx: GameContext): number {
  const m = ctx.data.economy.medical;
  const a = ctx.player.actor;
  const hurt = Math.max(0, 1 - a.hp / a.hpMax);
  const base = Math.ceil((m.hyeminseoFee * hurt) / 5) * 5;
  return Math.min(base, Math.floor(ctx.player.money * m.feeRatioCap));
}

type Prompt = { key: string; text: string; detail?: string; disabled?: boolean };

/** 상호작용 안내 문구 */
export function interactPrompt(ctx: GameContext, it: Interactable): Prompt {
  const p = ctx.player;
  switch (it.kind) {
    case 'jumak':
      return { key: 'E', text: it.label, detail: '국밥·탁주·장죽', disabled: ctx.wanted.level > 0 };
    case 'stones': {
      const w = ctx.data.weapons['stone'];
      const full = (p.ammo['stone'] ?? 0) >= (w?.ranged?.ammoMax ?? 25);
      return { key: 'E', text: it.label, detail: full ? '더 들 수 없다' : `돌 ${p.ammo['stone'] ?? 0}개`, disabled: full };
    }
    case 'pickup': {
      const w = ctx.data.weapons[it.ref ?? ''];
      const crime = it.crime ? ctx.data.wanted.crimes[it.crime] : undefined;
      return { key: 'E', text: `${w?.name ?? '병기'} 줍기`, detail: crime ? `⚠ ${crime.label}` : undefined };
    }
    case 'hide': {
      const zone = ctx.zones.hide.find((z) => z.id === it.ref);
      return { key: 'E', text: it.label, detail: zone?.type === 'gibang' ? '포졸은 못 들어오나 다모는 들어온다' : '남자 포졸은 안채에 들 수 없다' };
    }
    case 'well':
      return { key: 'E', text: it.label, detail: '기력 회복' };
    case 'hyeminseo': {
      const fee = hyeminseoFee(ctx);
      const full = ctx.player.actor.hp >= ctx.player.actor.hpMax;
      return { key: 'E', text: it.label, detail: full ? '다친 데가 없다' : fee > 0 ? `약값 ${formatMoney(fee)}` : '돈이 없으면 그냥 돌봐 준다', disabled: full };
    }
    case 'gyeokjaeng': {
      const done = it.ref === String(ctx.time.day);
      return {
        key: 'E',
        text: it.label,
        detail: done ? '오늘은 이미 아뢰었다' : ctx.wanted.level > 0 ? '억울함이 풀릴 수도, 무고로 벌을 받을 수도 있다' : '아뢸 억울함이 없다',
        disabled: done || ctx.wanted.level <= 0,
      };
    }
  }
}

/** 상호작용 실행 */
export function handleInteract(ctx: GameContext, it: Interactable): void {
  const p = ctx.player;
  switch (it.kind) {
    case 'stones': {
      const got = p.addAmmo('stone', 5);
      if (!p.owned.has('stone')) p.giveWeapon('stone', true, 5);
      else if (got > 0) {
        ctx.hud.hint(`돌멩이 ${got}개를 주웠다`, 1.4);
        ctx.audio.stoneImpact(p.actor.pos);
      } else ctx.hud.hint('더 들 수 없다', 1);
      p.actor.rig?.play('interact', { duration: 0.6 });
      return;
    }
    case 'pickup': {
      const id = it.ref ?? '';
      const w = ctx.data.weapons[id];
      if (!w) return;
      p.giveWeapon(id, true, it.ammo || undefined);
      it.enabled = false;
      if (it.marker) it.marker.visible = false;
      if (it.respawn && it.respawn > 0) it.respawnAt = ctx.now + it.respawn;
      else if (it.crime) it.respawnAt = ctx.now + 180;
      else {
        it.marker?.removeFromParent();
        ctx.world.interactables.splice(ctx.world.interactables.indexOf(it), 1);
      }
      p.actor.rig?.play('interact', { duration: 0.6 });
      if (it.crime) ctx.wanted.reportCrime(it.crime, p.actor.pos.clone());
      return;
    }
    case 'hide': {
      const zone = ctx.zones.hide.find((z) => z.id === it.ref);
      if (!zone) return;
      p.hide(zone, { x: it.x, z: it.z, yaw: Math.atan2(it.x - zone.cx, it.z - zone.cz) });
      return;
    }
    case 'well':
      p.drinkWell();
      return;
    case 'hyeminseo': {
      const a = p.actor;
      if (a.hp >= a.hpMax) return;
      const fee = hyeminseoFee(ctx);
      if (fee > 0) p.addMoney(-fee);
      a.hp = a.hpMax;
      ctx.audio.uiConfirm();
      ctx.hud.notify(fee > 0 ? `의원이 상처를 동여매 주었다 (약값 ${formatMoney(fee)})` : '의원이 값도 받지 않고 상처를 동여매 주었다', 'info', 2.5);
      return;
    }
    case 'jumak':
      void openJumak(ctx, it);
      return;
    case 'gyeokjaeng':
      if (it.ref === String(ctx.time.day) || ctx.wanted.level <= 0) return;
      it.ref = String(ctx.time.day);
      ctx.audio.whistle(p.actor.pos);
      p.actor.rig?.play('interact', { duration: 0.8 });
      ctx.wanted.petition();
      return;
  }
}

export async function openJumak(ctx: GameContext, it: Interactable): Promise<void> {
  const p = ctx.player;
  if (ctx.wanted.level > 0) {
    ctx.hud.notify('주모: "포졸들이 쫓는 사람은 못 받소!"', 'warn', 2.5);
    ctx.audio.uiDeny();
    return;
  }
  const eco = ctx.data.economy;
  const options = [
    ...Object.entries(eco.food).map(([id, f]) => ({
      id: `food:${id}`,
      label: `${f.name} — ${formatMoney(f.price)}`,
      detail: f.description,
      disabled: p.money < f.price,
    })),
    ...Object.entries(eco.services).map(([id, s]) => ({
      id: `svc:${id}`,
      label: `${s.name} — ${formatMoney(s.price)}`,
      detail: s.description,
      disabled: p.money < s.price,
    })),
  ];
  p.busy = true;
  ctx.input.exitLock();
  const choice = await ctx.hud.openModal({
    title: it.ref ?? '주막',
    hanja: '주막',
    body: `주모: "어서 오시오, 나그네 양반. 무얼 드릴까?"  (가진 돈 ${formatMoney(p.money)})`,
    options,
    cancelLabel: '그냥 나가기',
  });
  p.busy = false;
  if (!choice) return;
  const [kind, id] = choice.split(':');
  if (kind === 'food') {
    const f = eco.food[id];
    if (!f || p.money < f.price) return;
    p.addMoney(-f.price);
    if (f.hp) p.actor.hp = Math.min(p.actor.hpMax, p.actor.hp + f.hp);
    if (f.stamina) p.stamina = Math.min(p.staminaMax, p.stamina + f.stamina);
    if (f.drunk) p.drunk = Math.min(1, p.drunk + f.drunk);
    p.actor.rig?.play('eat', { duration: 1.4 });
    ctx.hud.notify(`${f.name}을(를) 비웠다`, 'info', 2.2);
  } else if (kind === 'svc') {
    const s = eco.services[id];
    if (!s || p.money < s.price) return;
    p.addMoney(-s.price);
    ctx.hud.setFade(0.85);
    ctx.time.jumpToHour((ctx.time.hour + s.hours) % 24);
    p.actor.hp = Math.min(p.actor.hpMax, p.actor.hp + 30);
    p.stamina = p.staminaMax;
    setTimeout(() => ctx.hud.setFade(0), 700);
    ctx.hud.notify(`장죽을 물고 ${s.hours}시간을 보냈다`, 'quiet', 2.5);
  }
}
