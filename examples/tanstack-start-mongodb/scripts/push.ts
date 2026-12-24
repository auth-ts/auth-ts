import { type Db, type IndexDescription, MongoClient } from "mongodb"

// Nothing is stored for a field without a value, so any number of records can have none.
const optional = { unique: true, sparse: true }

export const indexes: Record<string, IndexDescription[]> = {
  user: [
    { key: { emailAddress: 1 }, ...optional },
    { key: { phoneNumber: 1 }, ...optional },
    { key: { username: 1 }, ...optional }
  ],
  session: [{ key: { userId: 1 } }, { key: { expiresAt: 1 } }],
  verification: [
    { key: { targetId: 1 }, sparse: true },
    { key: { userId: 1 }, sparse: true },
    { key: { sessionId: 1 }, sparse: true }
  ],
  passkey: [{ key: { userId: 1 } }, { key: { webauthnCredentialId: 1 }, unique: true }],
  oauthAccount: [{ key: { userId: 1 } }, { key: { provider: 1, providerUserId: 1 }, unique: true }],
  twoFactor: [{ key: { userId: 1, method: 1 }, unique: true }],
  recoveryCode: [{ key: { userId: 1 } }, { key: { codeHash: 1 }, unique: true }],
  rateLimit: []
}

// Only adds what's missing.
export async function push(db: Db): Promise<void> {
  for (const [name, descriptions] of Object.entries(indexes)) {
    const collection = await db.createCollection(name)

    if (descriptions.length > 0) {
      await collection.createIndexes(descriptions)
    }
  }
}

if (import.meta.main) {
  const client = new MongoClient(process.env.MONGODB_URI!)

  try {
    await push(client.db())
  } finally {
    await client.close()
  }
}
