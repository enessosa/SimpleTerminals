module.exports = {
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
} satisfies import('vitest/config').ViteUserConfig;
