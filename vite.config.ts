import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // The compile server runs separately (`npm run server`).
    proxy: { '/api': process.env.COMPILE_SERVER_URL ?? 'http://localhost:3001' },
  },
  test: {
    // Parallel Claude Code sessions keep copies of the repository in .claude/worktrees; their tests aren't ours.
    exclude: [...configDefaults.exclude, '.claude/**'],
  },
});
