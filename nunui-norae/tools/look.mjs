// 검토 사진. node tools/play.mjs tools/look.mjs 이름 칸수 '[{...}]' '{공통}'
const [name = 'look', cols = '3', cells = '[{}]', o = '{}'] = process.argv.slice(3);
const f = async ({ run, shot }) => {
  await run(`await window.look(${cells}, ${cols}, ${o}); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));`);
  await shot(name, { scale: Number(process.env.S ?? 0.5) });
};
f.options = { query: 'look.html', width: Number(process.env.VW ?? 1440), height: Number(process.env.VH ?? 900) };
export default f;
