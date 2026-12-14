import { execSync } from 'node:child_process';
import { startEmbeddedPg } from '../scripts/embedded-pg';

const PORT = 54329;
export const TEST_DB_URL = `postgresql://postgres:postgres@localhost:${PORT}/grocery_pos_test?schema=public`;

export default async function setup() {
  const pg = await startEmbeddedPg({ dir: '.test-db', port: PORT, databases: [], fresh: true });
  await pg.createDatabase('grocery_pos_test');
  await pg.createDatabase('grocery_pos_restore_test');
  execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: TEST_DB_URL }, stdio: 'pipe' });
  execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: TEST_DB_URL.replace('grocery_pos_test', 'grocery_pos_restore_test') }, stdio: 'pipe' });
  return async () => {
    await pg.stop();
  };
}
