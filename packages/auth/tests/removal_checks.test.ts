import { describe, expect, test } from "vitest"
import type { Dialect } from "../src/database_names"
import { type IdOption, resolveIds } from "../src/ids"
import { getRemovalError } from "../src/removal_checks"
import { generateDrizzleSchema, type SchemaOptions, tables } from "../src/schema"
import { changes, createOptions } from "./helpers/option_migrations"

interface Part {
  name: string
  isNeeded?: (options: SchemaOptions) => boolean
}

type SomeOptions = Parameters<typeof createOptions>[0]

const filterParts = <T extends Part>(parts: T[], options?: SchemaOptions): T[] =>
  parts.filter(
    ({ isNeeded }) => isNeeded === undefined || options === undefined || isNeeded(options)
  )

// Every table, and the columns and indexes that have a condition of their own.
const getParts = (options?: SchemaOptions): string[] =>
  filterParts(tables, options).flatMap(({ name, columns, indexes = [] }) => [
    name,
    ...filterParts<Part>([...columns, ...indexes], options)
      .filter(({ isNeeded }) => isNeeded !== undefined)
      .map((part) => `${name}.${part.name}`)
  ])

function getRemovedParts(before: SchemaOptions, after: SchemaOptions): string[] {
  const kept = getParts(after)
  return getParts(before).filter((name) => !kept.includes(name))
}

const getError = (before: SchemaOptions, after: SchemaOptions): string | undefined =>
  getRemovalError(generateDrizzleSchema(before), generateDrizzleSchema(after), after)

const getNames = (error: string | undefined): string[] =>
  /^Your config no longer needs (.*?), and the next/.exec(error ?? "")?.[1]!.split(", ") ?? []

// These are only removed along with something that the error names. Anything new has to be in the error,
// or be added here on purpose.
const unnamed = new Set([
  "two_factor.last_used_time_step",
  "verification.passkey_verification_challenge",
  "verification.webauthn_credential_id",
  "verification.webauthn_authenticator_id",
  "verification.cose_public_key",
  "verification.backup_eligible",
  "verification.sign_count",
  "verification.totp_key",
  "verification.state",
  "verification.code_verifier",
  "verification.redirect_url",
  "verification.error_url"
])

const createId = () => crypto.randomUUID()

// The IDs can remove these without changing their type.
const idChanges: { name: string; removed: string; from: IdOption; to: IdOption | undefined }[] = [
  {
    name: "the user handles of passkeys",
    removed: "passkey.webauthn_user_handle",
    from: { user: "uuid" },
    to: { user: { type: "uuid", generate: createId } }
  },
  {
    name: "the index of verifications",
    removed: "verification.verification_target_id_action_index",
    from: createId,
    to: undefined
  }
]

const variants = (["sqlite", "postgresql"] as const).flatMap((dialect) =>
  [false, true].flatMap((plural) =>
    [false, true].map((camelCase) => ({ dialect, names: { plural, camelCase } }))
  )
)

