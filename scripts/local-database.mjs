import { mkdir } from 'node:fs/promises';
import { start } from '@extenddb/dev';

export async function startLocalDatabase(options = {}) {
  if (options.dbPath) {
    await mkdir('.warmroute', { recursive: true, mode: 0o700 });
  }
  const server = await start(options);
  return {
    stop: () => server.stop(),
    environment: {
      WARMROUTE_TABLE: 'WarmRoute',
      WARMROUTE_DATABASE_LABEL: 'ExtendDB · AWS OSS',
      WARMROUTE_LOCAL_KEY: server.credentials.accessKeyId,
      WARMROUTE_LOCAL_SECRET: server.credentials.secretAccessKey,
      DYNAMODB_ENDPOINT: server.endpoint,
      AWS_REGION: server.region,
    },
  };
}
