import providers from "../generated/providers.json"
import type { FlowKey } from "./flows"

export const methods = {
  email: "Email code",
  phone: "Text message",
  password: "Password",
  passkey: "Passkeys",
  google: "Google",
  github: "GitHub"
}
export const twoFactorMethods = {
  totp: "Authenticator app",
  email: "Email code",
  phone: "Text message"
}
export const databases = [
  "SQLite",
  "Postgres",
  "Cloudflare D1",
  "MongoDB",
  "Your own SQL functions"
] as const
export const ids = {
  "Random text": null,
  Integers: '"integer"',
  UUIDs: '"uuid"',
  "Your own function": "(table) => `${table}_${crypto.randomUUID()}`"
}
// MongoDB can't count up by itself.
export const getIdChoices = (database: Config["database"]) =>
  (Object.keys(ids) as (keyof typeof ids)[]).filter(
    (choice) => choice !== "Integers" || database !== "MongoDB"
  )
export const sessionLengths = {
  "1 hour": "60 * 60",
  "1 day": "60 * 60 * 24",
  "7 days": null,
  "30 days": "60 * 60 * 24 * 30"
}
export type Config = Record<keyof typeof methods, boolean> & {
  username: boolean
  allowPasskeyOnly: boolean
  twoFactor: boolean
  twoFactorMethods: Record<keyof typeof twoFactorMethods, boolean>
  allowSignup: boolean
  automaticLinking: boolean
  session: keyof typeof sessionLengths
  accountSwitching: boolean
  applicationActions: boolean
  database: (typeof databases)[number]
  ids: keyof typeof ids
  // Where password reset codes go. This also decides which contacts people have with a password.
  login: "email" | "phone" | "both" | "none"
}
export const initial: Config = {
  username: false,
  allowPasskeyOnly: false,
  twoFactor: false,
  twoFactorMethods: { totp: true, email: false, phone: false },
  allowSignup: true,
  automaticLinking: true,
  session: "7 days",
  accountSwitching: false,
  applicationActions: false,
  email: true,
  phone: false,
  password: false,
  passkey: false,
  google: false,
  github: false,
  database: "SQLite",
  ids: "Random text",
  login: "email"
}

function block(key: string, lines: string[]) {
  return key + ": {\n" + lines.map((l) => "    " + l).join(",\n") + "\n  }"
}

const sendCode =
  "sendCode: async ({ to, code, purpose }) => {\n      console.log(to, `${purpose}: ${code}`)\n    }"

// A password needs an email address or phone number to sign up with, even without resets.
export function getContacts(c: Config): { email: boolean; phone: boolean } {
  const phone = c.phone || (c.password && (c.login === "phone" || c.login === "both"))

  const email =
    c.email ||
    (c.password && (c.login === "email" || c.login === "both" || (c.login === "none" && !phone)))

  return { email, phone }
}

