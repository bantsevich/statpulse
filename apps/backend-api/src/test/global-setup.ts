import { execSync } from 'child_process';
import path from 'path';

export default function setup() {
  const databaseUrl = process.env.DATABASE_URL ?? '';

  // Integration tests truncate tables: refuse to run against anything but a *_test database.
  if (!databaseUrl.includes('_test')) {
    throw new Error('Integration tests require DATABASE_URL pointing at a *_test database (see .env.test)');
  }

  execSync('npx prisma migrate deploy', {
    cwd: path.resolve(__dirname, '../../../../packages/database'),
    stdio: 'inherit',
  });
}
