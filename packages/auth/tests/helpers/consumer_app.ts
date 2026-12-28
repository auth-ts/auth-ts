import { spawn } from "node:child_process"
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { createParityCalls } from "./client_parity"

const root = resolve(import.meta.dirname, "../..")

/**
 * The typed_*.ts files here that also have to compile against the published package. The package's own
 * typecheck compiles them against the source. A new one goes in `exact`, unless it needs `loose`.
 */
export const typedFixtures: Record<"exact" | "loose", string[]> = {
  /** Compiled with exactOptionalPropertyTypes on and off. */
  exact: [
    "typed_actions.ts",
    "typed_adapter.ts",
    "typed_ids.ts",
    "typed_methods.ts",
    "typed_misspelled_options.ts",
    "typed_oauth_options.ts",
    "typed_parity.ts",
    "typed_password_options.ts",
    "typed_session_jwt_options.ts"
  ],
  /** Only compiled with it off, because these set optional properties to undefined on purpose. */
  loose: ["typed_identifiers.ts", "typed_options.ts"]
}

// Newer targets and the types of Node would hide what an app has to add on an older TypeScript.
const compilerOptions = {
  strict: true,
  module: "NodeNext",
  target: "ES2022",
  types: [],
  declaration: true,
  emitDeclarationOnly: true
}

/**
 * Uses the declarations that TypeScript wrote for the app. They can compile and still be useless, or
 * stop the compiler of whoever imports them.
 */
