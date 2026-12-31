import { renameColumn, renameTable } from "./database_names"
import { getIdTable, type SchemaOptions, tables } from "./schema"

// What a config can remove. A sign-in method also adds short-lived columns to verification, but those only
// go together with something here.
const protectedData = {
  email_address: /["'`]email(_a|A)ddress["'`]/,
  phone_number: /["'`]phone(_n|N)umber["'`]/,
  username: /["'`]username["'`]/,
  display_username: /["'`]display(_u|U)sername["'`]/,
  password_hash: /["'`]password(_h|H)ash["'`]/,
  password_salt: /["'`]password(_s|S)alt["'`]/,
  oauth_account: /Table\s*\(\s*["'`]oauth(_a|A)ccounts?["'`]/,
  passkey: /Table\s*\(\s*["'`]passkeys?["'`]/,
  webauthn_user_handle: /["'`]webauthn(_u|U)ser(_h|H)andle["'`]/,
  recovery_code: /Table\s*\(\s*["'`]recovery(_c|C)odes?["'`]/,
  passkey_only: /["'`]passkey(_o|O)nly["'`]/,
  two_factor_enabled: /["'`]two(_f|F)actor(_e|E)nabled["'`]/,
  two_factor: /Table\s*\(\s*["'`]two(_f|F)actors?["'`]/,
  // Another column can be named key, but only this table has the time step next to it.
  "two_factor.key": /["'`]last(_u|U)sed(_t|T)ime(_s|S)tep["'`]/,
  "session.ip_country": /["'`]ip(_c|C)ountry["'`]/,
  // Recovery codes have a code_hash too, but only this table has the salt next to it.
  "verification.code_hash": /["'`]code(_s|S)alt["'`]/,
  "verification.code_salt": /["'`]code(_s|S)alt["'`]/,
  rate_limit: /Table\s*\(\s*["'`]rate(_l|L)imits?["'`]/
}

// Codes that were saved with it can have any ID, so without it a second one doesn't replace the first.
const singletonIndex =
  /uniqueIndex\s*\(\s*["'`]verifications?(_t|T)arget(_i|I)d(_a|A)ction(_i|I)ndex["'`]/

// Every schema has this table and column, whatever the config uses.
function hasOtherNames(schema: string, options: SchemaOptions): boolean {
  const table = renameTable("user", options)
  const column = renameColumn("created_at", options)

  return (
    !new RegExp(`Table\\s*\\(\\s*["'\`]${table}["'\`]`).test(schema) ||
    !new RegExp(`["'\`]${column}["'\`]`).test(schema)
  )
}

// The types of the primary keys by table, which every foreign key to it has too.
function getIdTypes(schema: string, options: SchemaOptions): Map<string, string> {
  // Each table starts with its name, and ends where the next one starts. Its columns can be in any
  // order.
  const types = new Map(
    schema.split(/Table\s*\(\s*(?=["'`])/).flatMap((table) => {
      const name = /^["'`]([^"'`]+)["'`]/.exec(table)?.[1]
      const type = /(?<![\w$.])["'`]?id["'`]?\s*:\s*(\w+)\s*\(/.exec(table)?.[1]
      // A comment can mention a table too.
      return name === undefined || type === undefined ? [] : [[name, type]]
    })
  )

  return new Map(
    tables.flatMap(({ name, columns }) => {
      const type = types.get(renameTable(name, options))
      const table = getIdTable(name, columns[0]!)
      return table === null || type === undefined ? [] : [[table, type]]
    })
  )
}

// Why the next migration would delete something that was saved, if it would.
export function getRemovalError(
  current: string,
  schema: string,
  options: SchemaOptions
): string | undefined {
  // drizzle-kit takes these for new tables, unless someone answers dozens of questions correctly.
  if (hasOtherNames(current, options)) {
    return "Your config gives the tables or columns other names. Unless you tell drizzle-kit that they were renamed, the next migration would drop the old ones with their data and create new, empty ones. To keep everyone's accounts, change plural and camelCase in database back. If you can lose that data, run this again with --allow-removal. That writes a schema with the new names, and applying the next migration can then permanently delete what the old tables and columns have. The flag skips every other check too, and this error doesn't list what else would be removed."
  }

  const idTypes = getIdTypes(schema, options)

  const changedIds = [...getIdTypes(current, options)].filter(
    ([table, type]) => idTypes.has(table) && idTypes.get(table) !== type
  )

  if (changedIds.length > 0) {
    const list = changedIds.map(([table, type]) => `${table} (${type} to ${idTypes.get(table)})`)

    return `Your config changes the type of the IDs of ${list.join(", ")}. The next migration would fail, or delete the records that refer to them. To keep everyone's accounts, change id in database back. If your database is empty, run this again with --allow-removal to write a schema with the new types. That skips every other check too, and this error doesn't list what else would be removed.`
  }

  // Can happen together with the others, and --allow-removal skips both.
  const indexError =
    singletonIndex.test(current) && !singletonIndex.test(schema)
      ? "Your config no longer chooses the IDs of verifications, and the next migration would delete an index that unfinished sign-ups and identity checks still need. Deploy your app first, and keep the tables as they are. An hour after the last server with the old config has stopped, run this again with --allow-removal to write a schema without the index, and apply the next migration."
      : undefined

  const removed = Object.entries(protectedData)
    .filter(([, pattern]) => pattern.test(current) && !pattern.test(schema))
    .map(([name]) => name)
    // Part of the passkeys.
    .filter((name, _, names) => name !== "webauthn_user_handle" || !names.includes("passkey"))

  if (removed.length > 0) {
    const twoFactor = removed.includes("two_factor_enabled")
    const passkeyOnly = removed.includes("passkey_only")

    const password = removed.includes("password_hash") || removed.includes("password_salt")
    const oauth = removed.includes("oauth_account")

    const passkey =
      removed.includes("passkey") ||
      (removed.includes("recovery_code") && !twoFactor && !passkeyOnly)

    // These can be turned off without removing them.
    const methodOptions = [
      ...(removed.includes("username") || removed.includes("display_username") ? ["username"] : []),
      ...(oauth ? ["an oauth provider"] : []),
      ...(password ? ["password"] : []),
      ...(passkey ? ["passkey"] : [])
    ]

    const totp = removed.includes("two_factor.key")

    // Their method can still be there, so turning it off isn't part of keeping these.
    const nestedOptions = [
      ...(twoFactor ? [`password.twoFactor${totp ? " (with totp)" : ""}`] : []),
      ...(totp && !twoFactor ? ["password.twoFactor.totp"] : []),
      ...(passkeyOnly ? ["passkey.allowPasskeyOnly"] : [])
    ]

    // A provider keeps the email addresses too, so the password may have used emailAddress even if
    // they aren't being removed.
    const emailAddressRemoved = removed.includes("email_address") && !oauth

    const passwordEmailAddress =
      (password || twoFactor) && !options.emailAddress && protectedData.email_address.test(current)

    // Without phoneNumber, the codes can only have been for emailAddress.
    const emailCodesRemoved =
      removed.includes("verification.code_hash") && !removed.includes("phone_number")

    const emailAddressOption =
      emailCodesRemoved || (passwordEmailAddress && emailAddressRemoved)
        ? ["emailAddress"]
        : passwordEmailAddress
          ? ["emailAddress (if you had it)"]
          : emailAddressRemoved
            ? ["emailAddress or an oauth provider"]
            : []

    const otherOptions = [
      ...emailAddressOption,
      ...(removed.includes("phone_number") ? ["phoneNumber"] : []),
      ...(removed.includes("session.ip_country") ? ["clientIPCountryHeader"] : [])
    ]

    const instructions = [
      ...(otherOptions.length > 0 ? [`add ${joinNames(otherOptions)} back`] : []),
      ...(methodOptions.length > 0
        ? [
            `add ${joinNames(methodOptions)} back, with enabled: false to keep ${methodOptions.length > 1 ? "them" : "it"} turned off`
          ]
        : []),
      ...(nestedOptions.length > 0
        ? [`restore ${joinNames(nestedOptions)} next to the other settings you have there`]
        : []),
      ...(removed.includes("webauthn_user_handle")
        ? ["change id in database back for the users"]
        : []),
      ...(removed.includes("rate_limit") ? ['set rateLimit to "database"'] : [])
    ]

    // The guard can't tell whether the method is on.
    const pauses = [
      ...(twoFactor
        ? [
            " If password is off, or you want to turn it off, use password: { enabled: false, twoFactor }. With enabled: false inside twoFactor, only new setups stop."
          ]
        : []),
      ...(passkeyOnly
        ? [
            " If passkey is off, or you want to turn it off, use passkey: { enabled: false, allowPasskeyOnly: true }."
          ]
        : [])
    ]

    const warnings = [
      ...(passkeyOnly
        ? [
            " Accounts that only allow passkeys could then be opened with their other sign-in methods."
          ]
        : []),
      ...(twoFactor && !password
        ? [" Accounts with two-step verification could then be opened with only a password."]
        : [])
    ]

    return `Your config no longer needs ${removed.join(", ")}, and the next migration would delete that data. To keep it, ${instructions.join(". Also ")}.${pauses.join("")} To delete only some of it, first restore the settings for the rest, and run this again without --allow-removal until it only names what you want to delete. To delete all of it, run this again with --allow-removal${indexError === undefined ? "" : ", but not yet"}. That skips every removal check at once and writes a schema without it. Review the schema and the next migration, because applying that permanently deletes the data.${warnings.join("")}${indexError === undefined ? "" : ` ${indexError}`}`
  }

  return indexError
}

function joinNames(names: string[]): string {
  return names.length < 3
    ? names.join(" and ")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
}
