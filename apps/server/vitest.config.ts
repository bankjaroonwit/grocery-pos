import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./test/global-setup.ts'],
    env: {
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:54329/grocery_pos_test?schema=public',
      RESTORE_TEST_DATABASE_URL: 'postgresql://postgres:postgres@localhost:54329/grocery_pos_restore_test?schema=public',
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-secret-test-secret-test-secret',
      BACKUP_DIR: './.test-db-backups',
      UPLOAD_DIR: './.test-uploads',
    },
    fileParallelism: false,
    testTimeout: 60000,
    hookTimeout: 120000,
  },
});