describe.each(variants)("on $dialect with $names", ({ dialect, names }) => {
  const create = (options: SomeOptions): SchemaOptions => createOptions(options, dialect, names)

  test.each(changes)("refuses to remove what $name adds", ({ on, off }) => {
    const [before, after] = [create(on), create(off)]
    const removed = getRemovedParts(before, after)
    const error = getError(before, after)
    const reported = getNames(error)

    expect(error !== undefined, error).toBe(removed.length > 0)

    const isReported = (name: string) =>
      reported.some((other) => other === name || name.endsWith(`.${other}`))

    expect(removed.filter((name) => !isReported(name) && !unnamed.has(name))).toEqual([])

    // Nothing that stays is in the error.
    expect(
      reported.filter(
        (name) => !removed.some((other) => other === name || other.endsWith(`.${name}`))
      )
    ).toEqual([])

    // Adding it removes nothing, and neither does generating the same again.
    expect(getError(after, before)).toBeUndefined()
    expect(getError(before, before)).toBeUndefined()
    expect(getError(after, after)).toBeUndefined()
  })

  // Only Postgres makes the UUIDs itself.
  test.each(idChanges.filter(({ from }) => dialect === "postgresql" || from === createId))(
    "refuses to remove $name",
    ({ removed, from, to }) => {
      const options = create({ emailAddress: true, passkey: true })
      const before = { ...options, ids: resolveIds(from, dialect) }
      const after = { ...options, ids: resolveIds(to, dialect) }
      expect(getRemovedParts(before, after)).toEqual([removed])
      expect(getError(before, after)).toBeDefined()
      expect(getError(before, before)).toBeUndefined()
    }
  )

  test("names only what disappears", () => {
    const getRemovedNames = (before: SomeOptions, after: SomeOptions) =>
      getNames(getError(create(before), create(after)))

    const codes = ["verification.code_hash", "verification.code_salt"]
    const channels = { emailAddress: true, phoneNumber: true }

    // The other one still sends codes, and the provider keeps the email addresses.
    expect(
      getRemovedNames({ ...channels, oauth: true }, { phoneNumber: true, oauth: true })
    ).toEqual([])

    expect(
      getRemovedNames({ ...channels, oauth: true }, { emailAddress: true, oauth: true })
    ).toEqual(["phone_number"])

    expect(getRemovedNames({ ...channels, oauth: true }, { oauth: true })).toEqual([
      "phone_number",
      ...codes
    ])

    // Recovery codes have a code_hash too.
    const withRecoveryCodes = { oauth: true, passkey: true, passkeyOnly: true }
    expect(generateDrizzleSchema(create(withRecoveryCodes))).toMatch(/"code(_h|H)ash"/)

    expect(
      getRemovedNames({ ...withRecoveryCodes, emailAddress: true }, withRecoveryCodes)
    ).toEqual(codes)

    expect(
      getRemovedNames(
        { ...withRecoveryCodes, emailAddress: true },
        { oauth: true, emailAddress: true, passkey: true }
      )
    ).toEqual(["recovery_code", "passkey_only"])
  })
})

test("every table, column and index that depends on the config has a case above", () => {
  const removed = (["sqlite", "postgresql"] as Dialect[]).flatMap((dialect) => [
    ...changes.flatMap(({ on, off }) =>
      getRemovedParts(createOptions(on, dialect, {}), createOptions(off, dialect, {}))
    ),
    ...idChanges.flatMap(({ from, to }) => {
      const options = createOptions({ emailAddress: true, passkey: true }, dialect, {})

      return getRemovedParts(
        { ...options, ids: resolveIds(from, dialect) },
        { ...options, ids: resolveIds(to, dialect) }
      )
    })
  ])

  expect(getParts().filter((name) => !removed.includes(name))).toEqual([
    "user",
    "session",
    "verification"
  ])
})

const emailAddress = { emailAddress: true }
const ipCountry = { ipCountry: true }
const rateLimits = { rateLimitsInDatabase: true }
const codeNames = "verification.code_hash, verification.code_salt"

const howToDelete =
  "To delete only some of it, first restore the settings for the rest, and run this again without --allow-removal until it only names what you want to delete. To delete all of it, run this again with --allow-removal. That skips every removal check at once and writes a schema without it. Review the schema and the next migration, because applying that permanently deletes the data."

