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
export const databases = ["SQLite", "Postgres", "Cloudflare D1", "Custom adapter"] as const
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
  login: "email" | "phone" | "both"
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
  login: "email"
}

function block(key: string, lines: string[]) {
  return key + ": {\n" + lines.map((l) => "    " + l).join(",\n") + "\n  }"
}

const sender = (name: string) =>
  name + ": async (to, code) => {\n      console.log(to, code)\n    }"

function hardenProviderFetch(provider: string) {
  if (provider.includes('redirect: "error"')) return provider

  return provider
    .replace(
      "headers: { Authorization: `Bearer ${accessToken}` }\n        })",
      'headers: { Authorization: `Bearer ${accessToken}` },\n          redirect: "error",\n          signal: AbortSignal.timeout(10_000)\n        })'
    )
    .replaceAll(
      ", { headers })",
      ', {\n            headers,\n            redirect: "error",\n            signal: AbortSignal.timeout(10_000)\n          })'
    )
}

export function configure(c: Config) {
  const sqlite = c.database === "SQLite"
  const pg = c.database === "Postgres"
  const d1 = c.database === "Cloudflare D1"
  const custom = c.database === "Custom adapter"
  const oauth = c.google || c.github
  const email = c.email || (c.password && c.login !== "phone")
  const phone = c.phone || (c.password && c.login !== "email")

  // Texts need phoneNumber, and emails need emailAddress.
  const second = {
    totp: c.twoFactorMethods.totp,
    email: email && c.twoFactorMethods.email,
    phone: phone && c.twoFactorMethods.phone
  }

  const secondStepMissing =
    c.password && c.twoFactor && !second.totp && !second.email && !second.phone

  const parts = [custom ? "database: authDatabase" : "database: { db }"]
  const guides: FlowKey[] = []

  if (email) {
    parts.push(
      block(
        "emailAddress",
        [
          "sendSignupEmailAddressVerificationCodeEmail",
          "sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail",
          "sendIdentityVerificationEmailCode"
        ].map(sender)
      )
    )

    guides.push("sign-up/email")
  }

  if (phone) {
    parts.push(
      block(
        "phoneNumber",
        [
          "sendSignupPhoneNumberVerificationCode",
          "sendPhoneNumberUpdateNewPhoneNumberVerificationCode",
          "sendIdentityVerificationPhoneCode"
        ].map(sender)
      )
    )

    guides.push("sign-up/phone")
  }

  if (c.email || c.phone)
    parts.push(
      block("signinCode", [
        ...(c.email ? [sender("sendSigninEmailCode")] : []),
        ...(c.phone ? [sender("sendSigninPhoneCode")] : [])
      ])
    )
  if (c.email) guides.push("sign-in/email")
  if (c.phone) guides.push("sign-in/phone")

  if (c.password) {
    parts.push(
      block("password", [
        ...(c.login !== "phone" ? [sender("sendPasswordResetEmailCodeEmail")] : []),
        ...(c.login !== "email" ? [sender("sendPasswordResetPhoneCode")] : []),
        ...(c.twoFactor
          ? [
              block("twoFactor", [
                ...(second.email ? [sender("sendTwoFactorEmailCode")] : []),
                ...(second.phone ? [sender("sendTwoFactorPhoneCode")] : []),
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
      ])
    )

    guides.push("sign-up/password", "sign-in/password", "account/reset")
    if (c.twoFactor) guides.push("account/two-factor", "sign-in/two-factor")
  }

  if (c.passkey) {
    parts.push(c.allowPasskeyOnly ? block("passkey", ["allowPasskeyOnly: true"]) : "passkey: {}")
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
          .map(hardenProviderFetch)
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
    parts.push("username: {}")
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
        : `import { createAuthDatabase } from "@auth-ts/auth"
import { query, transaction } from "./adapter"

export const authDatabase = createAuthDatabase({
  dialect: "sqlite",
  query,
  transaction
})`

  const install =
    "pnpm add @auth-ts/auth" +
    (custom
      ? ""
      : " drizzle-orm@1.0.0-rc.6" +
        (pg ? " @neondatabase/serverless" : "") +
        "\npnpm add -D drizzle-kit@1.0.0-rc.6")

  const migrate = custom
    ? "pnpm exec auth-ts generate --sql --output migrations/0001_auth.sql"
    : "pnpm exec auth-ts generate\npnpm exec drizzle-kit generate\n" +
      (d1
        ? "pnpm exec cf d1 migrations apply <DATABASE_ID> --local --dir migrations --pattern 'migrations/*/migration.sql'"
        : "pnpm exec drizzle-kit migrate")

  const files: Record<string, string> = {
    "src/lib/auth.ts": `import { createAuth } from "@auth-ts/auth"
import { setCookie } from "@tanstack/react-start/server"
import { ${custom ? "authDatabase" : "db"} } from "./database"

export const auth = createAuth({
  ${parts.join(",\n  ")}
})`,
    "src/lib/auth-client.ts": `import { createAuthClient } from "@auth-ts/auth/client"
import type { auth } from "./auth"

${
  c.accountSwitching
    ? `let shownAuthSessionId: string | undefined

// Call this in your root route with the ID of the session the page shows. Without it, an old tab can
// change an account that another tab switched to.
export function setShownAuthSessionId(authSessionId: string | undefined) {
  shownAuthSessionId = authSessionId
}

export const authClient = createAuthClient<typeof auth>({
  getAuthSessionId: () => shownAuthSessionId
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

  if (!custom)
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
    migrate,
    valid: (email || phone || oauth) && !secondStepMissing,
    secondStepMissing,
    delivery: email || phone,
    totp: c.password && c.twoFactor && second.totp
  }
}
