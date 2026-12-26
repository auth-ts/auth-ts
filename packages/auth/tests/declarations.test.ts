import { spawnSync } from "node:child_process"
import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { join, normalize, resolve } from "node:path"
import { build } from "tsdown"
import {
  isCallExpression,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isVariableStatement
} from "typescript/ast"
import { API } from "typescript/sync"
import { expect, test } from "vitest"
import { createParityCalls } from "./helpers/client_parity"

const root = resolve(import.meta.dirname, "..")

// Builds the package and runs TypeScript six times, which took over 30 seconds on GitHub.
test("consumers can emit compact declarations from the published entry points", async () => {
  const dir = await mkdtemp(join(root, ".declarations-"))

  try {
    // Expose only dist and the package metadata consumers receive. No src fallback.
    const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8"))
    const pkg = join(dir, "node_modules", manifest.name)
    await mkdir(pkg, { recursive: true })

    await writeFile(
      join(pkg, "package.json"),
      JSON.stringify({
        name: manifest.name,
        type: manifest.type,
        exports: manifest.publishConfig.exports
      })
    )

    await build({ cwd: root, outDir: join(pkg, "dist"), logLevel: "silent" })

    await writeFile(join(dir, "package.json"), '{"type":"module"}')

    await writeFile(
      join(dir, "auth.ts"),
      `
import {
  createAuth,
  type AccountDeletedInfo,
  type Auth,
  type AuthDatabase,
  type JWKS,
  type CookieOptions,
  type CookiesOptions,
  type DeviceSession,
  type OAuthProvider,
  type PasswordValidationInfo,
  type SessionJWTOptions,
  type SessionOptions,
  type SigninCompletedInfo,
  type SigninInfo,
  type SignupCompletedInfo,
  type SignupInfo,
  type TwoFactorMethod,
  type ValidatePassword,
  type ValidatedSession
} from "@auth-ts/auth"

declare const database: AuthDatabase
const send = async () => {}

export const isInvited = async ({ emailAddress }: SignupInfo) => emailAddress !== null
export const isActive = async ({ userId, request }: SigninInfo) => userId !== request.url
export const onSignup = ({ userId }: SignupCompletedInfo) => void userId
export const onSignin = async ({ sessionId, clientIPAddress }: SigninCompletedInfo) => {}
export const onAccountDeleted = async ({ userId }: AccountDeletedInfo) => {}

export const jwt: SessionJWTOptions = { algorithm: "ES256", key: ["a", "b"] }

export const session: SessionOptions = {
  expiresIn: 60 * 60 * 24 * 30,
  updateAge: 60 * 60 * 24,
  maxAge: 60 * 60 * 24 * 90,
  accountSwitching: true
}

export const validatePassword: ValidatePassword = ({ password, emailAddress }: PasswordValidationInfo) =>
  emailAddress === null || !password.includes(emailAddress)

export const cookies: CookiesOptions = { prefix: "myapp", domain: "example.com" }

const setCookie = (name: string, value: string, options: CookieOptions) => void [name, value, options.secure]

declare const google: OAuthProvider

export const auth = createAuth({
  database,
  cookies,
  setCookie,
  session,
  jwt,
  allowSignup: async (info) => info.provider === "google" || (await isInvited(info)),
  allowSignin: isActive,
  onSignup,
  onSignin,
  onAccountDeleted,
  emailAddress: {
    sendSignupEmailAddressVerificationCodeEmail: send,
    sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
    sendIdentityVerificationEmailCode: send
  },
  signinCode: { sendSigninEmailCode: send },
  password: {
    sendPasswordResetEmailCodeEmail: send,
    validate: validatePassword,
    twoFactor: {
      allowRememberDevice: true,
      sendTwoFactorEmailCode: send,
      totp: { issuer: "Example", encryptionKey: ["a", "b"] },
      sendTwoFactorRegisteredNotificationEmail: async (emailAddress, twoFactorMethod) => {
        twoFactorMethod satisfies TwoFactorMethod
      },
      sendTwoFactorDeletedNotificationEmail: async (emailAddress, twoFactorMethod, twoFactorEnabled) => {
        twoFactorMethod satisfies TwoFactorMethod
        twoFactorEnabled satisfies boolean
      }
    }
  },
  oauth: { google: { ...google, automaticLinking: false } },
  applicationActions: ["export_data", "delete_project"]
})

export declare const everyMethod: Auth

export const getAccounts = (request: Request): Promise<DeviceSession[]> => auth.getDeviceSessions(request)
export const getMethods = (userId: string): Promise<TwoFactorMethod[]> => auth.getUserTwoFactorMethods(userId)
export const getUser = (request: Request): Promise<ValidatedSession> => auth.validateRequestSessionJWT(request)
export const getPasskeys = (userId: string) =>
  // @ts-expect-error no passkeys
  auth.getUserPasskeys(userId)
export const getJWT = async (request: Request): Promise<string> => {
  const { session } = await auth.validateRequestSessionToken(request)
  return await auth.createSessionJWT(session, { audience: "a", claims: { role: "authenticated" } })
}
export const checkJWT = (jwt: string): Promise<ValidatedSession> => auth.validateSessionJWT(jwt, { audience: "a" })
export const getKeys = (): Promise<JWKS> => auth.getJWKS()
export const signedOut: Promise<void> = auth.deleteUserSessions("a")
export const allSignedOut: Promise<void> = auth.deleteAllSessions()

export const exportData = async (request: Request, operationId: string) => {
  // @ts-expect-error not in applicationActions
  await auth.startApplicationAction(request, { action: "export", operationId })
  await auth.startApplicationAction(request, { action: "export_data", operationId })
  const started: string = (await auth.startApplicationAction(request, { action: "export_data" })).operationId
  // @ts-expect-error say which operation was verified
  await auth.completeApplicationAction(request, { action: "export_data" })
  const { applicationActionSession } = await auth.validateRequestApplicationActionSessionToken(request)
  const { headers } = await auth.completeApplicationAction(request, { action: "export_data", operationId })
  return { action: applicationActionSession.action, started, headers }
}
`
    )

    // The declarations of these can only use what the package exports.
    await writeFile(
      join(dir, "wrapper.ts"),
      `
import {
  createAuth,
  type AuthDatabase,
  type AuthOptions,
  type ConfiguredAuth,
  type OAuthProvider,
  type PasswordEmailAndPhoneOptions,
  type PasswordOptions,
  type PasswordPhoneOptions,
  type SessionJWTOptions
} from "@auth-ts/auth"

declare const database: AuthDatabase
declare const acme: OAuthProvider
const send = async () => {}

const email = {
  database,
  emailAddress: {
    sendSignupEmailAddressVerificationCodeEmail: send,
    sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
    sendIdentityVerificationEmailCode: send
  },
  signinCode: { sendSigninEmailCode: send }
}

const provider = {
  ...acme,
  getUser: async (token: string) => ({ ...(await acme.getUser(token)), region: "US" })
}

const setup = { ...email, oauth: { acme: provider }, applicationActions: ["export"] as const }

export const wrap = <Options extends AuthOptions>(options: Options) => createAuth(options)
export const direct = createAuth(setup)
export const wrapped = wrap(setup)
export const annotated: ConfiguredAuth<typeof setup> = direct

export const jwt: SessionJWTOptions = { key: "x".repeat(32) }
export const withJWT = createAuth({ ...email, jwt })
export const jwtOff: SessionJWTOptions = { enabled: false }
export const withJWTOff = createAuth({ ...email, jwt: jwtOff })

const phoneNumber = {
  sendSignupPhoneNumberVerificationCode: send,
  sendPhoneNumberUpdateNewPhoneNumberVerificationCode: send,
  sendIdentityVerificationPhoneCode: send
}

const { emailAddress } = email
const resetEmail = { sendPasswordResetEmailCodeEmail: send }
const resetPhone = { sendPasswordResetPhoneCode: send }
const totp = { issuer: "app", encryptionKey: "x".repeat(32) }

export const emailTwoFactor: NonNullable<PasswordOptions["twoFactor"]> = { totp }
export const withEmailTwoFactor = createAuth({
  database,
  emailAddress,
  password: { ...resetEmail, twoFactor: emailTwoFactor }
})
export const phoneTwoFactor: NonNullable<PasswordPhoneOptions["twoFactor"]> = { totp }
export const withPhoneTwoFactor = createAuth({
  database,
  phoneNumber,
  password: { ...resetPhone, twoFactor: phoneTwoFactor }
})
export const twoFactor: NonNullable<PasswordEmailAndPhoneOptions["twoFactor"]> = { totp }
export const withTwoFactor = createAuth({
  database,
  emailAddress,
  phoneNumber,
  password: { ...resetEmail, twoFactor }
})
export const password: PasswordEmailAndPhoneOptions = { ...resetPhone, twoFactor }
export const withPassword = createAuth({ database, emailAddress, phoneNumber, password })
`
    )

    await writeFile(
      join(dir, "mongodb.ts"),
      `
import { createAuth } from "@auth-ts/auth"
import { createCollections, MongoDatabase, runSteps } from "@auth-ts/auth/adapters/mongodb"
import { MongoClient } from "mongodb"

const client = new MongoClient("mongodb://localhost")
const send = async () => {}
export const database = new MongoDatabase(client)
export const remote = new MongoDatabase((steps) => runSteps(client, steps))
// @ts-expect-error pass the client, not its database
export const wrong = new MongoDatabase(client.db())
export const auth = createAuth({
  database,
  emailAddress: {
    sendSignupEmailAddressVerificationCodeEmail: send,
    sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
    sendIdentityVerificationEmailCode: send
  },
  signinCode: { sendSigninEmailCode: send }
})
export const created: Promise<void> = createCollections(client)
// @ts-expect-error pass the client here too, so both use the same database
export const elsewhere = createCollections(client.db("other"))
`
    )

    await writeFile(
      join(dir, "client.ts"),
      `
import {AuthRequestError, createAuthClient, type AuthClient} from "@auth-ts/auth/client"
import type {auth} from "./auth.js"

export const authClient = createAuthClient()
export const configuredClient = createAuthClient<typeof auth>()
const compatible: AuthClient = authClient
void configuredClient.sendAction("verify_two_factor_verification_totp", { totp: "000000", rememberDevice: true })
// @ts-expect-error no text codes
void configuredClient.sendAction("issue_two_factor_verification_phone_code")
void configuredClient.sendAction("sign_out", { sessionId: "a", forgetDevice: true })
configuredClient.sendAction("cancel_application_action", { operationId: "a" })
export const getStatus = (error: unknown): number | null =>
  error instanceof AuthRequestError ? error.status : null
// @ts-expect-error it's readonly
export const setStatus = (error: AuthRequestError) => void (error.status = 200)
`
    )

    // The package's own typecheck compiles the same files against the source.
    const files = [
      "typed_actions.ts",
      "typed_identifiers.ts",
      "typed_methods.ts",
      "typed_oauth_options.ts",
      "typed_options.ts",
      "typed_parity.ts",
      "typed_password_options.ts",
      "typed_session_jwt_options.ts"
    ]

    for (const file of files) {
      const source = await readFile(join(root, "tests/helpers", file), "utf8")

      await writeFile(
        join(dir, file),
        source
          .replace("../../src/index", manifest.name)
          .replace("../../src/client", `${manifest.name}/client`)
      )
    }

    // What the typed client suggests has to be what each server accepts.
    await appendFile(join(dir, "typed_parity.ts"), await createParityCalls())

    await writeFile(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          module: "NodeNext",
          target: "ES2024",
          declaration: true,
          emitDeclarationOnly: true
        },
        files: ["auth.ts", "client.ts", "wrapper.ts", ...files]
      })
    )

    await writeFile(
      join(dir, "exact.ts"),
      `
import { createAuth, type AuthDatabase, type AuthOptions, type OAuthProvider } from "@auth-ts/auth"

declare const database: AuthDatabase

export const wrapper = <Options extends AuthOptions>(options: Options): void => {
  createAuth(options)
}

export const providersWrapper = <Providers extends Record<string, OAuthProvider>>(oauth: Providers): void => {
  createAuth({ database, oauth })
}
`
    )

    await writeFile(
      join(dir, "tsconfig.exact.json"),
      JSON.stringify({
        extends: "./tsconfig.json",
        compilerOptions: { exactOptionalPropertyTypes: true, outDir: "exact" },
        files: [
          "auth.ts",
          "client.ts",
          "exact.ts",
          "wrapper.ts",
          "typed_actions.ts",
          "typed_methods.ts",
          "typed_oauth_options.ts",
          "typed_parity.ts",
          "typed_session_jwt_options.ts"
        ]
      })
    )

    const drivers = ["mongodb-6", "mongodb-7", "mongodb"]
    const getDriverTypes = (driver: string) => join(root, "node_modules", driver, "mongodb.d.ts")

    for (const driver of drivers) {
      await writeFile(
        join(dir, `tsconfig.${driver}.json`),
        JSON.stringify({
          extends: "./tsconfig.json",
          compilerOptions: {
            // The types of the driver need these.
            types: ["node"],
            skipLibCheck: true,
            noEmit: true,
            paths: { mongodb: [getDriverTypes(driver)] }
          },
          files: ["mongodb.ts"]
        })
      )
    }

    const tsc = resolve(root, "../../node_modules/typescript/bin/tsc")

    const result = spawnSync(process.execPath, [tsc, "--project", dir], {
      cwd: dir,
      encoding: "utf8"
    })

    expect(result.status, result.stdout + result.stderr).toBe(0)

    const exact = spawnSync(
      process.execPath,
      [tsc, "--project", join(dir, "tsconfig.exact.json")],
      { cwd: dir, encoding: "utf8" }
    )

    expect(exact.status, exact.stdout + exact.stderr).toBe(0)

    // Other source files may have errors in this mode, so only the ones in the fixture count. The error
    // in canary.ts only exists in this mode, so it shows that TypeScript checked the listed files.
    await writeFile(
      join(dir, "canary.ts"),
      "export const canary: { optional?: string } = { optional: undefined }"
    )

    await writeFile(
      join(dir, "tsconfig.source.json"),
      JSON.stringify({
        extends: "../tsconfig.json",
        compilerOptions: { exactOptionalPropertyTypes: true },
        files: [
          "../tests/helpers/typed_methods.ts",
          "../tests/helpers/typed_oauth_options.ts",
          "../tests/helpers/typed_parity.ts",
          "../tests/helpers/typed_session_jwt_options.ts",
          "canary.ts"
        ],
        include: []
      })
    )

    const source = spawnSync(
      process.execPath,
      [tsc, "--project", join(dir, "tsconfig.source.json"), "--listFiles"],
      { cwd: dir, encoding: "utf8" }
    )

    expect(source.stdout, source.stderr).toContain("canary.ts(1,14): error TS2375")
    expect(source.stdout).toMatch(/tests\/helpers\/typed_methods\.ts$/m)
    expect(source.stdout).not.toContain("typed_methods.ts(")
    expect(source.stdout).toMatch(/tests\/helpers\/typed_oauth_options\.ts$/m)
    expect(source.stdout).not.toContain("typed_oauth_options.ts(")
    expect(source.stdout).toMatch(/tests\/helpers\/typed_parity\.ts$/m)
    expect(source.stdout).not.toContain("typed_parity.ts(")
    expect(source.stdout).toMatch(/tests\/helpers\/typed_session_jwt_options\.ts$/m)
    expect(source.stdout).not.toContain("typed_session_jwt_options.ts(")

    for (const driver of drivers) {
      const { status, stdout, stderr } = spawnSync(
        process.execPath,
        [tsc, "--project", join(dir, `tsconfig.${driver}.json`), "--listFiles"],
        { cwd: dir, encoding: "utf8" }
      )

      expect(status, stdout + stderr).toBe(0)

      const loaded = stdout
        .split(/\r?\n/)
        .map(normalize)
        .filter((file) => file.endsWith(join("mongodb", "mongodb.d.ts")))

      expect(loaded).toEqual([await realpath(getDriverTypes(driver))])
    }

    const client = await readFile(join(dir, "client.d.ts"), "utf8")
    const server = await readFile(join(dir, "auth.d.ts"), "utf8")
    const wrapper = await readFile(join(dir, "wrapper.d.ts"), "utf8")
    expect(await readFile(join(dir, "exact/wrapper.d.ts"), "utf8")).toContain("withJWT")
    expect(wrapper).toContain("(options: Options) => ConfiguredAuth<Options")
    expect(server).toContain(".ConfiguredAuth<")
    expect(server).toContain("SignupInfo")
    expect(server).toContain("SigninCompletedInfo")
    expect(server).toContain("session: SessionOptions")
    expect(server).toContain('readonly ["export_data", "delete_project"]')
    expect(client.match(/TypedAuthClient/g)).toHaveLength(2)
    // Avoid expanding the entire set of action overloads into every consumer.
    expect(client.length).toBeLessThan(4096)

    // What an editor shows when you point at a function of auth, or at an email in createAuth.
    const descriptions = getEditorDescriptions(join(dir, "auth.ts"))
    expect(descriptions.everyMethod.size).toBeGreaterThan(50)
    expect(descriptions.auth.size).toBeLessThan(descriptions.everyMethod.size)
    expect(descriptions.auth.has("getUserPasskeys")).toBe(false)
    expect(descriptions.emailAddress.size).toBe(9)

    for (const [name, description] of [...descriptions.everyMethod, ...descriptions.emailAddress]) {
      expect(description, name).not.toBe("")
    }

    for (const [name, description] of descriptions.auth) {
      expect(description, name).toBe(descriptions.everyMethod.get(name))
    }

    expect(descriptions.auth.get("validateRequestSessionToken")).toContain("signed-in user")
    expect(descriptions.auth.get("getUser")).toContain("`session.userId`")

    expect(descriptions.auth.get("validateRequestSessionDeletionSessionToken")).toContain(
      "`start_session_deletion`"
    )

    for (const name of [
      "`{ db }`",
      "`MongoDatabase`",
      "`createAuthDatabase`",
      "`DatabaseAdapter`"
    ]) {
      expect(descriptions.options.get("database")).toContain(name)
    }

    expect(
      descriptions.emailAddress.get("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
    ).toContain("Sign-up doesn't use this.")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 60_000)

