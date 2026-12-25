import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// 배포본에는 라이브러리와 글꼴의 사용 조건 전문이 따라간다. 원문은 설치된 꾸러미에서 그대로 읽는다
const LICENSES = [
  ['three.js', './node_modules/three/LICENSE'],
  ['Galmuri', './src/assets/fonts/OFL-LICENSE.txt'],
];
const licenseText = () =>
  LICENSES.map(([name, file]) => `===== ${name} =====\n\n${readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\r\n/g, '\n').trim()}\n`).join('\n\n');

function web() {
  return {
    name: 'janseol-web',
    enforce: 'post',
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) if (chunk.type === 'chunk') chunk.code = ascii(chunk.code);
      this.emitFile({ type: 'asset', fileName: 'LICENSES.txt', source: licenseText() });
    },
  };
}

// 한글이 한 글자라도 섞이면 브라우저는 스크립트 16MB 를 통째로 두 배 크기로 들고 있는다. 풀어 적어 모두 아스키로 만든다
const ascii = (code) => {
  if (/\\[^\x00-\x7f]/.test(code)) throw new Error('역슬래시 바로 뒤에 온 글자는 풀어 적을 수 없다');
  return code.replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
};

// `npm run build:single` 은 산과 글꼴과 스크립트를 모두 품은 HTML 한 장을 만든다.
// 서버 없이 더블클릭으로 열 수 있어야 하므로 모듈 스크립트를 일반 스크립트로 바꿔 넣는다.
function singleFile() {
  return {
    name: 'janseol-single-file',
    enforce: 'post',
    generateBundle(_, bundle) {
      const html = bundle['index.html'];
      if (!html) return;
      for (const [name, chunk] of Object.entries(bundle)) {
        if (chunk.type !== 'chunk') continue;
        const code = ascii(chunk.code.replace(/<\/script/gi, '<\\/script'));
        html.source = String(html.source)
          .replace(/<script type="module"[^>]*><\/script>/, '')
          .replace('</body>', () => `<script>${code}</script>\n</body>`);
        delete bundle[name];
      }
      // 주석 안에서는 이어진 붙임표를 쓸 수 없다
      html.source = `${String(html.source).trimEnd()}\n<!--\n${licenseText().replace(/-{2,}/g, (m) => '='.repeat(m.length))}-->\n`;
    },
  };
}

export default defineConfig(({ mode }) => {
  const single = mode === 'single';
  return {
    base: './',
    // 링크 미리보기 그림은 웹에 올릴 때만 필요하다
    publicDir: single ? false : 'public',
    server: { port: 5190, strictPort: false },
    preview: { port: 5191 },
    build: {
      target: 'es2022',
      outDir: single ? 'dist-single' : 'dist',
      chunkSizeWarningLimit: 12000,
      assetsInlineLimit: single ? 100_000_000 : 4096,
      modulePreload: single ? false : { polyfill: false },
      // 산과 인물의 자료는 따로 담아, 게임만 고쳤을 때 다시 내려받지 않게 한다
      rolldownOptions: {
        output: single
          ? { format: 'iife', codeSplitting: false }
          : { codeSplitting: { groups: [{ name: 'land', test: /assets[\\/]land\.js$/ }, { name: 'cast', test: /src[\\/]assets[\\/]cast\.js$/ }, { name: 'three', test: /node_modules[\\/]three/ }] } },
      },
    },
    plugins: single ? [singleFile()] : [web()],
  };
});
