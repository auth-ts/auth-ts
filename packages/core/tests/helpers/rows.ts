import { vi } from "vitest"
import type {
  AdditionalFieldsSchema,
  AuthRow,
  AuthTable,
  AuthUser,
  AuthVerification,
  AuthWhere
} from "../../src/core/auth-database"
import type { MemoryDatabase } from "../../src/lib/memory-database"
import { required } from "./required"

export function loseClaim(
  db: MemoryDatabase,
  method: "delete" | "update" = "delete"
) {
  const write = db[method].bind(db) as MemoryDatabase["delete"]
  let lost = false
  vi.spyOn(db, method).mockImplementation((async (
    query: Parameters<MemoryDatabase["delete"]>[0]
  ) => {
    if (!lost && query.table === "verifications") {
      lost = true
      await write(query)
    }
    return write(query)
  }) as never)
}

export async function insertUser(
  db: MemoryDatabase,
  fields: Partial<AuthUser> = {}
): Promise<AuthUser> {
  const user = await db.insert({
    table: "users",
    values: {
      emailAddress: null,
      phoneNumber: null,
      name: null,
      image: null,
      primaryUserId: null,
      type: "user",
      createdAt: new Date(),
      updatedAt: new Date(),
      ...fields
    }
  })

  return required(user, "inserted user")
}

export async function insertFlow(
  db: MemoryDatabase,
  fields: Partial<AuthVerification> = {}
): Promise<AuthVerification> {
  const flow = await db.insert({
    table: "verifications",
    values: {
      secretHash: "secret-hash",
      createdAt: new Date(),
      userId: null,
      sessionId: null,
      emailCodeHash: null,
      emailCodeSalt: null,
      identityVerified: false,
      verifyingAction: "signup",
      verifyingActionId: null,
      emailAddress: null,
      emailAddressVerified: false,
      challenge: null,
      passkeyVerificationChallenge: null,
      passkeyWebauthnCredentialId: null,
      passkeyCosePublicKey: null,
      passkeyWebauthnAuthenticatorId: null,
      passkeyId: null,
      phoneNumber: null,
      phoneCodeHash: null,
      phoneCodeSalt: null,
      ...fields
    }
  })

  return required(flow, "inserted flow")
}

export function selectRows<T extends AuthTable>(
  db: MemoryDatabase,
  table: T,
  where: AuthWhere<"date", AdditionalFieldsSchema, T> = {} as never
): Promise<AuthRow<"date", AdditionalFieldsSchema, T>[]> {
  return db.select({
    table,
    where,
    limit: 1000,
    orderBy: { id: "asc" } as never
  })
}

export async function selectRow<T extends AuthTable>(
  db: MemoryDatabase,
  table: T,
  where: AuthWhere<"date", AdditionalFieldsSchema, T> = {} as never
): Promise<AuthRow<"date", AdditionalFieldsSchema, T> | null> {
  const [row] = await selectRows(db, table, where)
  return row ?? null
}

export function holdMicroseconds(db: MemoryDatabase) {
  const update = db.update.bind(db)
  let held = true
  vi.spyOn(db, "update").mockImplementation(async (query) => {
    const stamp =
      held && query.table === "identities" && "updatedAt" in query.where
        ? query.where.updatedAt
        : undefined
    if (stamp && "eq" in stamp) return []

    const rows = await update(
      stamp && "gt" in stamp
        ? {
            ...query,
            where: {
              ...query.where,
              updatedAt: { ...stamp, gt: new Date(stamp.gt.getTime() - 1) }
            }
          }
        : query
    )
    if (query.table === "identities" && rows.length > 0) held = false

    return rows
  })
}
