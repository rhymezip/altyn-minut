import { Database, DEFAULT_DATABASE_URL } from './database.js';

const db = new Database(process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL);
try {
  await db.migrate();
  console.log('Altyn Minut demo database is ready.');
} finally {
  await db.close();
}
