/** 지금 그림을 그리는 장치. soft 는 그래픽 카드 없이 CPU 가 흉내 내는 상태를 뜻한다 */
export function card(g = document.createElement('canvas').getContext('webgl2')) {
  if (!g) return { name: '', soft: true };
  const info = g.getExtension('WEBGL_debug_renderer_info');
  const name = String(g.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : g.RENDERER) ?? '');
  return { name, soft: /basic render|swiftshader|llvmpipe|software/i.test(name) };
}

/** 그래픽 가속을 켜는 길. 자리와 이름은 브라우저마다 다르다 */
export function accel() {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return ['주소창에 edge://settings/system 을 넣는다', '‘사용 가능한 경우 그래픽 가속 사용’을 켠다', '그 옆에 나타난 ‘다시 시작’을 누른다'];
  if (/Chrome\//.test(ua)) return ['주소창에 chrome://settings/system 을 넣는다', '‘가능한 경우 그래픽 가속 사용’을 켠다', '그 옆에 나타난 ‘다시 시작’을 누른다'];
  return ['브라우저 설정에서 ‘가속’을 찾는다', '그래픽 가속 또는 하드웨어 가속을 켠다', '브라우저를 껐다가 다시 연다'];
}
