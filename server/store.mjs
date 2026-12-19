import { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, ScanCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

// The passbook lives in its own table, written in the same transaction as the drive. WARMROUTE_LEDGER=off goes back
// to the single write (for emergencies only: the tally then reports the gap).
export const ledgerOn = () => process.env.WARMROUTE_LEDGER !== 'off';
export const ledgerTableName = () => process.env.WARMROUTE_LEDGER_TABLE || `${process.env.WARMROUTE_TABLE}Ledger`;
// Demo drives expire 14 days after their last change; their lines are kept longer so a live drive never loses its start.
const LEDGER_DAYS = 90;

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
      try {
        await client.send(new PutCommand({ TableName: table, ...write(id, workspace, expectedVersion) }));
        return true;
      } catch (error) {
        if (error.name === 'ConditionalCheckFailedException') return false;
        throw error;
      }
    },
    // Saves the drive and its passbook line together, or neither. False means someone else got there first.
    async commit(id, workspace, expectedVersion, entry) {
      if (!entry) return this.put(id, workspace, expectedVersion);
      const drive = write(id, workspace, expectedVersion);
      const line = drive.Item.expiresAt ? { ...entry, expiresAt: Math.floor(Date.now() / 1000) + LEDGER_DAYS * 86400 } : entry;
      try {
        await client.send(new TransactWriteCommand({ TransactItems: [
          { Put: { TableName: table, ...drive } },
          { Put: { TableName: ledgerTableName(), Item: line, ConditionExpression: 'attribute_not_exists(drive)' } },
        ] }));
        return true;
      } catch (error) {
        const codes = (error.CancellationReasons ?? []).map((reason) => reason?.Code);
        if (error.name === 'TransactionCanceledException' && codes.some((code) => code === 'ConditionalCheckFailed' || code === 'TransactionConflict')) return false;
        throw error;
      }
    },
    // Every passbook line up to and including `through`, oldest first.
    async ledger(id, through, { pageSize } = {}) {
      const lines = [];
      let ExclusiveStartKey;
      do {
        const page = await client.send(new QueryCommand({
          TableName: ledgerTableName(), ConsistentRead: true, ExclusiveStartKey, ...(pageSize && { Limit: pageSize }),
          KeyConditionExpression: 'drive = :d AND #v <= :t',
          ExpressionAttributeNames: { '#v': 'version' }, ExpressionAttributeValues: { ':d': id, ':t': through },
        }));
        lines.push(...page.Items);
        ExclusiveStartKey = page.LastEvaluatedKey;
      } while (ExclusiveStartKey);
      return lines.map(({ expiresAt, ...line }) => line);
    },
  };
}

// The item and condition for one conditional write of a stored document.
function write(id, workspace, expectedVersion) {
  const item = { id, version: workspace.version, workspace };
  if(id.startsWith('auth:'))item.expiresAt=Math.floor(Date.now()/1000)+300;
  // Live positions are ephemeral. DynamoDB removes any that are not cleared explicitly.
  if(id.startsWith('loc:'))item.expiresAt=Math.floor(Date.now()/1000)+900;
  Object.assign(item, schedule(workspace));
  if (workspace.mode === 'demo') item.expiresAt = Math.floor(Date.now() / 1000) + 14 * 86400;
  return {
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
  };
}

function fileStore(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const pathFor = (id) => {
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9:.-]*$/i.test(id)) throw new TypeError('Invalid storage key.');
    return resolve(directory, `${id}.json`);
  };
  const ledgerPath = (id) => pathFor(id).replace(/\.json$/, '.ledger.jsonl');
  // This adapter runs in a single local Node process. The DynamoDB adapter
  // performs the version check atomically across independent processes.
  const save = (id, workspace, expectedVersion) => {
    if (get(id)?.version !== expectedVersion) return false;
    const temporary = pathFor(`${id}.${randomUUID()}`);
    writeFileSync(temporary, JSON.stringify(workspace), { mode: 0o600 });
    renameSync(temporary, pathFor(id));
    return true;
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
    put: save,
    // The line is appended first and the drive replaced second. A crash between the two leaves a line above the
    // drive's version, which reading ignores, and the retried change then writes the line again.
    commit(id, workspace, expectedVersion, entry) {
      if (!entry) return save(id, workspace, expectedVersion);
      if (get(id)?.version !== expectedVersion) return false;
      appendFileSync(ledgerPath(id), JSON.stringify(entry) + '\n', { mode: 0o600 });
      return save(id, workspace, expectedVersion);
    },
    ledger(id, through) {
      let text = '';
      try { text = readFileSync(ledgerPath(id), 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      const lines = new Map();
      for (const row of text.split('\n')) {
        if (!row.trim()) continue;
        const line = JSON.parse(row);
        if (line.version <= through) lines.set(line.version, line);
      }
      return [...lines.values()].sort((a, b) => a.version - b.version);
    },
  };
}

export function makeStore() {
  const table = process.env.WARMROUTE_TABLE;
  if (table) return dynamoStore(table);
  if (process.env.AWS_LAMBDA_FUNCTION_NAME) throw new Error('WARMROUTE_TABLE is required in Lambda.');
  return fileStore(process.env.WARMROUTE_DATA_DIR || '.warmroute');
}
