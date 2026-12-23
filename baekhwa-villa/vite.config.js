import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// 배포본에는 라이브러리와 글꼴의 사용 조건 전문이 따라간다. 원문은 설치된 꾸러미에서 그대로 읽는다
const LICENSES = [
  ['three.js', './node_modules/three/LICENSE'],
  ['Galmuri', './src/assets/fonts/OFL-LICENSE.txt'],
];
const licenseText = () =>
  LICENSES.map(([name, file]) => `===== ${name} =====\n\n${readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\r\n/g, '\n').trim()}\n`).join('\n\n');

/** 웹 배포본 옆에 LICENSES.txt 를 놓는다 */
function licenses() {
  return {
    name: 'baekhwa-licenses',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'LICENSES.txt', source: licenseText() });
    },
  };
}

// `npm run build:single` 은 폰트와 스크립트를 모두 품은 HTML 한 장을 만든다.
// 서버 없이 더블클릭으로 열 수 있어야 하므로 모듈 스크립트를 일반 스크립트로 바꿔 넣는다.
function singleFile() {
  return {
    name: 'baekhwa-single-file',
    enforce: 'post',
    generateBundle(_, bundle) {
      const html = bundle['index.html'];
      if (!html) return;
      for (const [name, chunk] of Object.entries(bundle)) {
        if (chunk.type !== 'chunk') continue;
        const code = chunk.code.replace(/<\/script/gi, '<\\/script');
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
    server: { port: 5180, strictPort: false },
    preview: { port: 5181 },
    build: {
      target: 'es2022',
      outDir: single ? 'dist-single' : 'dist',
      chunkSizeWarningLimit: 1500,
      assetsInlineLimit: single ? 100_000_000 : 4096,
      modulePreload: false,
      rollupOptions: single ? { output: { format: 'iife' } } : {},
    },
    plugins: single ? [singleFile()] : [licenses()],
  };
});
