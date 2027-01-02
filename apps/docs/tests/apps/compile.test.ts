import { resolve } from "node:path"
import { expect, test } from "vitest"
import { type Config, configure, initial } from "../../src/lib/config"
import { createStarterApp, getCommand } from "./helpers/app"

const steps = { totp: true, email: true, phone: true }

// Each one is a whole app, with the real packages and every file the configurator shows.
const setups: Record<string, Partial<Config>> = {
  default: {},
  "texts on Postgres": { email: false, phone: true, database: "Postgres" },
  "only providers on Neon": { email: false, google: true, github: true, database: "Neon Postgres" },
  "passwords without a reset": { email: false, password: true, login: "none" },
  "passwords by phone with a second step by text": {
    email: false,
    password: true,
    login: "phone",
    twoFactor: true,
    twoFactorMethods: { totp: false, email: false, phone: true }
  },
  "passwords with an authenticator app, when sign-up is closed": {
    password: true,
    twoFactor: true,
    username: true,
    allowSignup: false
  },
  "a provider and passkeys": { email: false, github: true, passkey: true },
  "everything on D1": {
    phone: true,
    password: true,
    login: "both",
    passkey: true,
    allowPasskeyOnly: true,
    google: true,
    github: true,
    username: true,
    twoFactor: true,
    twoFactorMethods: steps,
    accountSwitching: true,
    applicationActions: true,
    database: "Cloudflare D1",
    ids: "Integers"
  },
  "everything on MongoDB": {
    phone: true,
    password: true,
    login: "both",
    passkey: true,
    google: true,
    twoFactor: true,
    twoFactorMethods: steps,
    database: "MongoDB",
    ids: "Your own function"
  }
}

test.for(Object.entries(setups))("%s compiles and builds", async ([, choices]) => {
  const setup = configure({ ...initial, ...choices })
  const app = createStarterApp({ DATABASE_URL: "postgresql://localhost/app" })
  app.install(getCommand(setup, "Install the packages"))
  app.copy(setup)

  // This also writes the types of the routes and bindings.
  await app.runAll(["pnpm exec vite build"])
  const { code, output } = await app.run("pnpm exec tsc --noEmit")
  expect(output).toBe("")
  expect(code).toBe(0)
  const strict = await app.run("pnpm exec tsc --noEmit --exactOptionalPropertyTypes")
  expect(strict.output).toBe("")

  const sources = Object.keys(setup.files).filter((path) => /\.tsx?$/.test(path))
  const oxfmt = resolve("../../node_modules/.bin/oxfmt")
  const config = resolve("../../.oxfmtrc.json")
  const style = await app.run(`"${oxfmt}" -c "${config}" --check ${sources.join(" ")}`)
  expect(style.code, style.output).toBe(0)

  // The browser gets none of the server code.
  const client = setup.files["cloudflare.config.ts"]
    ? ".cloudflare/output/v1/workers/default/assets"
    : "dist/client"

  const { output: leaks } = await app.run(
    `grep -rlE 'drizzleAdapter|CLIENT_SECRET|sendCode' ${client}`
  )

  expect(leaks).toBe("")
})
