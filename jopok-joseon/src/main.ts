import { GameEngine } from './core/GameEngine';

/** 조폭: 조선의 폭력배 — 진입점 */
async function main(): Promise<void> {
  const canvas = document.getElementById('game') as HTMLCanvasElement | null;
  const ui = document.getElementById('ui');
  if (!canvas || !ui) throw new Error('#game / #ui 요소가 없습니다');
  const engine = new GameEngine(canvas, ui);
  try {
    await engine.boot();
  } catch (err) {
    console.error(err);
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:12px;background:#0e0c0a;color:#f4ecd8;font:16px serif;z-index:999;padding:24px;text-align:center';
    box.innerHTML = `<div style="font-size:22px">한양으로 가는 길이 막혔습니다</div><div style="opacity:.75;max-width:640px">${String((err as Error)?.message ?? err)}</div><div style="opacity:.6">WebGL과 WebAssembly를 지원하는 최신 브라우저(Chrome·Edge·Firefox)에서 열어 주세요.</div>`;
    document.body.appendChild(box);
  }
}

void main();
