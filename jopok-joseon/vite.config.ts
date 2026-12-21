import { defineConfig } from 'vite';

// base: './' — GitHub Pages 하위 경로(/games/jopok-joseon/)에서도 그대로 동작하도록 상대 경로로 빌드합니다.
// --mode webgpu: 모든 'three' 를 'three/webgpu' 한 벌로 묶고 WebGPURenderer 를 씀 (WebGPU 가 없으면 three 가 WebGL2 백엔드로 자동 전환).
export default defineConfig(({ mode }) => {
  const webgpu = mode === 'webgpu';
  return {
    base: './',
    define: { __JP_WEBGPU__: JSON.stringify(webgpu) },
    resolve: webgpu ? { alias: [{ find: /^three$/, replacement: 'three/webgpu' }] } : undefined,
    build: {
      target: 'es2022',
      sourcemap: false,
      outDir: webgpu ? 'dist-webgpu' : 'dist',
      chunkSizeWarningLimit: 4096,
      rollupOptions: {
        output: {
          manualChunks: {
            three: [webgpu ? 'three/webgpu' : 'three'],
            rapier: ['@dimforge/rapier3d-compat'],
          },
        },
      },
    },
    server: { host: '127.0.0.1', port: webgpu ? 5174 : 5173 },
    preview: { host: '127.0.0.1', port: 4173 },
  };
});
