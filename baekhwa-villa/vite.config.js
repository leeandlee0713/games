import { defineConfig } from 'vite';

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
    plugins: single ? [singleFile()] : [],
  };
});