export function configure(c: Config) {
  const sqlite = c.database === "SQLite"
  const pg = c.database === "Postgres"
  const d1 = c.database === "Cloudflare D1"
  const mongo = c.database === "MongoDB"
  const custom = c.database === "Your own SQL functions"
  const id = getIdChoices(c.database).includes(c.ids) ? ids[c.ids] : null
  const mongoOptions = id === null ? "" : `, { id: ${id} }`
  const oauth = c.google || c.github
  const { email, phone } = getContacts(c)

  // Codes go to every contact by default, so only a smaller choice has to be listed.
  const choose = (byEmail: boolean, byPhone: boolean) =>
    byEmail === email && byPhone === phone
      ? "true"
      : `{ ${byEmail ? "emailAddress" : "phoneNumber"}: true }`

  // Texts need phoneNumber, and emails need emailAddress.
  const second = {
    totp: c.twoFactorMethods.totp,
    email: email && c.twoFactorMethods.email,
    phone: phone && c.twoFactorMethods.phone
  }

  const secondStepMissing =
    c.password && c.twoFactor && !second.totp && !second.email && !second.phone

  // Another method always confirms it's the user by email and text. With only a password, the second step
  // does that, and not everyone may be able to get its codes.
  const identityCodes =
    !c.email &&
    !c.phone &&
    !c.passkey &&
    !oauth &&
    ((email && !second.email) || (phone && !second.phone))

  const parts = [
    mongo
      ? "database"
      : custom
        ? "database: authDatabase"
        : `database: { db${id === null ? "" : `, id: ${id}`} }`
  ]

  const guides: FlowKey[] = []

  if (email) {
    parts.push(block("emailAddress", [sendCode]))
    guides.push("sign-up/email")
  }

  if (phone) {
    parts.push(block("phoneNumber", [sendCode]))
    guides.push("sign-up/phone")
  }

  if (c.email || c.phone) parts.push("signinCode: " + choose(c.email, c.phone))
  if (c.email) guides.push("sign-in/email")
  if (c.phone) guides.push("sign-in/phone")

  if (c.password) {
    const reset = c.login === "none" ? "false" : choose(c.login !== "phone", c.login !== "email")

    const options = [
      ...(reset === "true" ? [] : ["reset: " + reset]),
      ...(c.twoFactor
        ? [
            block("twoFactor", [
              ...(second.email ? ["emailAddress: true"] : []),
              ...(second.phone ? ["phoneNumber: true"] : []),
              ...(second.totp
                ? [
                    block("totp", [
                      'issuer: "My app"',
                      "encryptionKey: process.env.TOTP_ENCRYPTION_KEY!"
                    ]).replaceAll("\n", "\n  ")
                  ]
                : []),
              ...(identityCodes ? ["identityVerification: true"] : [])
            ]).replaceAll("\n", "\n  ")
          ]
        : [])
    ]

    parts.push(options.length > 0 ? block("password", options) : "password: true")
    guides.push("sign-up/password", "sign-in/password")
    if (c.login !== "none") guides.push("account/reset")
    if (c.twoFactor) guides.push("account/two-factor", "sign-in/two-factor")
  }

  if (c.passkey) {
    parts.push(c.allowPasskeyOnly ? block("passkey", ["allowPasskeyOnly: true"]) : "passkey: true")
    if (email || phone) guides.push("sign-up/passkey")

    guides.push("sign-in/passkey", "account/add-passkey")

    if (c.allowPasskeyOnly) guides.push("account/passkey-only", "account/recover")
  }

  if ((c.password && c.twoFactor) || (c.passkey && c.allowPasskeyOnly))
    guides.push("account/recovery-codes")

  if (oauth) {
    parts.push(
      "oauth: {\n" +
        [c.google ? providers.google : "", c.github ? providers.github : ""]
          .filter(Boolean)
          .map((provider) =>
            c.automaticLinking
              ? provider
              : provider.replace("{\n", "{\n      automaticLinking: false,\n")
          )
          .join(",\n") +
        "\n  }"
    )

    guides.push("sign-in/oauth", "account/connect")
  }

  if (c.username) {
    parts.push("username: true")
    guides.push("account/username")
  }

  if (c.applicationActions) {
    parts.push('applicationActions: ["export_data"]')
    guides.push("account/application-actions")
  }

  if (!c.allowSignup) parts.push("allowSignup: false")
  const expiresIn = sessionLengths[c.session]

  if (expiresIn !== null || c.accountSwitching)
    parts.push(
      block("session", [
        ...(expiresIn === null ? [] : ["expiresIn: " + expiresIn]),
        ...(c.accountSwitching ? ["accountSwitching: true"] : [])
      ])
    )
  if (c.accountSwitching) guides.push("sessions/account-switching")

  if (d1) {
    parts.push('clientIPAddressHeader: "CF-Connecting-IP"')
    parts.push('clientIPCountryHeader: "CF-IPCountry"')
  }

  parts.push("setCookie")

  const db = sqlite
    ? `import { drizzle } from "drizzle-orm/node-sqlite"

export const db = drizzle("auth.sqlite")`
    : pg
      ? `import { drizzle } from "drizzle-orm/neon-http"

export const db = drizzle(process.env.DATABASE_URL!)`
      : d1
        ? `import { env } from "cloudflare:workers"
import { drizzle } from "drizzle-orm/d1"

export const db = drizzle(env.DB)`
        : mongo
          ? `import { MongoDatabase } from "@auth-ts/auth/adapters/mongodb"
import { MongoClient } from "mongodb"

const client = new MongoClient(process.env.MONGODB_URI!)
export const database = new MongoDatabase(client${mongoOptions})`
          : `import { createAuthDatabase } from "@auth-ts/auth"
import { query, transaction } from "./adapter"

export const authDatabase = createAuthDatabase({
  dialect: "sqlite",${
    id === null
      ? ""
      : `
  id: ${id},`
  }
  query,
  transaction
})`

  const install =
    "pnpm add @auth-ts/auth" +
    (custom
      ? ""
      : mongo
        ? " mongodb"
        : " drizzle-orm@1.0.0-rc.6" +
          (pg ? " @neondatabase/serverless" : "") +
          "\npnpm add -D drizzle-kit@1.0.0-rc.6")

  // MongoDB only has transactions in a replica set. One member is enough for development.
  const replicaSet = mongo
    ? `docker run --name auth-mongodb --detach --publish 127.0.0.1:27017:27017 mongo:8 --replSet rs0
docker exec auth-mongodb mongosh --quiet --eval 'rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "localhost:27017" }] })'`
    : null

  const migrate = custom
    ? "pnpm exec auth-ts generate --sql --output migrations/0001_auth.sql"
    : mongo
      ? "node --env-file=.env scripts/push.ts"
      : "pnpm exec auth-ts generate\npnpm exec drizzle-kit generate\n" +
        (d1
          ? "pnpm exec cf d1 migrations apply <DATABASE_ID> --local --dir migrations --pattern 'migrations/*/migration.sql'"
          : "pnpm exec drizzle-kit migrate")

  const databaseNote = pg
    ? "Set DATABASE_URL to a Neon connection string before running the commands."
    : d1
      ? "Provide a DB binding and the cf CLI. Replace <DATABASE_ID> with its ID."
      : custom
        ? 'Export query and transaction from src/lib/adapter.ts. For Postgres, set dialect to "postgresql". Apply the generated SQL with your migration tool.'
        : mongo
          ? "Add .env to .gitignore. You need MongoDB 7 or newer as a replica set, which Atlas clusters are. On Node.js, version 8 of the driver needs 22.24 or newer."
          : "Use Node.js 22.13 or newer, which has node:sqlite, and a persistent filesystem. Add auth.sqlite to .gitignore, because it holds your users' data."

  const files: Record<string, string> = {
    "src/lib/auth.ts": `import { createAuth } from "@auth-ts/auth"
import { setCookie } from "@tanstack/react-start/server"
import { ${mongo ? "database" : custom ? "authDatabase" : "db"} } from "./database"

export const auth = createAuth({
  ${parts.join(",\n  ")}
})`,
    "src/lib/auth-client.ts": `import { createAuthClient } from "@auth-ts/auth/client"
import type { auth } from "./auth"

${
  c.accountSwitching
    ? `let shownSessionId: string | undefined

// Call this in your root route with the ID of the session the page shows. Without it, an old tab can
// change an account that another tab switched to.
export function setShownSessionId(sessionId: string | undefined) {
  shownSessionId = sessionId
}

export const authClient = createAuthClient<typeof auth>({
  getSessionId: () => shownSessionId
})`
    : "export const authClient = createAuthClient<typeof auth>()"
}`,
    "src/routes/api/auth/$.ts": `import { createFileRoute } from "@tanstack/react-router"
import { auth } from "../../../lib/auth"

export const Route = createFileRoute("/api/auth/$")({
  server: { handlers: { ANY: auth.handleRequest } }
})`,
    "src/lib/database.ts": db
  }

  if (mongo) {
    files["scripts/push.ts"] = `import { createCollections } from "@auth-ts/auth/adapters/mongodb"
import { MongoClient } from "mongodb"

const client = new MongoClient(process.env.MONGODB_URI!)

try {
  await createCollections(client${mongoOptions})
} finally {
  await client.close()
}`

    files[".env"] = "MONGODB_URI=mongodb://localhost:27017/auth?replicaSet=rs0"
  } else if (!custom)
    files["drizzle.config.ts"] = `import { defineConfig } from "drizzle-kit"

export default defineConfig({
  dialect: "${pg ? "postgresql" : "sqlite"}",
  schema: "./src/lib/auth-schema.ts",
  out: "./migrations"${d1 ? "" : ",\n  dbCredentials: { url: " + (pg ? "process.env.DATABASE_URL!" : '"auth.sqlite"') + " }"}
})`
  return {
    files,
    guides: c.allowSignup ? guides : guides.filter((guide) => !guide.startsWith("sign-up/")),
    install,
    replicaSet,
    migrate,
    databaseNote,
    // The section of the database guide.
    databaseSection: custom ? "without-drizzle" : mongo ? "mongodb" : "generate-your-schema",
    valid: (email || phone || oauth) && !secondStepMissing,
    secondStepMissing,
    delivery: email || phone,
    totp: c.password && c.twoFactor && second.totp
  }
}
