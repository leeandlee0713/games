// 게임의 문. 키보드와 마우스가 없는 기기에서는 무거운 산을 내려받기 전에 먼저 묻는다
const boot = document.getElementById('boot');
const waiting = boot.textContent;
const line = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });

function say(title, ...parts) {
  const box = document.createElement('div');
  box.append(line('h1', title), ...parts);
  boot.replaceChildren(box);
}

function enter() {
  boot.textContent = waiting;
  import('./main.js').catch((e) => {
    // 게임이 스스로 멈춘 까닭을 적어 두었으면 그대로 둔다
    if (boot.textContent !== waiting) return;
    say('산에 닿지 못했다', line('p', '내려받다가 끊겼다. 인터넷 연결을 보고 새로 고침을 누른다.'), line('small', String(e?.message ?? e).slice(0, 200)));
  });
}

if (matchMedia('(any-pointer: fine)').matches) enter();
else {
  const go = line('button', '그래도 연다');
  go.type = 'button';
  go.onclick = enter;
  say('PC 에서 하는 게임이다', line('p', '키보드와 마우스로 절벽을 달린다. PC 의 엣지나 크롬에서 이 주소를 연다.'), go);
}
