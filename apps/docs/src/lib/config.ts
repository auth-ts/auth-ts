import providers from "../generated/providers.json"
import type { FlowKey } from "./flows"
import { createPages, type Provider, providerNames } from "./pages"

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
export const apps = {
  new: "A new app",
  existing: "An app with a database"
}
export const databases = [
  "SQLite",
  "Postgres",
  "Neon Postgres",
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
export const resetChannels = {
  email: "Email address",
  phone: "Phone number",
  both: "Both",
  none: "Turned off"
}
export type Config = Record<keyof typeof methods, boolean> & {
  app: keyof typeof apps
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
  // Only for an app with a database, where the usual names can be taken.
  plural: boolean
  // Where password reset codes go. This also decides which contacts people have with a password.
  login: keyof typeof resetChannels
}
export const initial: Config = {
  app: "new",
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
  plural: false,
  login: "email"
}

/** Reads choices that the browser saved. Anything that isn't a choice anymore becomes the default. */
export function parseConfig(saved: unknown): Config {
  const values: Record<string, unknown> =
    typeof saved === "object" && saved !== null ? { ...saved } : {}

  const choices: Partial<Record<keyof Config, readonly string[]>> = {
    app: Object.keys(apps),
    database: databases,
    session: Object.keys(sessionLengths),
    ids: Object.keys(ids),
    login: Object.keys(resetChannels)
  }

  const savedSteps = values.twoFactorMethods

  const config = Object.fromEntries(
    Object.entries(initial).map(([key, fallback]) => {
      const value = values[key]

      const valid =
        typeof fallback === "boolean"
          ? typeof value === "boolean"
          : choices[key as keyof Config]?.includes(value as string)

      return [key, valid ? value : fallback]
    })
  ) as Config

  return {
    ...config,
    ids: getIdChoices(config.database).includes(config.ids) ? config.ids : initial.ids,
    twoFactorMethods: Object.fromEntries(
      Object.entries(initial.twoFactorMethods).map(([key, fallback]) => {
        const value =
          typeof savedSteps === "object" && savedSteps !== null
            ? (savedSteps as Record<string, unknown>)[key]
            : undefined

        return [key, typeof value === "boolean" ? value : fallback]
      })
    ) as Config["twoFactorMethods"]
  }
}

/** `create` is a complete file. `merge` is for one that the app already has. */
export interface FileInfo {
  action: "create" | "merge"
  note: string
}

/** Text can have `code`, **bold** and [links](/docs). */
export interface Command {
  title: string
  code: string
  note?: string
}

export interface SetupStep {
  id: "install" | "files" | "environment" | "database" | "start" | "sign-in" | "production"
  title: string
  text: string[]
  commands: Command[]
  /** In this order, after the commands. */
  list?: string[]
}

export interface EnvironmentVariable {
  name: string
  /** What to put in .env during development. Empty if only the developer has it. */
  value: string
  note: string
}

/** Each path is the branch of the walkthrough that fits this setup. */
export interface Guide {
  key: FlowKey
  path?: string
}

const origin = "http://localhost:3000"

// Only names the database on this computer. Cloudflare gives the deployed one another ID.
export const localDatabaseId = "00000000-0000-4000-8000-000000000000"

const block = (key: string, lines: string[]) =>
  key + ": {\n" + lines.map((l) => "    " + l).join(",\n") + "\n  }"

const createSendCode = (kind: "emails" | "texts") =>
  `// Required. Development only: this prints the code. Send real ${kind} before you deploy.
    // https://authts.dev/docs/production/delivery
    sendCode: async ({ to, code, purpose }) => {
      console.log(to, \`Your \${purpose} code is: \${code}\`)
    }`

// A password needs an email address or phone number to sign up with, even without resets.
export function getContacts(c: Config): { email: boolean; phone: boolean } {
  const phone = c.phone || (c.password && (c.login === "phone" || c.login === "both"))

  const email =
    c.email ||
    (c.password && (c.login === "email" || c.login === "both" || (c.login === "none" && !phone)))

  return { email, phone }
}

/** What people replace with the path of their new migration. */
export const printedPath = "path-of-the-new-file.sql"

const callbackPath = (provider: string) => `/api/auth/callback/${provider}`

const listWords = (words: string[], last = "and") =>
  words.length < 2 ? words.join("") : words.slice(0, -1).join(", ") + ` ${last} ` + words.at(-1)

const listCode = (names: string[]) => listWords(names.map((name) => "`" + name + "`"))

export function configure(c: Config) {
  const sqlite = c.database === "SQLite"
  const neon = c.database === "Neon Postgres"
  const pg = c.database === "Postgres" || neon
  const d1 = c.database === "Cloudflare D1"
  const mongo = c.database === "MongoDB"
  const custom = c.database === "Your own SQL functions"
  const drizzle = !mongo && !custom
  const existing = c.app === "existing"
  const plural = existing && !mongo && c.plural
  const id = getIdChoices(c.database).includes(c.ids) ? ids[c.ids] : null

  const settings = [...(plural ? ["plural: true"] : []), ...(id === null ? [] : [`id: ${id}`])]
  const adapterOptions = settings.length === 0 ? "" : `, { ${settings.join(", ")} }`
  const selectedProviders = (["google", "github"] as Provider[]).filter((name) => c[name])
  const oauth = selectedProviders.length > 0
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

  const twoFactor = c.password && c.twoFactor
  const secondStepMissing = twoFactor && !second.totp && !second.email && !second.phone
  const valid = (email || phone || oauth) && !secondStepMissing
  const totp = twoFactor && second.totp
  const passkeyOnly = c.passkey && c.allowPasskeyOnly
  const signupPage = c.allowSignup && (email || phone)

  const parts = [drizzle ? `database: drizzleAdapter(db${adapterOptions})` : "database"]
  const guides: Guide[] = []
  const contactPath = email ? "Email" : "Phone"

  // How someone without a second step confirms it's them.
  const checkPath = email ? "Email code" : phone ? "Text message" : "OAuth"

  if (email) {
    parts.push(block("emailAddress", [createSendCode("emails")]))
    if (c.email) guides.push({ key: "sign-up/email", path: "Code only" })
  }

  if (phone) {
    parts.push(block("phoneNumber", [createSendCode("texts")]))
    if (c.phone) guides.push({ key: "sign-up/phone", path: "Code only" })
  }

  if (c.email || c.phone) parts.push("signinCode: " + choose(c.email, c.phone))
  if (c.email) guides.push({ key: "sign-in/email" })
  if (c.phone) guides.push({ key: "sign-in/phone" })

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
                : [])
            ]).replaceAll("\n", "\n  ")
          ]
        : [])
    ]

    parts.push(options.length > 0 ? block("password", options) : "password: true")

    guides.push(
      { key: "sign-up/password", path: contactPath },
      { key: "sign-in/password", path: contactPath }
    )

    if (c.login !== "none")
      guides.push({ key: "account/reset", path: c.login === "phone" ? "Phone" : "Email" })

    if (twoFactor) {
      const path = second.totp ? "Authenticator app" : second.email ? "Email" : "Text message"

      guides.push(
        { key: "account/two-factor", path: email ? path : path + " · confirm by text" },
        { key: "sign-in/two-factor", path }
      )
    }
  }

  if (c.passkey) {
    parts.push(c.allowPasskeyOnly ? block("passkey", ["allowPasskeyOnly: true"]) : "passkey: true")
    if (email || phone) guides.push({ key: "sign-up/passkey", path: contactPath })

    guides.push({ key: "sign-in/passkey" }, { key: "account/add-passkey", path: checkPath })

    if (c.allowPasskeyOnly) guides.push({ key: "account/passkey-only" }, { key: "account/recover" })
  }

  if (twoFactor || passkeyOnly) guides.push({ key: "account/recovery-codes", path: checkPath })

  if (oauth) {
    parts.push(
      "oauth: {\n" +
        selectedProviders
          .map((name) =>
            c.automaticLinking
              ? providers[name]
              : providers[name].replace("{\n", "{\n      automaticLinking: false,\n")
          )
          .join(",\n") +
        "\n  }"
    )

    guides.push(
      { key: "sign-in/oauth", path: providerNames[selectedProviders[0]] },
      { key: "account/connect", path: checkPath }
    )
  }

  if (c.username) {
    parts.push("username: true")
    guides.push({ key: "account/username" })
  }

  if (c.applicationActions) {
    parts.push('applicationActions: ["export_data"]')
    guides.push({ key: "account/application-actions", path: checkPath })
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
  if (c.accountSwitching) guides.push({ key: "sessions/account-switching" })

  if (d1) {
    parts.push('clientIPAddressHeader: "CF-Connecting-IP"')
    parts.push('clientIPCountryHeader: "CF-IPCountry"')
  }

  parts.push("setCookie")

  // What the database gets, and what an app that already has one can collide with.
  const tables = mongo
    ? [
        "user",
        "session",
        "verification",
        "passkey",
        "oauthAccount",
        "twoFactor",
        "recoveryCode",
        "rateLimit"
      ]
    : [
        "user",
        "session",
        "verification",
        ...(c.passkey ? ["passkey"] : []),
        ...(oauth ? ["oauth_account"] : []),
        ...(twoFactor ? ["two_factor"] : []),
        ...(twoFactor || passkeyOnly ? ["recovery_code"] : []),
        "rate_limit"
      ].map((name) => (plural ? name + "s" : name))

  const environment: EnvironmentVariable[] = [
    ...(pg && !existing
      ? [
          {
            name: "DATABASE_URL",
            value: neon ? "" : "postgresql://postgres:postgres@localhost:5432/auth",
            note: neon
              ? "The connection string from the Neon console. Use a development branch."
              : "The Postgres server from the next step."
          }
        ]
      : []),
    ...(mongo && !existing
      ? [
          {
            name: "MONGODB_URI",
            value: "mongodb://localhost:27017/auth?replicaSet=rs0",
            note: "The MongoDB server from the next step."
          }
        ]
      : []),
    ...selectedProviders.flatMap((name) => {
      const prefix = name.toUpperCase()

      return [
        { name: `${prefix}_CLIENT_ID`, value: "", note: `From ${providerNames[name]}.` },
        { name: `${prefix}_CLIENT_SECRET`, value: "", note: `From ${providerNames[name]}.` }
      ]
    }),
    ...(totp
      ? [
          {
            name: "TOTP_ENCRYPTION_KEY",
            value: "",
            note: "Encrypts the keys of authenticator apps. Keep it, or nobody can use theirs."
          }
        ]
      : [])
  ]

  const files: Record<string, string> = {}
  const fileInfo: Record<string, FileInfo> = {}

  function add(path: string, source: string, note: string, action: FileInfo["action"] = "create") {
    files[path] = source
    fileInfo[path] = { action, note }
  }

  const required = listWords([
    ...(email || phone ? ["`sendCode`"] : []),
    ...(oauth ? ["`getUser`"] : [])
  ])

  add(
    "src/lib/auth.ts",
    `import { createAuth } from "@auth-ts/auth"
${drizzle ? 'import { drizzleAdapter } from "@auth-ts/auth/adapters/drizzle"\n' : ""}import { setCookie } from "@tanstack/react-start/server"
import { ${drizzle ? "db" : "database"} } from "./database"

export const auth = createAuth({
  ${parts.join(",\n  ")}
})`,
    `Your server settings. ${required} ${required.includes(" and ") ? "are" : "is"} required. \`setCookie\` keeps people signed in while they use your app.`
  )

  add(
    "src/lib/auth-client.ts",
    `import { createAuthClient } from "@auth-ts/auth/client"
import type { auth } from "./auth"

${
  c.accountSwitching
    ? `let shownSessionId: string | undefined

// Each page calls this with the ID of the session it shows, or your root route for all of them. Without
// it, an old tab can change an account that another tab switched to.
export function setShownSessionId(sessionId: string | undefined) {
  shownSessionId = sessionId
}

export const authClient = createAuthClient<typeof auth>({
  getSessionId: () => shownSessionId
})`
    : "export const authClient = createAuthClient<typeof auth>()"
}`,
    "Your pages use this to send actions. It only imports the type of your server."
  )

  add(
    "src/routes/api/auth/$.ts",
    `import { createFileRoute } from "@tanstack/react-router"
import { auth } from "../../../lib/auth"

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      ANY: auth.handleRequest
    }
  }
})`,
    "The route for every action" + (oauth ? " and provider callback." : ".")
  )

  const customAdapter = `import { sqlAdapter } from "@auth-ts/auth/adapters/sql"
import { query, transaction } from "./adapter"

export const database = sqlAdapter(
  { query, transaction },
  { ${['dialect: "sqlite"', ...settings].join(", ")} }
)`

  if (existing && drizzle) {
    add(
      "src/lib/database.ts",
      `// Change the path to the file that has your Drizzle connection.
export { db } from "../db"`,
      "Uses the connection your app already has, with its settings. Skip this file if yours is already `src/lib/database.ts` and exports `db`.",
      "merge"
    )
  } else if (existing && mongo) {
    add(
      "src/lib/database.ts",
      `import { mongodbAdapter } from "@auth-ts/auth/adapters/mongodb"
// Change the path to the file that has your MongoClient.
import { client } from "../db"

export const database = mongodbAdapter(client${adapterOptions})`,
      "Uses the client your app already has, and the database it opens.",
      "merge"
    )
  } else
    add(
      "src/lib/database.ts",
      sqlite
        ? `import { drizzle } from "drizzle-orm/node-sqlite"

export const db = drizzle("auth.sqlite")`
        : pg
          ? `import { drizzle } from "drizzle-orm/${neon ? "neon-http" : "node-postgres"}"

export const db = drizzle(process.env.DATABASE_URL!)`
          : d1
            ? `import { env } from "cloudflare:workers"
import { drizzle } from "drizzle-orm/d1"

export const db = drizzle(env.DB)`
            : mongo
              ? `import { mongodbAdapter } from "@auth-ts/auth/adapters/mongodb"
import { MongoClient } from "mongodb"

const client = new MongoClient(process.env.MONGODB_URI!)
export const database = mongodbAdapter(client${adapterOptions})`
              : customAdapter,
      custom
        ? 'Write `src/lib/adapter.ts` yourself, and export `query` and `transaction` from it. For Postgres, set `dialect` to `"postgresql"`.'
        : "The connection to your database."
    )

  if (mongo) {
    add(
      "scripts/push.ts",
      `import { createCollections } from "@auth-ts/auth/adapters/mongodb"
${
  existing
    ? `// The same client as in src/lib/database.ts. Node needs the extension of the file.
import { client } from "../src/db/index.ts"`
    : `import { MongoClient } from "mongodb"

const client = new MongoClient(process.env.MONGODB_URI!)`
}

try {
  await createCollections(client${adapterOptions})
  console.log("The collections and indexes are ready.")
} finally {
  await client.close()
}`,
      "Creates the collections and indexes that are missing. It never changes or deletes any data." +
        (existing
          ? " It has to open the same database as your app. If Node can’t load the file of your client, make one here with the same connection string and options, such as `dbName`."
          : "")
    )
  } else if (drizzle && existing) {
    add(
      "drizzle.config.ts",
      `schema: [
  // Keep every path you already have here.
  "./src/db/schema.ts",
  "./src/lib/auth-schema.ts"
],`,
      "**Don’t replace this file.** Only change `schema`, so it lists your own schema and `auth-schema.ts`. Keep `out`, `dialect`, `dbCredentials` and everything else. If your own schema isn’t listed, the next migration deletes your tables.",
      "merge"
    )
  } else if (drizzle) {
    add(
      "drizzle.config.ts",
      `import { defineConfig } from "drizzle-kit"

export default defineConfig({
  dialect: "${pg ? "postgresql" : "sqlite"}",
  schema: "./src/lib/auth-schema.ts",
  out: "./migrations"${d1 ? "" : ",\n  dbCredentials: { url: " + (pg ? "process.env.DATABASE_URL!" : '"auth.sqlite"') + " }"}
})`,
      "Only for an app without a Drizzle config. If you have one, choose **An app with a database**, because replacing it can delete your tables."
    )
  }

  if (d1) {
    const bindings = [
      existing ? null : `DB: bindings.d1({ id: "${localDatabaseId}", name: "my-app" })`,
      ...environment.map(({ name }) => `${name}: bindings.secret()`)
    ].filter((binding) => binding !== null)

    if (existing) {
      if (bindings.length > 0)
        add(
          "cloudflare.config.ts",
          `env: {
  // Keep every binding you already have here.
  ${bindings.join(",\n  ")}
},`,
          "Add these secrets next to your other bindings. Keep your `nodejs_compat` flag, which auth.ts needs.",
          "merge"
        )
    } else {
      add(
        "cloudflare.config.ts",
        `import { bindings, defineConfig } from "cf/config"

export default defineConfig({
  worker: {
    name: "my-app",
    entrypoint: "@tanstack/react-start/server-entry",
    compatibilityDate: "2026-12-16",
    compatibilityFlags: ["nodejs_compat"],
    env: {
      // This ID is only for your computer. Use the one from Cloudflare when you deploy.
      ${bindings.join(",\n      ")}
    }
  }
})`,
        "Your Worker, with the database as `DB`" +
          (environment.length > 0 ? " and the names of its secrets." : ".")
      )

      add(
        "vite.config.ts",
        `import { cloudflare } from "@cloudflare/vite-plugin"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [cloudflare({ viteEnvironment: { name: "ssr" } }), tanstackStart(), viteReact()]
})`,
        "Replaces the one of a new app, to run it like a Worker."
      )
    }
  }

  const compilerChanges = [
    ...(d1 ? ['"include": ["**/*.ts", "**/*.tsx", ".cloudflare/types"]'] : []),
    ...(c.passkey ? [`"compilerOptions": {\n  "lib": ["ESNext", "DOM", "DOM.Iterable"]\n}`] : [])
  ]

  if (compilerChanges.length > 0)
    add(
      "tsconfig.json",
      compilerChanges.join(",\n"),
      "Keep your other settings. " +
        listWords([
          ...(d1
            ? ["`.cloudflare/types` has the types of your bindings, which `pnpm dev` writes."]
            : []),
          ...(c.passkey ? ["`ESNext` has the types of `toBase64`, for passkeys."] : [])
        ]).replace(" and `ESNext`", " `ESNext`"),
      "merge"
    )

  const pages = createPages({
    email,
    phone,
    emailCode: c.email,
    phoneCode: c.phone,
    password: c.password,
    username: c.username,
    passkey: c.passkey,
    providers: selectedProviders,
    twoFactor: twoFactor ? second : null,
    allowSignup: c.allowSignup,
    accountSwitching: c.accountSwitching
  })

  const pageNotes: Record<string, string> = {
    "src/lib/run-action.ts": "Shows a message when an action or the request itself fails.",
    "src/lib/field-form.tsx": "A form with one field, for the pages below.",
    "src/lib/session.ts": "Returns the session, or sends visitors without one to sign in.",
    "src/lib/identity-check.tsx":
      "Asks people to confirm it’s them, with a code" + (oauth ? " or a provider." : "."),
    "src/lib/webauthn.ts": "Opens the passkey prompts of the browser.",
    "src/routes/sign-up.tsx": "Creates an account.",
    "src/routes/sign-in.tsx": "Has each way to sign in that you chose.",
    "src/routes/account.tsx": "Shows who is signed in, and signs them out.",
    "src/routes/add-passkey.tsx": "Adds a passkey to an account.",
    "src/routes/set-up-two-factor.tsx": "Turns on two-step verification for an account.",
    "src/routes/verify-two-factor.tsx": "Asks for the second step after a password."
  }

  for (const [path, source] of Object.entries(pages)) add(path, source, pageNotes[path])

  const hasEnvironmentFile = environment.length > 0

  if (hasEnvironmentFile)
    add(
      ".env",
      environment.map(({ name, value }) => `${name}=${value}`).join("\n"),
      existing
        ? "Add the lines that are missing, and keep the values you have. Never commit this file."
        : "Fill in the empty ones. Never commit this file.",
      existing ? "merge" : "create"
    )

  const ignored = [
    ...(hasEnvironmentFile ? [".env"] : []),
    ...(sqlite && !existing ? ["auth.sqlite*"] : []),
    ...(d1 ? [".cloudflare", ".wrangler"] : [])
  ]

  if (ignored.length > 0)
    add(
      ".gitignore",
      ignored.join("\n"),
      "Add the lines that are missing. " +
        (sqlite && !existing
          ? "`auth.sqlite` holds your users’ data."
          : hasEnvironmentFile
            ? "`.env` holds your secrets."
            : "`.cloudflare` has your local database."),
      "merge"
    )

  const conflicts = mongo
    ? `The collections are ${listCode(tables)}, for every option. If your database has one of these already, stop. Their names can’t change, so [give auth.ts another database](/docs/database#how-records-are-stored).`
    : `The tables are ${listCode(tables)}. If your database has one of these already, stop. ${plural ? "Turn off **Plural table names**" : "Turn on **Plural table names**"}, or use a separate database. Never let auth.ts share a table that isn’t its own.`

  const steps = createSteps()
  const notes = createNotes()

  function createSteps(): SetupStep[] {
    const packages = [
      "@auth-ts/auth",
      ...(mongo && !existing ? ["mongodb"] : []),
      ...(drizzle && !existing ? ["drizzle-orm@1.0.0-rc.6"] : []),
      ...(neon && !existing ? ["@neondatabase/serverless"] : []),
      ...(pg && !neon && !existing ? ["pg"] : [])
    ]

    const developerPackages = existing
      ? []
      : [
          ...(drizzle ? ["drizzle-kit@1.0.0-rc.6"] : []),
          ...(pg && !neon ? ["@types/pg"] : []),
          ...(d1 ? ["cf", "@cloudflare/vite-plugin"] : [])
        ]

    const prerequisites =
      // The types of `toBase64`, and of a `Uint8Array` with an `ArrayBuffer`, for webauthn.ts.
      `You need Node.js 24.6 or newer, pnpm and TypeScript ${c.passkey ? "6.0" : "5.4"} or newer` +
      (c.database === "Postgres" && !existing
        ? ", and Docker or a Postgres server."
        : mongo
          ? `, and ${existing ? "" : "Docker or "}MongoDB 7 or newer as a replica set.`
          : neon && !existing
            ? ", and a Neon project."
            : ".")

    const install: SetupStep = {
      id: "install",
      title: existing ? "Install auth.ts" : "Create an app and install auth.ts",
      text: [
        prerequisites,
        ...(existing
          ? [
              conflicts,
              "Commit your app first, so you can see and undo every change. These files are for TanStack Start. [Other frameworks](/docs/installation#can-i-use-another-framework) need their own route and pages.",
              ...(drizzle
                ? [
                    "Keep your version of Drizzle. Both 0.45 and 1.0 work. If your database has no Drizzle config yet, take `drizzle.config.ts` and the packages from **A new app**." +
                      (d1
                        ? ""
                        : " Change its `dbCredentials` to the database that your app opens, or the tables end up in another one.") +
                      " Never run `drizzle-kit push`. It would delete the tables that your schema doesn’t have."
                  ]
                : mongo
                  ? ["Keep your `mongodb` driver if it’s version 7.9 or newer."]
                  : [])
            ]
          : ["Skip the first command if you already have a TanStack Start app without a database."])
      ],
      commands: [
        ...(existing
          ? []
          : [
              {
                title: "Create a TanStack Start app",
                code: "pnpm dlx @tanstack/cli create my-app --blank --package-manager pnpm\ncd my-app"
              }
            ]),
        {
          title: "Install the packages",
          code:
            "pnpm add " +
            packages.join(" ") +
            (developerPackages.length > 0
              ? "\npnpm add -D " +
                (d1 ? "--allow-build=workerd " : "") +
                developerPackages.join(" ")
              : "")
        }
      ]
    }

    const merged = Object.keys(files).filter((path) => fileInfo[path].action === "merge")

    const copy: SetupStep = {
      id: "files",
      title: "Copy the files",
      text: [
        (existing
          ? "Create the new files at the paths shown. If you already have a page at one of them, add what you need to yours. "
          : "Save each file at the path shown in your app. ") +
          (merged.length > 0 ? `Don’t replace ${listCode(merged)}. Only add what’s shown.` : ""),
        "When you change your choices later, start again here. The pages change too, so copy every file that is new or different, and add the new environment variables. If you edited a page, add the new parts to yours."
      ],
      commands: []
    }

    const environmentStep: SetupStep[] = hasEnvironmentFile
      ? [
          {
            id: "environment",
            title: "Set the environment variables",
            text: [
              "Put these in `.env`, which only your server reads. Don’t start a name with `VITE_`, because that sends the value to the browser." +
                (d1 ? " `cloudflare.config.ts` has the same names as secrets." : "")
            ],
            list: [
              ...environment.map(({ name, note }) => `\`${name}\`: ${note}`),
              ...selectedProviders.map((name) =>
                name === "google"
                  ? `Create the Google client in the [Google Cloud console](https://console.cloud.google.com/auth/clients), with \`${origin}${callbackPath(name)}\` as an authorized redirect URI.`
                  : `Create the GitHub app in your [GitHub settings](https://github.com/settings/developers), with \`${origin}${callbackPath(name)}\` as the callback URL.`
              )
            ],
            commands: totp
              ? [{ title: "Make a value for TOTP_ENCRYPTION_KEY", code: "openssl rand -base64 32" }]
              : []
          }
        ]
      : []

    return [
      install,
      copy,
      ...environmentStep,
      createDatabaseStep(),
      {
        id: "start",
        title: "Start your app",
        text: [
          `Open ${origin}.` +
            (email || phone ? " Codes are printed in this terminal, so keep it open." : "")
        ],
        commands: [{ title: "Start the development server", code: "pnpm dev" }]
      },
      createSignInStep(),
      createProductionStep()
    ]
  }

  function createDatabaseStep(): SetupStep {
    if (mongo)
      return {
        id: "database",
        title: "Create the collections",
        text: [
          "MongoDB has no schema or migrations here. The script only adds what’s missing, for every option, so you don’t need it again when you turn a sign-in method on or off. Run it when you update `@auth-ts/auth`" +
            (id === null ? "." : ", or change the IDs in both files.")
        ],
        commands: [
          ...(existing
            ? []
            : [
                {
                  title: "Start MongoDB on your computer",
                  code: "docker run --name auth-mongodb --detach --publish 127.0.0.1:27017:27017 mongo:8 --replSet rs0",
                  note: "For Atlas or another server, skip this and the next command. Put its connection string in `.env`, with the name of your database before the `?`."
                },
                {
                  title: "Make it a replica set",
                  code: `docker exec auth-mongodb mongosh --quiet --eval 'rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "localhost:27017" }] })'`,
                  note: "Transactions need this. It prints `{ ok: 1 }`. If it can’t connect, wait a few seconds and run it again."
                }
              ]),
          {
            title: "Create the collections and indexes",
            // The connection of an existing app can also come from somewhere else.
            code: `node --env-file${existing ? "-if-exists" : ""}=.env scripts/push.ts`,
            note: "It worked if it prints `The collections and indexes are ready.` If it fails, fix that first. Without the indexes, two accounts can get the same email address."
          }
        ]
      }

    if (custom)
      return {
        id: "database",
        title: "Create the tables",
        text: [
          "This writes every table as SQL to a new file. It never replaces a file, and doesn’t compare it with your database. When you change a method later, [add only what’s new](/docs/database#without-drizzle) to a migration of your own."
        ],
        commands: [
          {
            title: "Write the tables as SQL",
            code: "pnpm exec auth-ts generate --sql --output migrations/0001_auth.sql",
            note: "If you already have a file with this number, choose the next one."
          },
          {
            title: "Read the SQL before you apply it",
            code: "cat migrations/0001_auth.sql",
            note: `**Stop here and check it.** It should only create ${listCode(tables)} and their indexes. Then apply it with the migration tool you already use.`
          }
        ]
      }

    return {
      id: "database",
      title: "Create the tables",
      text: [
        ...(existing
          ? [
              "Check `schema` in your Drizzle config once more. drizzle-kit compares it with your last migration, and deletes every table that it doesn’t find there."
            ]
          : []),
        "Run these one at a time. Only the last one changes your database."
      ],
      commands: [
        ...(c.database === "Postgres" && !existing
          ? [
              {
                title: "Start Postgres on your computer",
                code: "docker run --name auth-postgres --detach --publish 127.0.0.1:5432:5432 --env POSTGRES_PASSWORD=postgres --env POSTGRES_DB=auth postgres:18",
                note: "Skip this if you have a server, and put its connection string in `.env`."
              }
            ]
          : []),
        {
          title: "Write the Drizzle schema",
          code: "pnpm exec auth-ts generate",
          note: existing
            ? "This writes `src/lib/auth-schema.ts`, and doesn’t touch your own schema. It says that no previous schema was compared, which is expected the first time."
            : "It should print `Wrote src/lib/auth-schema.ts`."
        },
        {
          title: "Create a migration",
          code: "pnpm exec drizzle-kit generate --name auth",
          note: existing
            ? "It prints the path of the new file. If it asks whether a table is new or was renamed from one of yours, press Ctrl+C. Your own schema is missing from `schema`, and every answer would lose a table."
            : "This only writes a file, and prints its path. It shouldn’t ask anything the first time."
        },
        {
          title: "Read the SQL before you apply it",
          code: existing ? `cat ${printedPath}` : "cat migrations/*_auth/migration.sql",
          note:
            (existing
              ? "Use the path that the last command printed, because you can have several migrations. "
              : "") +
            `**Stop here and check it.** It should only create ${listCode(tables)} and their indexes` +
            (existing
              ? ", or add to them. If it has `DROP`, `DELETE FROM`, `RENAME` or changes one of your own tables, don’t apply it. Delete the new migration, fix `schema` and create it again. `ON DELETE CASCADE` is fine, because the new tables refer to `" +
                tables[0] +
                "`."
              : ". If it has `DROP` or another table, this isn’t a new app. Don’t apply it. When you repeat these steps later, read the file that the last command printed instead.")
        },
        d1
          ? {
              title: "Apply it to the database on your computer",
              code: `pnpm exec cf d1 migrations apply ${existing ? "your-local-database-id" : localDatabaseId} --local --dir migrations --pattern 'migrations/*/migration.sql'`,
              note: existing
                ? "Apply it the way you apply your other migrations. With `cf`, use the ID from your `cloudflare.config.ts`. On Drizzle 0.45, leave out `--dir` and `--pattern`."
                : "It worked if the migration has a ✅. `--local` never reaches Cloudflare. The ID is the one in `cloudflare.config.ts`, so your app opens the same database."
            }
          : {
              title: "Apply it",
              code: "pnpm exec drizzle-kit migrate",
              note:
                "It worked if it says `migrations applied successfully`." +
                (existing ? " Your own rows are still there." : "")
            }
      ],
      list: [
        "**To change methods later,** start again at **Copy the files**, and then repeat these steps. [What each option adds](/docs/database#add-a-method-later)",
        "**To change the database later,** rename the `migrations` folder first. Migrations for SQLite don’t work on Postgres, and the other way around. Your users stay in the old database.",
        "**`auth-ts generate`** only compares your settings with the last `auth-schema.ts`. It stops if they would remove something like passwords. It never reads your database, so keep the file and your migrations in Git.",
        "**If drizzle-kit asks** whether a column or table is new or renamed, choose **create** for the ones of auth.ts. If it offers to rename a table of yours, cancel.",
        "**A `DROP` is only right** if you removed an option on purpose and no longer need its data. [Before you remove one](/docs/database#what-generate-protects)"
      ]
    }
  }

  function createSignInStep(): SetupStep {
    const providerList = listWords(
      selectedProviders.map((name) => providerNames[name]),
      "or"
    )

    const text: string[] = []
    const list: string[] = []

    // Sign-up only saves one contact. If the second step can only use one of them, it has to be that one.
    const oneContact = twoFactor && !second.totp && email && phone && second.email !== second.phone
    const byEmail = email && !(oneContact && second.phone)
    const byPhone = phone && !(oneContact && second.email)

    const contact = listWords(
      [...(byEmail ? ["email address"] : []), ...(byPhone ? ["phone number"] : [])],
      "or"
    )

    const signupCode =
      byEmail && byPhone ? "8 digits by email, or 6 by text" : byEmail ? "8 digits" : "6 digits"

    if (!c.allowSignup) {
      text.push(
        "**Sign-up is closed in this setup,** so you need an account first. To make one, turn on **Allow sign-up** here, go through these steps once, then turn it off and copy `auth.ts` and `sign-in.tsx` again." +
          (email || phone ? " Delete `sign-up.tsx` then." : "") +
          " Do this on your computer, before anyone else can open your app."
      )

      const needs = [
        ...(c.email || (c.password && email) ? ["an email address"] : []),
        ...(c.phone || (c.password && phone) ? ["a phone number"] : [])
      ]

      if (needs.length > 0 || oauth)
        text.push(
          "If you already have a test account, it needs one of these: " +
            [
              ...(needs.length > 0
                ? [listWords(needs, "or") + (c.password ? " with a password" : "")]
                : []),
              ...(c.password && (c.email || c.phone) ? ["a contact for codes"] : []),
              ...(oauth ? [`a connected ${providerList} account`] : []),
              ...(oauth && c.automaticLinking
                ? [`the same verified email address as your ${providerList} account`]
                : [])
            ].join("; ") +
            "."
        )
    } else if (signupPage) {
      list.push(
        `Open ${origin}/sign-up and enter ${byEmail ? "an" : "a"} ${contact}` +
          (oneContact ? ", because the second step needs one." : "."),
        `Copy the code from the terminal. Sign-up codes have ${signupCode}.` +
          (c.password ? " Then choose a password with at least 10 characters." : ""),
        "You should land on `/account`, which shows who is signed in."
      )
    } else {
      const callbacks = listWords(
        selectedProviders.map(
          (name, index) =>
            `${providerNames[name]} ${index === 0 ? "sends you " : ""}to \`${callbackPath(name)}\``
        )
      )

      list.push(
        `Open ${origin}/sign-in and continue with ${providerList}. The first time creates your account.`,
        `${callbacks}. That finishes the sign-in, and you should land on \`/account\`. If something goes wrong, you’re back on \`/sign-in\` with [an error](/docs/sign-in/oauth#if-something-goes-wrong).`
      )
    }

    const providers = selectedProviders.map((name) => providerNames[name])

    const ways = [
      ...(c.email && byEmail ? ["a code by email, which has 8 letters and digits"] : []),
      ...(c.phone && byPhone ? ["a code by text, which has 6 digits"] : []),
      ...(c.password ? ["your password"] : []),
      ...providers
    ]

    // A provider can have another email address than this account, and would then make a new one, which
    // has no password to add a second step to.
    const waysBack = twoFactor && signupPage ? ways.filter((way) => !providers.includes(way)) : ways

    if (c.allowSignup) {
      list.push(
        "Reload the page. If you’re still signed in, the session is saved in your database.",
        `Sign out, then sign in again at \`/sign-in\` with ${listWords(waysBack, "or")}.` +
          (c.phone && byPhone
            ? " A number only gets one text in 30 seconds. If you see `rate_limited`, wait and try again."
            : "")
      )
    } else
      list.push(
        `Open ${origin}/sign-in and sign in with ${listWords(ways, "or")}. You should land on \`/account\`.`,
        "Reload the page. If you’re still signed in, the session is saved in your database."
      )

    const check = listWords(
      [
        ...(email ? ["by email"] : []),
        ...(phone ? ["by text"] : []),
        ...(oauth ? [`with ${providerList}`] : [])
      ],
      "or"
    )

    if (c.passkey)
      list.push(
        `**Passkey:** people need an account before they can add one. On \`/account\`, choose **Add a passkey** and confirm it’s you ${check}. Sign out, then choose **Sign in with a passkey**. This needs a device with a screen lock, and \`localhost\` or HTTPS.` +
          (twoFactor ? " Do this before you turn on two-step verification." : "")
      )

    if (twoFactor)
      list.push(
        `**Second step:** on \`/account\`, choose **Set it up** and confirm it’s you ${check}. Then add ${listWords(
          [
            ...(second.totp ? ["an authenticator app"] : []),
            ...(second.email ? ["codes by email"] : []),
            ...(second.phone ? ["codes by text"] : [])
          ],
          "or"
        )}, and save the recovery codes. Sign out and sign in with your password. It now asks for the second step.${
          ways.length > 1 ? " Your other ways to sign in don’t." : ""
        } Only an account with a password${oneContact ? ` and ${byEmail ? "an" : "a"} ${contact}` : ""} can do this.`
      )

    return { id: "sign-in", title: "Sign in for the first time", text, commands: [], list }
  }

  function createProductionStep(): SetupStep {
    const remote = d1 && !existing

    return {
      id: "production",
      title: "Before you deploy",
      text: [
        "Go through the [production checklist](/docs/production/checklist)." +
          (remote ? " These commands use your Cloudflare account, unlike the ones above." : "")
      ],
      commands: remote
        ? [
            {
              title: "Create the database on Cloudflare",
              code: "pnpm exec cf d1 create --name my-app",
              note: "Put the ID it returns in `cloudflare.config.ts`. Your computer then also uses a new, empty database, so apply your migrations there again."
            },
            {
              title: "Apply your migrations to it",
              code: "pnpm exec cf d1 migrations apply your-database-id --dir migrations --pattern 'migrations/*/migration.sql'",
              note: "Without `--local`, this changes the deployed database. Use the ID from the last command."
            }
          ]
        : [],
      list: [
        ...(email || phone
          ? [
              `**Development only:** \`sendCode\` prints the codes. [Send real ${listWords([...(email ? ["emails"] : []), ...(phone ? ["texts"] : [])])}](/docs/production/delivery) instead.`
            ]
          : []),
        ...(hasEnvironmentFile
          ? [
              `**Secrets:** set ${listCode(environment.map(({ name }) => name))} on your server, with other values than on your computer.` +
                (d1 ? " On Cloudflare, they’re the secrets of your Worker." : "")
            ]
          : []),
        ...(oauth
          ? [
              `**${listWords(selectedProviders.map((name) => providerNames[name]))}:** add ${listCode(selectedProviders.map(callbackPath))} on your own domain.`
            ]
          : []),
        ...(c.passkey
          ? ["**Passkeys** only work on the domain they were made on, so test them there again."]
          : []),
        ...(sqlite
          ? ["**SQLite** needs a server that keeps its files, and one that you back up."]
          : []),
        ...(mongo
          ? [
              "**MongoDB:** run `scripts/push.ts` with the deployed database first. This setup is for a server that keeps running. On Cloudflare Workers, start from [the Workers example](https://github.com/auth-ts/auth-ts/tree/main/examples/tanstack-start-mongodb)."
            ]
          : []),
        "**Your site’s address:** [check the headers of your proxy](/docs/production/proxy), and [delete expired data](/docs/production/cleanup) every night."
      ]
    }
  }

  // What someone should know about a choice, apart from the steps.
  function createNotes(): string[] {
    return [
      ...(custom
        ? [
            "For a database without SQL, write [your own adapter](/docs/database#without-sql) and export it as `database` instead."
          ]
        : []),
      ...(c.username
        ? [
            "People can [choose a username](/docs/account/username) after sign-up. " +
              (c.password
                ? c.login === "none"
                  ? "They can also use it for password sign-in."
                  : "They can also use it for password sign-in and [password reset](/docs/account/reset#reset-by-username)."
                : "Enable Password to accept a username at sign-in.")
          ]
        : []),
      ...(twoFactor
        ? [
            "[Two-step verification](/docs/account/two-factor) only protects passwords. " +
              (mongo
                ? "Before you remove it later, check that no user has `twoFactorEnabled: true`."
                : "Read [how to stop using it](/docs/database#stop-using-two-step-verification) before you remove it later.")
          ]
        : []),
      ...(passkeyOnly
        ? [
            "People can [allow only passkeys](/docs/account/passkey-only) after they save [recovery codes](/docs/account/recovery-codes). " +
              (mongo
                ? "Before you remove it later, check that no user has `passkeyOnly: true`."
                : "Read [how to stop allowing it](/docs/database#stop-allowing-passkey-only-accounts) before you remove it later.")
          ]
        : []),
      ...(c.ids !== initial.ids && id !== null
        ? [
            "Choose the [IDs](/docs/database#ids) before you have users, because their type can’t change later. Each table can also have its own."
          ]
        : []),
      ...(!c.allowSignup
        ? ["You can also [choose who can sign up](/docs/sign-up/restrict) instead of nobody."]
        : []),
      ...(c.session !== "7 days"
        ? [
            `Sessions end after ${c.session} without use. [Change how often they are extended](/docs/sessions#change-how-long-sessions-last).`
          ]
        : []),
      ...(c.accountSwitching
        ? [
            "People can stay signed in to five accounts in one browser. [Build the account switcher](/docs/sessions/account-switching), then [call `setShownSessionId` in your root route](/docs/sessions/account-switching#other-tabs), so an old tab can’t change the wrong account."
          ]
        : []),
      ...(c.applicationActions
        ? [
            "Replace `export_data` with the names of [your actions that need an identity check](/docs/account/application-actions)."
          ]
        : []),
      ...(c.password
        ? [
            c.login === "none"
              ? "Nobody can reset a forgotten password. [Choose who gets reset codes](/docs/sign-in/password#choose-who-gets-reset-codes)."
              : "[Build the password reset pages](/docs/account/reset). The codes go to the contacts you chose."
          ]
        : []),
      ...(oauth && !c.automaticLinking
        ? [
            "If the email address already has an account, people sign in to it first and then [connect the provider](/docs/account/connect). [Choose this for each provider](/docs/sign-in/oauth#dont-connect-accounts-automatically)."
          ]
        : [])
    ]
  }

  return {
    files,
    fileInfo,
    steps,
    notes,
    tables,
    environment,
    guides: c.allowSignup ? guides : guides.filter(({ key }) => !key.startsWith("sign-up/")),
    // The section of the database guide.
    databaseSection: custom
      ? "without-drizzle"
      : mongo
        ? "mongodb"
        : existing
          ? "add-it-to-an-existing-app"
          : "generate-your-schema",
    valid,
    secondStepMissing
  }
}

export type Setup = ReturnType<typeof configure>
