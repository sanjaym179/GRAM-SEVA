import { MongoClient, type Db } from 'mongodb';
import { db } from './db.ts';

export interface MongoConnectionStatus {
  configured: boolean;
  connected: boolean;
  databaseName: string;
  lastSyncedAt: string | null;
  lastError: string | null;
}

let mongoClient: MongoClient | null = null;
let mongoDb: Db | null = null;
let lastSyncedAt: string | null = null;
let lastError: string | null = null;
let isConnected = false;

const DEFAULT_DB_NAME = 'gram_seva';

function getMongoUri(): string {
  const raw = process.env.MONGODB_URI?.trim() || '';
  if (!raw) return '';
  if (!raw.startsWith('mongodb://') && !raw.startsWith('mongodb+srv://')) {
    return '';
  }
  return raw;
}

function getMongoDbName(): string {
  return process.env.MONGODB_DB_NAME?.trim() || DEFAULT_DB_NAME;
}

export function isMongoConfigured(): boolean {
  return Boolean(getMongoUri());
}

export function getMongoStatus(): MongoConnectionStatus {
  return {
    configured: isMongoConfigured(),
    connected: isConnected && mongoDb !== null,
    databaseName: getMongoDbName(),
    lastSyncedAt,
    lastError,
  };
}

export async function initMongoAtlas(): Promise<MongoConnectionStatus> {
  const uri = getMongoUri();
  if (!uri) {
    lastError = null;
    isConnected = false;
    console.log('[MongoDB Atlas] NOT_CONFIGURED — Set MONGODB_URI to enable MongoDB Atlas persistence.');
    return getMongoStatus();
  }

  const dbName = getMongoDbName();
  try {
    const client = new MongoClient(uri, {
      maxPoolSize: 10,
      minPoolSize: 1,
      serverSelectionTimeoutMS: 8000,
      connectTimeoutMS: 8000,
      retryWrites: true,
    });
    await client.connect();
    const database = client.db(dbName);
    await database.command({ ping: 1 });

    // Create production indexes safely (idempotent)
    await Promise.all([
      database.collection('users').createIndex({ user_id: 1 }, { unique: true }),
      database.collection('users').createIndex({ email: 1 }, { unique: true }),
      database.collection('complaints').createIndex({ complaint_id: 1 }, { unique: true }),
      database.collection('complaints').createIndex({ status: 1, updated_at: -1 }),
      database.collection('complaints').createIndex({ user_id: 1 }),
      database.collection('complaint_history').createIndex({ history_id: 1 }, { unique: true }),
      database.collection('complaint_history').createIndex({ complaint_id: 1, updated_at: -1 }),
      database.collection('fcm_device_tokens').createIndex({ token: 1 }, { unique: true }),
      database.collection('fcm_device_tokens').createIndex({ role: 1, active: 1 }),
    ]);

    mongoClient = client;
    mongoDb = database;
    isConnected = true;
    lastError = null;

    await syncAllToMongo();
    console.log(`[MongoDB Atlas] CONNECTED — Database "${dbName}" verified and synchronized.`);
  } catch (err) {
    isConnected = false;
    mongoDb = null;
    lastError = err instanceof Error ? err.message : 'Unable to connect to MongoDB Atlas.';
    console.error('[MongoDB Atlas] CONNECTION_FAILED:', lastError);
  }

  return getMongoStatus();
}

export async function closeMongoAtlas(): Promise<void> {
  if (mongoClient) {
    try {
      await mongoClient.close();
    } catch {
      // Ignore close error on shutdown
    } finally {
      mongoClient = null;
      mongoDb = null;
      isConnected = false;
    }
  }
}

export async function syncUserToMongo(userId: number): Promise<void> {
  if (!mongoDb || !isConnected) return;
  try {
    const row = db
      .prepare('SELECT * FROM users WHERE user_id = ?')
      .get(userId) as Record<string, unknown> | undefined;
    if (!row) return;
    await mongoDb.collection('users').updateOne(
      { user_id: Number(row.user_id) },
      { $set: { ...row, synced_at: new Date().toISOString() } },
      { upsert: true }
    );
    lastSyncedAt = new Date().toISOString();
  } catch (err) {
    console.error(
      '[MongoDB Atlas] User sync failed:',
      err instanceof Error ? err.message : 'Unknown error'
    );
  }
}