const uses = `
import { createAuth, type AuthDatabase, type AuthDatabaseOptions } from "@auth-ts/auth"
import { readUserId, withLogging } from "./typed_adapter.js"
import {
  createAuthClient,
  type ActionErrorCode,
  type ActionInputParameter,
  type ActionName,
  type ActionOutput,
  type ActionResult,
  type AuthClient,
  type SendAction,
  type TypedAuthClient
} from "@auth-ts/auth/client"
import type { auth } from "./auth.js"
import { configuredClient } from "./client.js"
import spread, * as sends from "./send.js"
import type { direct } from "./wrapper.js"

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const check = <_T extends true>(): void => {}

declare const database: AuthDatabase
const send = async (): Promise<void> => {}
const emailOptions = {
  database,
  emailAddress: {
    sendSignupEmailAddressVerificationCodeEmail: send,
    sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
    sendIdentityVerificationEmailCode: send
  },
  signinCode: { sendSigninEmailCode: send }
}

declare const sql: AuthDatabaseOptions
const adapter = withLogging(sql, steps => steps.length)
void readUserId(adapter, "a")
const withAdapter = createAuth({ ...emailOptions, database: adapter })
void withAdapter.validateRequestEmailCodeSigninSessionToken(new Request("https://example.com"))
// @ts-expect-error no passwords
void withAdapter.validateRequestPasswordResetToken(new Request("https://example.com"))

const password = { emailAddress: "a", password: "b" }
const configured = createAuthClient<typeof auth>()
const small = createAuthClient<typeof direct>()
const createNamedSend = <T>(): SendAction<T> => createAuthClient<T>().sendAction

for (const send of [
  configuredClient.sendAction,
  sends.configuredObject.send,
  sends.configuredObject.auth.sendAction,
  sends.sendAction,
  sends.configuredSend,
  spread.sendAction,
  sends.createSend<typeof auth>(),
  sends.createSendFunction<typeof auth>(),
  sends.createAnnotatedSend<typeof auth>(),
  createNamedSend<typeof auth>(),
  sends.createSendObject(configured).send,
  sends.createTypedClient<typeof auth>().sendAction
]) {
  void send("sign_in", { ...password, rememberMe: false })
  void send("sign_out", { sessionId: "a", forgetDevice: true })
  void send("sign_out")
  void send("verify_two_factor_verification_totp", { twoFactorVerificationSessionId: "a", totp: "000000", rememberDevice: true })
  void send("start_session_deletion", { allOtherDevices: true })
  // @ts-expect-error no text codes
  void send("issue_two_factor_verification_phone_code", { twoFactorVerificationSessionId: "a" })
  // @ts-expect-error no usernames
  void send("sign_in", { username: "a", password: "b" })
  // @ts-expect-error needs values
  void send("sign_in")
  void send("cancel_signup", { signupSessionId: "a" })
  // @ts-expect-error say which sign-up the page shows
  void send("cancel_signup")
  // @ts-expect-error the server reads the cookie
  void send("cancel_signup", { signupSessionId: "a", signupSessionToken: "a" })
}

for (const send of [
  sends.smallObject.send,
  sends.smallSend,
  sends.createClient("https://example.com").send,
  sends.createSend<typeof direct>(),
  sends.createSendFunction<typeof direct>(),
  sends.createSendObject(small).send,
  sends.createAppSend(emailOptions),
  sends.createTypedClient<typeof direct>().sendAction
]) {
  void send("start_signup", { emailAddress: "a" })
  void send("sign_out", {})
  // @ts-expect-error no passwords
  void send("sign_in", password)
  // @ts-expect-error account switching is off
  void send("sign_out", { sessionId: "a" })
  // @ts-expect-error no phone numbers
  void send("start_signup", { phoneNumber: "a" })
  // @ts-expect-error not a string
  void send("start_signup", { emailAddress: 1 })
  // @ts-expect-error no such action
  void send("nope")
}

for (const send of [sends.clientObject.send, sends.clientSend, sends.createSend(), sends.untyped]) {
  void send("sign_in", { username: "a", password: "b" })
  void send("start_passkey_signin")
  // @ts-expect-error needs values
  void send("sign_in")
}

// The same names as a client has here, and not any.
type Name<Send extends (...parameters: never[]) => unknown> = Parameters<Send>[0]
type ConfiguredName = Name<typeof configured.sendAction>
type SmallName = Name<typeof small.sendAction>
check<Equal<Name<typeof sends.configuredObject.send>, ConfiguredName>>()
check<Equal<Name<typeof sends.sendAction>, ConfiguredName>>()
check<Equal<Name<typeof sends.smallObject.send>, SmallName>>()
check<Equal<Name<typeof sends.clientObject.send>, ActionName>>()
const created = sends.createSend<typeof auth>()
check<Equal<typeof created, typeof configured.sendAction>>()
check<Equal<Name<typeof sends.forward>, ConfiguredName>>()
check<Equal<Name<sends.Service["send"]>, ConfiguredName>>()
check<Equal<Name<typeof sends.forwardFunction>, SmallName>>()
check<Equal<Name<typeof sends.forwardAny>, ActionName>>()
check<Equal<Extract<ConfiguredName, "sign_in" | "issue_two_factor_verification_phone_code">, "sign_in">>()
check<Equal<Extract<SmallName, "sign_out" | "sign_in">, "sign_out">>()

// The type by itself, such as for a parameter.
declare const sendConfigured: SendAction<typeof auth>
declare const sendSmall: SendAction<typeof direct>
declare const sendAny: SendAction
check<Equal<SendAction<typeof auth>, typeof configured.sendAction>>()
check<Equal<ReturnType<typeof sends.createSend<typeof direct>>, SendAction<typeof direct>>>()
check<Equal<Name<SendAction>, ActionName>>()
void sendConfigured("sign_in", { ...password, rememberMe: false })
void sendSmall("start_signup", { emailAddress: "a" })
void sendAny("sign_in", { username: "a", password: "b" })
// @ts-expect-error no usernames
void sendConfigured("sign_in", { username: "a", password: "b" })
// @ts-expect-error no text codes
void sendConfigured("issue_two_factor_verification_phone_code")
// @ts-expect-error needs values
void sendConfigured("sign_in")
// @ts-expect-error no passwords
void sendSmall("sign_in", password)
// @ts-expect-error no such action
void sendAny("nope")

// Not a configuration, such as what Extract returns if nothing matches, so there's nothing to send.
type NoAuth = Extract<typeof auth, { nothing: string }>
const nothing = createAuthClient<NoAuth>()
check<Equal<NoAuth, never>>()
check<Equal<Name<TypedAuthClient<never>["sendAction"]>, never>>()
check<Equal<Name<SendAction<never>>, never>>()
check<Equal<Name<ReturnType<typeof sends.createSend<never>>>, never>>()
// @ts-expect-error there are no actions
void nothing.sendAction("sign_in", password)
// @ts-expect-error there are no actions
void sends.forwardFor(nothing, "sign_in", password)
// Without a type, it's everything.
check<Equal<Name<AuthClient["sendAction"]>, ActionName>>()

// Only what the configuration takes. Without it, everything.
check<Equal<ActionInputParameter<"sign_out", typeof direct>, [values?: Record<string, never>]>>()
check<Equal<ActionInputParameter<"sign_in">, ActionInputParameter<"sign_in", unknown>>>()
const signIn = (...values: ActionInputParameter<"sign_in", typeof auth>) => configured.sendAction("sign_in", ...values)
void signIn(password)
// @ts-expect-error no usernames
void signIn({ username: "a", password: "b" })

void sends.forwardFor(configured, "sign_in", password)
void sends.forwardFor(small, "sign_out")
void sends.forwardFor(createAuthClient(), "sign_in", { username: "a", password: "b" })
// @ts-expect-error no usernames
void sends.forwardFor(configured, "sign_in", { username: "a", password: "b" })
// @ts-expect-error needs values
void sends.forwardFor(configured, "sign_in")
// @ts-expect-error no text codes
void sends.forwardFor(configured, "issue_two_factor_verification_phone_code")
// @ts-expect-error account switching is off
void sends.forwardFor(small, "sign_out", { sessionId: "a" })

export const readResults = async (
  action: "sign_out" | "start_account_deletion",
  parameters: Parameters<typeof configured.sendAction>
): Promise<void> => {
  const { send } = sends.configuredObject
  const result = await send("sign_in", password)
  check<Equal<typeof result, ActionResult<"sign_in">>>()
  if (result.ok) check<Equal<typeof result.values, ActionOutput<"sign_in">>>()
  else check<Equal<typeof result.errorCode, ActionErrorCode<"sign_in">>>()

  await send(action)
  await sends.forward(...parameters)
  await new sends.Service().send(...parameters)

  const generic = await sends.sendGeneric("sign_in", password)
  check<Equal<typeof generic, ActionResult<"sign_in">>>()
  // @ts-expect-error no password
  await sends.sendGenericResult("sign_in", { emailAddress: "a" })
}
`

