import { pathToFileURL } from 'node:url';
import { CreateTableCommand, waitUntilTableExists } from '@aws-sdk/client-dynamodb';
import { dynamoClient } from '../server/store.mjs';

export async function createWorkspaceTable() {
  const client = dynamoClient();
  const TableName = process.env.WARMROUTE_TABLE;
  try {
    await client.send(new CreateTableCommand({
      TableName,
      BillingMode: 'PAY_PER_REQUEST',
      AttributeDefinitions: [{ AttributeName: 'id', AttributeType: 'S' }],
      KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
    }));
  } catch (error) {
    if (error.name !== 'ResourceInUseException') throw error;
  }
  await waitUntilTableExists({ client, maxWaitTime: 25, minDelay: 1 }, { TableName });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.DYNAMODB_ENDPOINT || !process.env.WARMROUTE_TABLE) {
    throw new Error('Set DYNAMODB_ENDPOINT and WARMROUTE_TABLE to initialize local DynamoDB.');
  }
  await createWorkspaceTable();
  console.log(`${process.env.WARMROUTE_TABLE} is ready.`);
}