export async function syncComplaintToMongo(complaintId: string): Promise<void> {
  if (!mongoDb || !isConnected) return;
  try {
    const row = db
      .prepare('SELECT * FROM complaints WHERE complaint_id = ?')
      .get(complaintId) as Record<string, unknown> | undefined;
    if (!row) return;

    const nowIso = new Date().toISOString();
    await mongoDb.collection('complaints').updateOne(
      { complaint_id: String(row.complaint_id) },
      { $set: { ...row, synced_at: nowIso } },
      { upsert: true }
    );

    const historyRows = db
      .prepare('SELECT * FROM complaint_history WHERE complaint_id = ? ORDER BY history_id ASC')
      .all(complaintId) as Array<Record<string, unknown>>;

    if (historyRows.length > 0) {
      const ops = historyRows.map((h) => ({
        updateOne: {
          filter: { history_id: Number(h.history_id) },
          update: { $set: { ...h, synced_at: nowIso } },
          upsert: true,
        },
      }));
      await mongoDb.collection('complaint_history').bulkWrite(ops, { ordered: false });
    }

    if (row.user_id !== undefined && row.user_id !== null) {
      await syncUserToMongo(Number(row.user_id));
    }

    lastSyncedAt = nowIso;
  } catch (err) {
    console.error(
      '[MongoDB Atlas] Complaint sync failed:',
      err instanceof Error ? err.message : 'Unknown error'
    );
  }
}

export async function deleteComplaintFromMongo(complaintId: string): Promise<void> {
  if (!mongoDb || !isConnected) return;
  try {
    await Promise.all([
      mongoDb.collection('complaints').deleteOne({ complaint_id: complaintId }),
      mongoDb.collection('complaint_history').deleteMany({ complaint_id: complaintId }),
    ]);
    lastSyncedAt = new Date().toISOString();
  } catch (err) {
    console.error(
      '[MongoDB Atlas] Complaint delete sync failed:',
      err instanceof Error ? err.message : 'Unknown error'
    );
  }
}

export async function syncFcmTokenToMongo(token: string): Promise<void> {
  if (!mongoDb || !isConnected) return;
  try {
    const row = db
      .prepare('SELECT * FROM fcm_device_tokens WHERE token = ?')
      .get(token) as Record<string, unknown> | undefined;
    if (!row) return;
    await mongoDb.collection('fcm_device_tokens').updateOne(
      { token: String(row.token) },
      { $set: { ...row, synced_at: new Date().toISOString() } },
      { upsert: true }
    );
    lastSyncedAt = new Date().toISOString();
  } catch (err) {
    console.error(
      '[MongoDB Atlas] FCM token sync failed:',
      err instanceof Error ? err.message : 'Unknown error'
    );
  }
}

export async function syncAllToMongo(): Promise<{
  users: number;
  complaints: number;
  history: number;
  tokens: number;
}> {
  if (!mongoDb || !isConnected) {
    return { users: 0, complaints: 0, history: 0, tokens: 0 };
  }

  const nowIso = new Date().toISOString();
  const users = db.prepare('SELECT * FROM users').all() as Array<Record<string, unknown>>;
  const complaints = db.prepare('SELECT * FROM complaints').all() as Array<Record<string, unknown>>;
  const history = db.prepare('SELECT * FROM complaint_history').all() as Array<Record<string, unknown>>;
  const tokens = db.prepare('SELECT * FROM fcm_device_tokens').all() as Array<Record<string, unknown>>;

  if (users.length > 0) {
    await mongoDb.collection('users').bulkWrite(
      users.map((u) => ({
        updateOne: {
          filter: { user_id: Number(u.user_id) },
          update: { $set: { ...u, synced_at: nowIso } },
          upsert: true,
        },
      })),
      { ordered: false }
    );
  }

  if (complaints.length > 0) {
    await mongoDb.collection('complaints').bulkWrite(
      complaints.map((c) => ({
        updateOne: {
          filter: { complaint_id: String(c.complaint_id) },
          update: { $set: { ...c, synced_at: nowIso } },
          upsert: true,
        },
      })),
      { ordered: false }
    );
  }

  if (history.length > 0) {
    await mongoDb.collection('complaint_history').bulkWrite(
      history.map((h) => ({
        updateOne: {
          filter: { history_id: Number(h.history_id) },
          update: { $set: { ...h, synced_at: nowIso } },
          upsert: true,
        },
      })),
      { ordered: false }
    );
  }

  if (tokens.length > 0) {
    await mongoDb.collection('fcm_device_tokens').bulkWrite(
      tokens.map((t) => ({
        updateOne: {
          filter: { token: String(t.token) },
          update: { $set: { ...t, synced_at: nowIso } },
          upsert: true,
        },
      })),
      { ordered: false }
    );
  }

  lastSyncedAt = nowIso;
  return {
    users: users.length,
    complaints: complaints.length,
    history: history.length,
    tokens: tokens.length,
  };
}
