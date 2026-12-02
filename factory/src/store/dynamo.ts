import { DynamoDBClient, ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand, DeleteCommand } from "@aws-sdk/lib-dynamodb";
import type { Task, TaskSpec, TaskState } from "../types.js";
import { ConflictError, type TaskStore } from "./store.js";

/**
 * Single-table layout (table `qmath-factory-tasks`, keys pk/sk):
 *   pk=TASK        sk=<taskId>   spec (map), state (map)   — one partition; the backlog is ~150 items
 *   pk=SPEND       sk=<yyyy-mm>  usd
 *   pk=CONTROL     sk=LOCK       owner, until (epoch s, TTL attribute `ttl`)
 *   pk=CONTROL     sk=PAUSE      reason
 */
export class DynamoTaskStore implements TaskStore {
  private readonly doc: DynamoDBDocumentClient;

  constructor(private readonly table: string, client = new DynamoDBClient({})) {
    this.doc = DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } });
  }

  async list(): Promise<Task[]> {
    const out: Task[] = [];
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const r = await this.doc.send(
        new QueryCommand({ TableName: this.table, KeyConditionExpression: "pk = :p", ExpressionAttributeValues: { ":p": "TASK" }, ExclusiveStartKey }),
      );
      for (const i of r.Items ?? []) out.push({ spec: i.spec as TaskSpec, state: i.state as TaskState });
      ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return out;
  }

  async get(id: string): Promise<Task | undefined> {
    const r = await this.doc.send(new GetCommand({ TableName: this.table, Key: { pk: "TASK", sk: id }, ConsistentRead: true }));
    return r.Item ? { spec: r.Item.spec as TaskSpec, state: r.Item.state as TaskState } : undefined;
  }

  async upsertSpec(spec: TaskSpec, initial: TaskState): Promise<"created" | "updated"> {
    const r = await this.doc.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { pk: "TASK", sk: spec.id },
        UpdateExpression: "SET spec = :spec, #st = if_not_exists(#st, :init)",
        ExpressionAttributeNames: { "#st": "state" },
        ExpressionAttributeValues: { ":spec": spec, ":init": initial },
        ReturnValues: "UPDATED_OLD",
      }),
    );
    return r.Attributes?.state ? "updated" : "created";
  }

  async putState(next: TaskState, expectedVersion: number): Promise<void> {
    try {
      await this.doc.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { pk: "TASK", sk: next.id },
          UpdateExpression: "SET #st = :next",
          ConditionExpression: "#st.version = :v",
          ExpressionAttributeNames: { "#st": "state" },
          ExpressionAttributeValues: { ":next": next, ":v": expectedVersion },
        }),
      );
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException || (e as Error).name === "ConditionalCheckFailedException")
        throw new ConflictError(`${next.id}: version mismatch`);
      throw e;
    }
  }

  async addSpend(month: string, usd: number): Promise<number> {
    const r = await this.doc.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { pk: "SPEND", sk: month },
        UpdateExpression: "ADD usd :u",
        ExpressionAttributeValues: { ":u": usd },
        ReturnValues: "UPDATED_NEW",
      }),
    );
    return Number(r.Attributes?.usd ?? 0);
  }

  async getSpend(month: string): Promise<number> {
    const r = await this.doc.send(new GetCommand({ TableName: this.table, Key: { pk: "SPEND", sk: month }, ConsistentRead: true }));
    return Number(r.Item?.usd ?? 0);
  }

  async acquireLock(owner: string, ttlSeconds: number): Promise<boolean> {
    const now = Math.floor(Date.now() / 1000);
    try {
      await this.doc.send(
        new PutCommand({
          TableName: this.table,
          Item: { pk: "CONTROL", sk: "LOCK", owner, until: now + ttlSeconds, ttl: now + ttlSeconds + 3600 },
          ConditionExpression: "attribute_not_exists(pk) OR #u < :now OR #o = :owner",
          ExpressionAttributeNames: { "#u": "until", "#o": "owner" },
          ExpressionAttributeValues: { ":now": now, ":owner": owner },
        }),
      );
      return true;
    } catch (e) {
      if ((e as Error).name === "ConditionalCheckFailedException") return false;
      throw e;
    }
  }

  async releaseLock(owner: string): Promise<void> {
    try {
      await this.doc.send(
        new DeleteCommand({
          TableName: this.table,
          Key: { pk: "CONTROL", sk: "LOCK" },
          ConditionExpression: "#o = :owner",
          ExpressionAttributeNames: { "#o": "owner" },
          ExpressionAttributeValues: { ":owner": owner },
        }),
      );
    } catch (e) {
      if ((e as Error).name !== "ConditionalCheckFailedException") throw e;
    }
  }

  async isPaused(): Promise<boolean> {
    const r = await this.doc.send(new GetCommand({ TableName: this.table, Key: { pk: "CONTROL", sk: "PAUSE" }, ConsistentRead: true }));
    return Boolean(r.Item);
  }

  async setPaused(paused: boolean, reason?: string): Promise<void> {
    if (paused) await this.doc.send(new PutCommand({ TableName: this.table, Item: { pk: "CONTROL", sk: "PAUSE", reason, at: new Date().toISOString() } }));
    else await this.doc.send(new DeleteCommand({ TableName: this.table, Key: { pk: "CONTROL", sk: "PAUSE" } }));
  }
}
