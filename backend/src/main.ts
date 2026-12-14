import { DEFAULT_DATABASE_URL } from './database.js';
import { createApp } from './http.js';

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? '3001');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be 1–65535.');

const app = await createApp({
  databaseUrl: process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL,
  origins: process.env.CORS_ORIGIN?.split(',').map(origin => origin.trim()).filter(Boolean),
  roads: process.env.ROADS !== '0',
});
app.server.on('error', error => {
  console.error(error.message);
  process.exitCode = 1;
  void app.close();
});
app.server.listen(port, host, () => {
  console.log(`Altyn Minut synthetic demo listening on http://${host}:${port}`);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().catch(error => {
    console.error(error);
    process.exitCode = 1;
  }));
}
