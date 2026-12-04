module.exports = {
  root: 'src/renderer',
  base: './',
  build: {
    outDir: '../../out/renderer',
    emptyOutDir: true,
  },
} satisfies import('vite').UserConfig;
