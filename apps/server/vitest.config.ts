import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Integration tests share one real Postgres database, so files run one at a time.
    fileParallelism: false,
    globalSetup: ['./test/global-setup.ts'],
    testTimeout: 20_000,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://fena:fena@localhost:5432/fena_test',
      PAYMENT_WINDOW_SECONDS: '600',
      OUTBOX_MAX_ATTEMPTS: '3',
    },
  },
});
