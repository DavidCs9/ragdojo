import { ConditionalCheckFailedException, DynamoDBClient, GetItemCommand, PutItemCommand } from '@aws-sdk/client-dynamodb';
import type { RoomStore } from './store';
import type { Room } from './types';

/**
 * One item per room: `code` (key), `v` (version for conditional writes),
 * `ttl` (epoch seconds, DynamoDB TTL) and `data` (the room as JSON, so the
 * floats of the simulation state round-trip exactly).
 */
export class DynamoStore implements RoomStore {
  constructor(private table: string, private db = new DynamoDBClient({})) {}

  async get(code: string): Promise<Room | null> {
    const r = await this.db.send(new GetItemCommand({ TableName: this.table, Key: { code: { S: code } }, ConsistentRead: true }));
    const data = r.Item?.data?.S;
    return data ? (JSON.parse(data) as Room) : null;
  }

  async create(room: Room, nowSec: number): Promise<boolean> {
    return this.write(room, 'attribute_not_exists(code) OR #ttl < :now', { '#ttl': 'ttl' }, { ':now': { N: String(nowSec) } });
  }

  async put(room: Room, expectedV: number): Promise<boolean> {
    return this.write(room, '#v = :v', { '#v': 'v' }, { ':v': { N: String(expectedV) } });
  }

  private async write(room: Room, cond: string, names: Record<string, string>, values: Record<string, { N: string }>): Promise<boolean> {
    try {
      await this.db.send(new PutItemCommand({
        TableName: this.table,
        Item: { code: { S: room.code }, v: { N: String(room.v) }, ttl: { N: String(room.ttl) }, data: { S: JSON.stringify(room) } },
        ConditionExpression: cond,
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
      }));
      return true;
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) return false;
      throw e;
    }
  }
}
