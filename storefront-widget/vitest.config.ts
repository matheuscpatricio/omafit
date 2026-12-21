import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/measurement/**/*.test.ts', 'src/footwear/**/*.test.ts', 'src/utils/**/*.test.ts', 'src/hooks/**/*.test.ts'],
  },
});
