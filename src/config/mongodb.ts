import { MongoClient, ObjectId, type Db } from "mongodb";
import { env } from "./env.js";

let client: MongoClient | undefined;
let connectPromise: Promise<MongoClient> | undefined;

export function getMongoClientInstance(): MongoClient {
  if (!env.mongoUri) {
    throw new Error("MONGODB_URI is not configured.");
  }
  client ??= new MongoClient(env.mongoUri, {
    serverSelectionTimeoutMS: 7500,
    maxPoolSize: 10,
  });
  return client;
}

export function getMongoDbObject(): Db {
  return getMongoClientInstance().db(env.MONGODB_DB_NAME);
}

export async function getDb(): Promise<Db> {
  const mongoClient = getMongoClientInstance();
  connectPromise ??= mongoClient.connect();
  await connectPromise;
  return mongoClient.db(env.MONGODB_DB_NAME);
}

function idClauses(id: string) {
  const clauses: Record<string, unknown>[] = [{ _id: id }, { id }];
  if (ObjectId.isValid(id)) clauses.push({ _id: new ObjectId(id) });
  return clauses;
}

export async function findUserById(
  id: string,
): Promise<Record<string, unknown> | null> {
  const db = await getDb();
  const doc = await db.collection("user").findOne({ $or: idClauses(id) });
  return (doc as Record<string, unknown> | null) ?? null;
}

export async function updateUserById(
  id: string,
  update: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const db = await getDb();
  await db.collection("user").updateOne(
    { $or: idClauses(id) },
    { $set: update },
  );
  return findUserById(id);
}

export async function closeMongo(): Promise<void> {
  await client?.close();
}
