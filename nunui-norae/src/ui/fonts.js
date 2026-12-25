import g7 from '../assets/fonts/Galmuri7.woff2?inline';
import g9 from '../assets/fonts/Galmuri9.woff2?inline';
import g11 from '../assets/fonts/Galmuri11.woff2?inline';
import g14 from '../assets/fonts/Galmuri14.woff2?inline';

const bytes = (uri) => {
  const s = atob(uri.slice(uri.indexOf(',') + 1));
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b.buffer;
};

/** 글꼴은 파일 안에 품고 있어 어디서 열어도 같은 글씨로 보인다 */
export async function fonts() {
  await Promise.all([['Galmuri7', g7], ['Galmuri9', g9], ['Galmuri11', g11], ['Galmuri14', g14]].map(async ([name, uri]) => {
    try {
      document.fonts.add(await new FontFace(name, bytes(uri)).load());
    } catch {
      // 글꼴을 못 읽으면 기본 글씨로 보인다
    }
  }));
}
