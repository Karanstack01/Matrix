import {
  BufferJSON,
  initAuthCreds,
  type AuthenticationCreds,
  type AuthenticationState,
  type SignalDataSet,
  type SignalDataTypeMap,
} from "@whiskeysockets/baileys";
import { decryptSecret, encryptSecret } from "../../config/crypto";
import { getDb } from "../../database/client";

const writeQueues = new Map<string, Promise<unknown>>();

function withSerializedUserWrite<T>(scopeKey: string, task: () => Promise<T>): Promise<T> {
  const prev = writeQueues.get(scopeKey) ?? Promise.resolve();
  const next = prev.then(task, task);
  const tracked = next.finally(() => {
    if (writeQueues.get(scopeKey) === tracked) {
      writeQueues.delete(scopeKey);
    }
  });
  writeQueues.set(scopeKey, tracked);
  return next;
}

function serializeValue(val: unknown): string {
  return JSON.stringify(val, BufferJSON.replacer);
}

function deserializeValue<T>(json: string): T {
  return JSON.parse(json, BufferJSON.reviver) as T;
}

export async function hasSavedWhatsAppWebAuth(
  tenantId: string,
  userId: string,
): Promise<boolean> {
  const row = await getDb().whatsAppWebAuthKey.findUnique({
    where: {
      tenantId_userId_keyType_keyId: {
        tenantId,
        userId,
        keyType: "creds",
        keyId: "main",
      },
    },
    select: { id: true },
  });
  return Boolean(row);
}

export async function clearWhatsAppWebAuth(
  tenantId: string,
  userId: string,
): Promise<void> {
  const scopeKey = `${tenantId}:${userId}`;
  await withSerializedUserWrite(scopeKey, async () => {
    await getDb().whatsAppWebAuthKey.deleteMany({
      where: { tenantId, userId },
    });
  });
}

/**
 * Encrypted multi-tenant Prisma AuthState adapter for @whiskeysockets/baileys.
 * All WhatsApp Web credentials and Signal encryption keys are encrypted with AES-256-GCM
 * before being stored in SQLite, scoped strictly to (tenantId, userId).
 */
export async function useMatrixPrismaAuthState(
  tenantId: string,
  userId: string,
): Promise<{
  state: AuthenticationState;
  saveCreds: () => Promise<void>;
}> {
  const prisma = getDb();
  const scopeKey = `${tenantId}:${userId}`;

  async function readEntry<T>(keyType: string, keyId: string): Promise<T | null> {
    const row = await prisma.whatsAppWebAuthKey.findUnique({
      where: {
        tenantId_userId_keyType_keyId: {
          tenantId,
          userId,
          keyType,
          keyId,
        },
      },
    });
    if (!row) return null;
    try {
      const plaintext = decryptSecret({
        ciphertext: row.ciphertext,
        iv: row.iv,
        authTag: row.authTag,
      });
      return deserializeValue<T>(plaintext);
    } catch {
      return null;
    }
  }

  async function writeEntry(keyType: string, keyId: string, value: unknown): Promise<void> {
    const encrypted = encryptSecret(serializeValue(value));
    await prisma.whatsAppWebAuthKey.upsert({
      where: {
        tenantId_userId_keyType_keyId: {
          tenantId,
          userId,
          keyType,
          keyId,
        },
      },
      create: {
        tenantId,
        userId,
        keyType,
        keyId,
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
      },
      update: {
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
      },
    });
  }

  async function deleteEntry(keyType: string, keyId: string): Promise<void> {
    await prisma.whatsAppWebAuthKey.deleteMany({
      where: { tenantId, userId, keyType, keyId },
    });
  }

  const existingCreds = await readEntry<AuthenticationCreds>("creds", "main");
  const creds: AuthenticationCreds = existingCreds ?? initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
          const data: { [id: string]: SignalDataTypeMap[T] } = {};
          if (ids.length === 0) return data;
          const rows = await prisma.whatsAppWebAuthKey.findMany({
            where: {
              tenantId,
              userId,
              keyType: String(type),
              keyId: { in: ids },
            },
          });
          for (const row of rows) {
            try {
              const plaintext = decryptSecret({
                ciphertext: row.ciphertext,
                iv: row.iv,
                authTag: row.authTag,
              });
              data[row.keyId] = deserializeValue<SignalDataTypeMap[T]>(plaintext);
            } catch {
              // Ignore corrupt key entry so Baileys can renegotiate cleanly
            }
          }
          return data;
        },
        set: async (data: SignalDataSet) => {
          await withSerializedUserWrite(scopeKey, async () => {
            for (const category of Object.keys(data) as Array<keyof SignalDataSet>) {
              const bucket = data[category];
              if (!bucket) continue;
              for (const id of Object.keys(bucket)) {
                const value = bucket[id];
                if (value === null || value === undefined) {
                  await deleteEntry(String(category), id);
                } else {
                  await writeEntry(String(category), id, value);
                }
              }
            }
          });
        },
        clear: async () => {
          await clearWhatsAppWebAuth(tenantId, userId);
        },
      },
    },
    saveCreds: async () => {
      await withSerializedUserWrite(scopeKey, async () => {
        await writeEntry("creds", "main", creds);
      });
    },
  };
}
