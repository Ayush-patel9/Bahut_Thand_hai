import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';

export function dynamoClient() {
  const endpoint = process.env.DYNAMODB_ENDPOINT;
  return new DynamoDBClient({
    region: process.env.AWS_REGION || 'ap-south-1',
    ...(endpoint && {
      endpoint,
      credentials: {
        accessKeyId: process.env.WARMROUTE_LOCAL_KEY || 'local',
        secretAccessKey: process.env.WARMROUTE_LOCAL_SECRET || 'local',
      },
    }),
  });
}

const REMIND_MS = 15 * 60000;
// The earliest moment the scheduler has something to do for this workspace: a lease to expire or a reminder to send.
function schedule(workspace) {
  const claimed = workspace.pickups?.filter((p) => p.status === 'claimed') ?? [];
  const expiry = claimed.filter((p) => p.expiresAt).map((p) => p.expiresAt).sort()[0];
  const reminder = claimed.filter((p) => p.owner && p.pickupBy).map((p) => new Date(Date.parse(p.pickupBy) - REMIND_MS).toISOString()).sort()[0];
  return { ...(expiry && { nextExpiry: expiry }), ...(reminder && { nextReminder: reminder }) };
}

function dynamoStore(table) {
  const client = DynamoDBDocumentClient.from(dynamoClient());
  return {
    mode: process.env.WARMROUTE_DATABASE_LABEL || (process.env.DYNAMODB_ENDPOINT ? 'DynamoDB local' : 'Amazon DynamoDB'),
    async *due(now) {
      let cursor;
      do {
        const page=await client.send(new ScanCommand({TableName:table,ExclusiveStartKey:cursor,
          ProjectionExpression:'id',FilterExpression:'nextExpiry <= :now OR nextReminder <= :now',ExpressionAttributeValues:{':now':now}}));
        for(const item of page.Items)yield item.id;
        cursor=page.LastEvaluatedKey;
      }while(cursor);
    },
    async get(id) {
      const result = await client.send(new GetCommand({ TableName: table, Key: { id }, ConsistentRead: true }));
      if (result.Item?.expiresAt <= Math.floor(Date.now() / 1000)) return undefined;
      return result.Item?.workspace;
    },
    async remove(id) {
      await client.send(new DeleteCommand({ TableName: table, Key: { id } }));
    },
    async put(id, workspace, expectedVersion) {
      const item = { id, version: workspace.version, workspace };
      if(id.startsWith('auth:'))item.expiresAt=Math.floor(Date.now()/1000)+300;
      // Live positions are ephemeral. DynamoDB removes any that are not cleared explicitly.
      if(id.startsWith('loc:'))item.expiresAt=Math.floor(Date.now()/1000)+900;
      Object.assign(item, schedule(workspace));
      if (workspace.mode === 'demo') item.expiresAt = Math.floor(Date.now() / 1000) + 14 * 86400;
      try {
        await client.send(new PutCommand({
          TableName: table,
          Item: item,
          ...(expectedVersion === undefined
            ? (id.startsWith('loc:') ? {
                ConditionExpression: 'attribute_not_exists(id) OR expiresAt <= :now',
                ExpressionAttributeValues: { ':now': Math.floor(Date.now() / 1000) },
              } : { ConditionExpression: 'attribute_not_exists(id)' })
            : {
                ConditionExpression: '#version = :expected AND (attribute_not_exists(expiresAt) OR expiresAt > :now)',
                ExpressionAttributeNames: { '#version': 'version' },
                ExpressionAttributeValues: { ':expected': expectedVersion, ':now': Math.floor(Date.now() / 1000) },
              }),
        }));
        return true;
      } catch (error) {
        if (error.name === 'ConditionalCheckFailedException') return false;
        throw error;
      }
    },
  };
}

function fileStore(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const pathFor = (id) => {
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9:.-]*$/i.test(id)) throw new TypeError('Invalid storage key.');
    return resolve(directory, `${id}.json`);
  };
  const get = (id) => {
    try {
      return JSON.parse(readFileSync(pathFor(id), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    }
  };

  return {
    mode: 'Local file',
    get,
    remove(id) {
      rmSync(pathFor(id), { force: true });
    },
    async *due(now) {
      for (const name of readdirSync(directory)) {
        if (!name.endsWith('.json') || /^(auth|loc|note):/.test(name)) continue;
        const state = get(name.slice(0, -5));
        const { nextExpiry, nextReminder } = state?.pickups ? schedule(state) : {};
        if ((nextExpiry && nextExpiry <= now) || (nextReminder && nextReminder <= now)) yield name.slice(0, -5);
      }
    },
    put(id, workspace, expectedVersion) {
      // This adapter runs in a single local Node process. The DynamoDB adapter
      // performs the version check atomically across independent processes.
      if (get(id)?.version !== expectedVersion) return false;
      const temporary = pathFor(`${id}.${randomUUID()}`);
      writeFileSync(temporary, JSON.stringify(workspace), { mode: 0o600 });
      renameSync(temporary, pathFor(id));
      return true;
    },
  };
}

export function makeStore() {
  const table = process.env.WARMROUTE_TABLE;
  if (table) return dynamoStore(table);
  if (process.env.AWS_LAMBDA_FUNCTION_NAME) throw new Error('WARMROUTE_TABLE is required in Lambda.');
  return fileStore(process.env.WARMROUTE_DATA_DIR || '.warmroute');
}