function getEditorDescriptions(
  file: string
): Record<"auth" | "everyMethod" | "options" | "emailAddress", Map<string, string>> {
  const api = new API()

  try {
    const program = api.createProgram([file], { strict: true, skipLibCheck: true, types: [] })
    const { checker } = program.getProject()

    const declarations = program
      .getSourceFile(file)!
      .statements.filter(isVariableStatement)
      .flatMap((statement) => [...statement.declarationList.declarations])

    const find = (variable: string) => declarations.find(({ name }) => name.getText() === variable)!

    const call = find("auth").initializer!
    if (!isCallExpression(call)) throw new Error("auth isn't a call")
    const options = call.arguments[0]!
    if (!isObjectLiteralExpression(options)) throw new Error("createAuth has no options")

    const emailAddress = options.properties
      .filter(isPropertyAssignment)
      .find(({ name }) => name.getText() === "emailAddress")!

    const describe = (type: Parameters<typeof checker.getPropertiesOfType>[0]) =>
      new Map(
        checker
          .getPropertiesOfType(type)
          .map((symbol) => [symbol.name, symbol.getDocumentationComment(checker)] as const)
      )

    const auth = describe(checker.getTypeAtLocation(find("auth").name))

    // These only exist for createAuthClient.
    for (const name of auth.keys()) {
      if (name.startsWith("__")) auth.delete(name)
    }

    return {
      auth,
      everyMethod: describe(checker.getTypeAtLocation(find("everyMethod").name)),
      options: describe(checker.getContextualType(options)!),
      emailAddress: describe(checker.getContextualType(emailAddress.initializer)!)
    }
  } finally {
    api.close()
  }
}
