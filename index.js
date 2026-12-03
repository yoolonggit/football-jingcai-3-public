process.env.JINGCAI_PUBLIC_PREVIEW = '1';
if (!process.env.PORT && process.env.SERVER_PORT) process.env.PORT = process.env.SERVER_PORT;
await import('./scripts/dev.mjs');
