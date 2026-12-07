import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import { buildApp } from './app.ts';
import { bootstrap } from './bootstrap.ts';
import { APP_VERSION, loadConfig } from './config.ts';

const config = loadConfig();
const runtime = bootstrap(config);
const app = buildApp({
  ...runtime,
  appVersion: APP_VERSION,
  defaultModel: config.defaultModel,
  dataDir: config.dataDir,
  backupDir: config.backupDir,
});

// In `npm start` mode, serve the built web app from the same local server.
if (existsSync(config.webDistDir)) {
  await app.register(fastifyStatic, { root: config.webDistDir });
  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) return reply.status(404).send({ error: 'Not found' });
    return reply.sendFile('index.html');
  });
}

const shutdown = async () => {
  await app.close();
  runtime.db.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: config.port, host: config.host });
console.log(`\n  AI Virtual Companions core v${APP_VERSION}`);
console.log(`  API:   http://${config.host}:${config.port}/api/status`);
console.log(`  Data:  ${config.dataDir}`);
console.log(`  Model: ${runtime.llm.name === 'fake' ? 'offline test mode' : config.defaultModel}`);
for (const note of runtime.notes) console.log(`  • ${note}`);
console.log('');