// Nothing else is removed with these.
test.each<{ removed: SomeOptions; names: string; instructions: string }>([
  { removed: emailAddress, names: codeNames, instructions: "add emailAddress back" },
  {
    removed: { phoneNumber: true },
    names: `phone_number, ${codeNames}`,
    instructions: "add phoneNumber back"
  },
  {
    removed: ipCountry,
    names: "session.ip_country",
    instructions: "add clientIPCountryHeader back"
  },
  { removed: rateLimits, names: "rate_limit", instructions: 'set rateLimit to "database"' },
  {
    removed: { ...emailAddress, ...ipCountry },
    names: `session.ip_country, ${codeNames}`,
    instructions: "add emailAddress and clientIPCountryHeader back"
  },
  {
    removed: { ...emailAddress, ...rateLimits },
    names: `${codeNames}, rate_limit`,
    instructions: 'add emailAddress back. Also set rateLimit to "database"'
  },
  {
    removed: { ...ipCountry, ...rateLimits },
    names: "session.ip_country, rate_limit",
    instructions: 'add clientIPCountryHeader back. Also set rateLimit to "database"'
  },
  {
    removed: { ...emailAddress, ...ipCountry, ...rateLimits },
    names: `session.ip_country, ${codeNames}, rate_limit`,
    instructions:
      'add emailAddress and clientIPCountryHeader back. Also set rateLimit to "database"'
  }
])("says how to keep $names next to a provider", ({ removed, names, instructions }) => {
  const [before, after] = [{ oauth: true, ...removed }, { oauth: true }].map((options) =>
    createOptions(options, "sqlite", {})
  ) as [SchemaOptions, SchemaOptions]

  expect(getError(before, after)).toBe(
    `Your config no longer needs ${names}, and the next migration would delete that data. To keep it, ${instructions}. ${howToDelete}`
  )
})

const passwordPause =
  "If password is off, or you want to turn it off, use password: { enabled: false, twoFactor }. That needs signinCode or an oauth provider to be on. With enabled: false inside twoFactor, only new setups stop."

const passkeyPause =
  "If passkey is off, or you want to turn it off, use passkey: { enabled: false, allowPasskeyOnly: true }."

const inside = "next to the other settings you have there"
const addBack = "back, with enabled: false to keep"

// The error can't say to turn a method off when only something inside it is missing.
test.each<{ name: string; removed: SomeOptions; instructions: string }>([
  {
    name: "twoFactor",
    removed: { twoFactor: true },
    instructions: `restore password.twoFactor ${inside}. ${passwordPause}`
  },
  {
    name: "twoFactor with totp",
    removed: { twoFactor: true, twoFactorTOTP: true },
    instructions: `restore password.twoFactor (with totp) ${inside}. ${passwordPause}`
  },
  {
    name: "allowPasskeyOnly",
    removed: { passkeyOnly: true },
    instructions: `restore passkey.allowPasskeyOnly ${inside}. ${passkeyPause}`
  },
  {
    name: "both",
    removed: { twoFactor: true, passkeyOnly: true },
    instructions: `restore password.twoFactor and passkey.allowPasskeyOnly ${inside}. ${passwordPause} ${passkeyPause}`
  },
  {
    name: "password with twoFactor",
    removed: { password: true, twoFactor: true },
    instructions: `add password ${addBack} it turned off. Also restore password.twoFactor ${inside}. ${passwordPause}`
  },
  {
    name: "passkey with allowPasskeyOnly",
    removed: { passkey: true, passkeyOnly: true },
    instructions: `add passkey ${addBack} it turned off. Also restore passkey.allowPasskeyOnly ${inside}. ${passkeyPause}`
  }
])("says where to restore $name", ({ removed, instructions }) => {
  const before = { emailAddress: true, signinCode: true, password: true, passkey: true, ...removed }

  const after = Object.fromEntries(
    Object.keys(before).map((option) => [option, !(option in removed)])
  )

  const error = getError(createOptions(before, "sqlite", {}), createOptions(after, "sqlite", {}))
  expect(error).toContain(`To keep it, ${instructions} ${howToDelete}`)
})

test("says where to restore totp, which can't be turned off on its own", () => {
  const before = { emailAddress: true, password: true, twoFactor: true }

  const error = getError(
    createOptions({ ...before, twoFactorTOTP: true }, "sqlite", {}),
    createOptions(before, "sqlite", {})
  )

  expect(error).toContain(`To keep it, restore password.twoFactor.totp ${inside}. ${howToDelete}`)
})
