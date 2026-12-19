import { pathToFileURL } from 'node:url';
import { CreateTableCommand, waitUntilTableExists } from '@aws-sdk/client-dynamodb';
import { dynamoClient, ledgerTableName } from '../server/store.mjs';

// Creates the drives table and the passbook table beside it, wherever a local database is set up.
export async function createWorkspaceTable() {
  const client = dynamoClient();
  const tables = [
    { TableName: process.env.WARMROUTE_TABLE,
      AttributeDefinitions: [{ AttributeName: 'id', AttributeType: 'S' }],
      KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }] },
    { TableName: ledgerTableName(),
      AttributeDefinitions: [{ AttributeName: 'drive', AttributeType: 'S' }, { AttributeName: 'version', AttributeType: 'N' }],
      KeySchema: [{ AttributeName: 'drive', KeyType: 'HASH' }, { AttributeName: 'version', KeyType: 'RANGE' }] },
  ];
  for (const table of tables) {
    try {
      await client.send(new CreateTableCommand({ BillingMode: 'PAY_PER_REQUEST', ...table }));
    } catch (error) {
      if (error.name !== 'ResourceInUseException') throw error;
    }
    await waitUntilTableExists({ client, maxWaitTime: 25, minDelay: 1 }, { TableName: table.TableName });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.DYNAMODB_ENDPOINT || !process.env.WARMROUTE_TABLE) {
    throw new Error('Set DYNAMODB_ENDPOINT and WARMROUTE_TABLE to initialize local DynamoDB.');
  }
  await createWorkspaceTable();
  console.log(`${process.env.WARMROUTE_TABLE} and ${ledgerTableName()} are ready.`);
}