/** Writes an app that uses the published entry points of the package in its node_modules. */
export async function createConsumerApp(dir: string): Promise<void> {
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
void configuredClient.sendAction("verify_two_factor_verification_totp", { twoFactorVerificationSessionId: "a", totp: "000000", rememberDevice: true })
// @ts-expect-error no text codes
void configuredClient.sendAction("issue_two_factor_verification_phone_code", { twoFactorVerificationSessionId: "a" })
void configuredClient.sendAction("sign_out", { sessionId: "a", forgetDevice: true })
configuredClient.sendAction("cancel_application_action", { operationId: "a" })
export const getStatus = (error: unknown): number | null =>
  error instanceof AuthRequestError ? error.status : null
// @ts-expect-error it's readonly
export const setStatus = (error: AuthRequestError) => void (error.status = 200)
`
  )

  // Every way to export sendAction without the rest of its client. uses.ts reads their declarations. This
  // doesn't import SendAction, because most apps won't, and TypeScript has to find the name by itself.
  await writeFile(
    join(dir, "send.ts"),
    `
import { createAuth, type AuthOptions } from "@auth-ts/auth"
import {
  createAuthClient,
  type ActionInput,
  type ActionInputParameter,
  type ActionName,
  type ActionResult,
  type AuthClient,
  type TypedAuthClient
} from "@auth-ts/auth/client"
import type { auth } from "./auth.js"
import type { direct } from "./wrapper.js"

const configured = createAuthClient<typeof auth>()
const small = createAuthClient<typeof direct>()
const client = createAuthClient()

export const configuredObject = { auth: configured, send: configured.sendAction }
export const smallObject = { send: small.sendAction }
export const clientObject = { send: client.sendAction }
export const { sendAction } = configured
export const { sendAction: smallSend } = small
export const { sendAction: clientSend } = client
export const configuredSend = configured.sendAction
export default { ...configured }

export const forward = (...parameters: Parameters<typeof configured.sendAction>) =>
  configured.sendAction(...parameters)
export async function forwardFunction(...parameters: Parameters<typeof small.sendAction>) {
  return await small.sendAction(...parameters)
}
export const forwardAny = (...parameters: Parameters<typeof client.sendAction>) => client.sendAction(...parameters)
export class Service {
  client = configured
  send = (...parameters: Parameters<typeof configured.sendAction>) => configured.sendAction(...parameters)
}

export const sendGeneric = async <A extends ActionName>(action: A, values: ActionInput<A>) =>
  await client.sendAction(action, values)
export const sendGenericResult = async <A extends ActionName>(
  action: A,
  values: ActionInput<A>
): Promise<ActionResult<A>> => await client.sendAction(action, values)

export const createClient = (baseURL: string) => ({ send: createAuthClient<typeof direct>({ baseURL }).sendAction })

// These don't know the configuration yet, so inside they can send everything.
export const forwardFor = <T, A extends Parameters<TypedAuthClient<T>["sendAction"]>[0]>(
  client: TypedAuthClient<T>,
  action: A,
  ...values: ActionInputParameter<A, T>
) => client.sendAction(action, ...values)
export const createApp = <Options extends AuthOptions>(options: Options) => {
  const auth = createAuth(options)
  const client = createAuthClient<typeof auth>()
  const send = <A extends ActionName>(action: A, ...values: ActionInputParameter<A, typeof auth>) =>
    client.sendAction(action, ...values)
  void send("sign_in", { username: "a", password: "b" })
  // @ts-expect-error needs values
  void send("sign_in")
  return client
}

// T decides which actions these have, so whoever calls them has to get the ones of their configuration.
export const createSend = <T>() => createAuthClient<T>().sendAction
export function createSendFunction<T>() {
  const { sendAction } = createAuthClient<T>()
  return sendAction
}
export const createSendObject = <T>(client: TypedAuthClient<T>) => ({ send: client.sendAction })
export const createAnnotatedSend = <T>(): TypedAuthClient<T>["sendAction"] => createAuthClient<T>().sendAction
export const createAppSend = <Options extends AuthOptions>(options: Options) => {
  const auth = createAuth(options)
  return createAuthClient<typeof auth>().sendAction
}
export const createTypedClient = <T>() => createAuthClient<T>()
export const untyped: AuthClient["sendAction"] = configured.sendAction
`
  )

  // An app can add to both interfaces. That changes them everywhere, so this has its own tsconfig.json.
  await writeFile(
    join(dir, "merging.ts"),
    `
import { createAuthClient, type AuthClient, type TypedAuthClient } from "@auth-ts/auth/client"
import type { auth } from "./auth.js"

declare module "@auth-ts/auth/client" {
  interface AuthClient {
    appName: string
  }
  interface TypedAuthClient<T> {
    configuration?: T
  }
}

const configured = createAuthClient<typeof auth>()
export const configuration: typeof auth | undefined = configured.configuration
// @ts-expect-error only what's added
void configured.appName
void configured.sendAction("sign_in", { emailAddress: "a", password: "b" })
// @ts-expect-error no usernames
void configured.sendAction("sign_in", { username: "a", password: "b" })
export const createSend = <T>(client: TypedAuthClient<T>) => client.sendAction

export const client: AuthClient = { ...createAuthClient(), appName: "app" }
export const appName: string = client.appName
void client.sendAction("sign_in", { username: "a", password: "b" })
// @ts-expect-error no such action
void client.sendAction("nope")
// @ts-expect-error appName is missing
export const incomplete: AuthClient = createAuthClient()
`
  )

  await writeFile(
    join(dir, "tsconfig.merging.json"),
    JSON.stringify({
      extends: "./tsconfig.json",
      compilerOptions: { outDir: "merging" },
      files: ["merging.ts"]
    })
  )

  // Without strictNullChecks, null is assignable to everything, also in the rules of the actions.
  await writeFile(
    join(dir, "loose_null.ts"),
    `
import { createAuth, type AuthDatabase } from "@auth-ts/auth"
import { createAuthClient, type ActionName } from "@auth-ts/auth/client"

declare const database: AuthDatabase
const send = async () => {}

export const auth = createAuth({
  database,
  emailAddress: {
    sendSignupEmailAddressVerificationCodeEmail: send,
    sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
    sendIdentityVerificationEmailCode: send
  },
  password: { sendPasswordResetEmailCodeEmail: send }
})

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const check = <_T extends true>(): void => {}

const client = createAuthClient()
check<Equal<Parameters<typeof client.sendAction>[0], ActionName>>()
void client.sendAction("start_passkey_signin")
void client.sendAction("start_password_update")
void client.sendAction("sign_out")

const configured = createAuthClient<typeof auth>()
// Needs a method, an option, both and neither.
void configured.sendAction("start_password_update")
void configured.sendAction("start_email_address_update")
void configured.sendAction("sign_in", { emailAddress: "a", password: "b" })
void configured.sendAction("sign_out")
// @ts-expect-error no passkeys
void configured.sendAction("start_passkey_signin")
// @ts-expect-error no usernames
void configured.sendAction("start_username_update")
`
  )

  await writeFile(
    join(dir, "tsconfig.loose_null.json"),
    JSON.stringify({
      extends: "./tsconfig.json",
      compilerOptions: { outDir: "loose_null", strictNullChecks: false },
      files: ["loose_null.ts"]
    })
  )

  const appFiles = ["auth.ts", "client.ts", "send.ts", "wrapper.ts"]
  const files = [...typedFixtures.exact, ...typedFixtures.loose]

  for (const file of files) {
    const source = await readFile(join(root, "tests/helpers", file), "utf8")

    await writeFile(
      join(dir, file),
      source
        .replace("../../src/index", "@auth-ts/auth")
        .replace("../../src/client", "@auth-ts/auth/client")
    )
  }

  // What the typed client suggests has to be what each server accepts.
  await appendFile(join(dir, "typed_parity.ts"), await createParityCalls())

  await writeFile(
    join(dir, "tsconfig.json"),
    JSON.stringify({
      compilerOptions,
      files: [...appFiles, ...files]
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
      compilerOptions: { exactOptionalPropertyTypes: true },
      files: [...appFiles, "exact.ts", ...typedFixtures.exact]
    })
  )
}

interface Compiled {
  status: number | null
  output: string
}

export async function runTypeScript(
  tsc: string,
  cwd: string,
  parameters: string[]
): Promise<Compiled> {
  const child = spawn(process.execPath, [tsc, "--pretty", "false", ...parameters], { cwd })
  let output = ""
  child.stdout.setEncoding("utf8").on("data", (data: string) => (output += data))
  child.stderr.setEncoding("utf8").on("data", (data: string) => (output += data))
  const status = await new Promise<number | null>((resolve) => child.on("close", resolve))
  return { status, output }
}

/** Emits the declarations of the app to outDir, and compiles code that only has those. */
export async function emitAndUseDeclarations(
  tsc: string,
  dir: string,
  { exact, outDir }: { exact: boolean; outDir: string }
): Promise<Compiled> {
  const project = exact ? "tsconfig.exact.json" : "tsconfig.json"
  const emitted = await runTypeScript(tsc, dir, ["--project", project, "--outDir", outDir])
  if (emitted.status !== 0) return emitted

  const out = join(dir, outDir)
  await mkdir(out, { recursive: true })
  await writeFile(join(out, "uses.ts"), uses)

  await writeFile(
    join(out, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        ...compilerOptions,
        declaration: false,
        emitDeclarationOnly: false,
        noEmit: true,
        exactOptionalPropertyTypes: exact
      },
      // Without skipLibCheck, this checks every declaration.
      include: ["uses.ts", "*.d.ts"]
    })
  )

  return await runTypeScript(tsc, out, ["--project", "tsconfig.json"])
}
