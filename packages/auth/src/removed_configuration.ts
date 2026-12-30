import type { Server } from "./server"

const removableOptions = [
  {
    field: "passkeyOnly",
    isConfigured: (server: Server) => server.passkeyOnlyTables,
    message:
      "Some accounts can only sign in with a passkey, but createAuth doesn't have passkey: { allowPasskeyOnly: true }. Add it back, with enabled: false to keep passkeys off, or turn off passkey-only sign-in for them first."
  },
  {
    field: "twoFactorEnabled",
    isConfigured: (server: Server) => server.twoFactor,
    message:
      "Some accounts have two-step verification, but createAuth doesn't have password: { twoFactor }. Add it back, with enabled: false to stop new registrations, or turn off two-step verification for them first."
  }
] as const

// Says why accounts that need an option can't sign in, after it was taken out of the config. Each
// `createAuth` only looks once, so this doesn't protect anyone who turns it on later in another app with
// the same database. Every sign-in does that itself, with the conditions in account_requirements.ts.
export async function checkRemovedConfiguration(server: Server): Promise<void> {
  const { database, checkedRemovedOptions } = server

  for (const { field, isConfigured, message } of removableOptions) {
    if (isConfigured(server) || checkedRemovedOptions.has(field)) {
      continue
    }

    const user = await database.findOne("user", {
      where: { [field]: true },
      select: ["id"],
      optional: [field]
    })

    if (user !== null) {
      throw new Error(message)
    }

    checkedRemovedOptions.add(field)
  }
}
