import {
  type AuthDatabase,
  type AuthOptions,
  createAuth,
  type DrizzleDatabaseOptions,
  type OAuthProvider,
  type OAuthUser
} from "../../src/index"
import { createAuthClient } from "../../src/client"

// Only compiled, against the source here and the published package in declarations.test.ts.
declare const database: AuthDatabase
declare const google: OAuthProvider
declare const github: OAuthProvider
declare const flag: boolean
declare const name: string
declare const providers: Record<string, OAuthProvider>

const send = async (): Promise<void> => {}

const emailAddress = {
  sendSignupEmailAddressVerificationCodeEmail: send,
  sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
  sendIdentityVerificationEmailCode: send
}

const password = { sendPasswordResetEmailCodeEmail: send }
const signinCode = { sendSigninEmailCode: send }
const off = { google: { ...google, enabled: false } } as const

export const turnedOff = (): void => {
  // @ts-expect-error nobody can sign in
  createAuth({ database, oauth: { google: { ...google, enabled: false } } })

  // @ts-expect-error nobody can sign in
  createAuth({
    database,
    oauth: { google: { ...google, enabled: false }, github: { ...github, enabled: false } }
  })

  // @ts-expect-error nobody can sign in either way
  createAuth({ database, oauth: { ...off, ...(flag && { github: off.google }) } })
  // @ts-expect-error nobody can sign in either way
  createAuth({ database, oauth: { ...(flag && off) } })
  // @ts-expect-error a passkey can only be added to an account
  createAuth({ database, emailAddress, passkey: {}, oauth: off })
  // @ts-expect-error passwords are off too
  createAuth({ database, emailAddress, password: { ...password, enabled: false }, oauth: off })
}

export const canSignIn = (either: { google: OAuthProvider } | { github: OAuthProvider }): void => {
  createAuth({ database, oauth: { google: { ...google, enabled: true } } })
  createAuth({ database, oauth: { google: { ...google, enabled: false }, github } })
  createAuth({ database, oauth: { google: { ...google, enabled: flag } } })

  createAuth({
    database,
    oauth: { google: { ...google, enabled: false }, ...(flag && { github }) }
  })

  createAuth({ database, oauth: { ...(flag && { github }) } })
  createAuth({ database, oauth: providers })
  createAuth({ database, oauth: either })
  createAuth({ database, emailAddress, signinCode, oauth: off })
  // People can still see and disconnect the accounts they connected.
  const auth = createAuth({ database, emailAddress, password, oauth: off })
  void createAuthClient<typeof auth>().sendAction("sign_in", { emailAddress: "a", password: "a" })

  void createAuthClient<typeof auth>().sendAction("start_oauth_account_disconnection", {
    oauthAccountId: "a"
  })
}

type IsAny<T> = 0 extends 1 & T ? true : false
const isFalse = <T extends false>(value?: T): T | undefined => value

// Without exactOptionalPropertyTypes, each side also gets the other's keys as undefined.
export const eitherSide = async (): Promise<void> => {
  const auth = createAuth({ database, oauth: flag ? { google } : { github } })
  const client = createAuthClient<typeof auth>()
  await client.sendAction("start_oauth_signin", { provider: "google" })
  // @ts-expect-error passkeys aren't set up
  await client.sendAction("start_passkey_signin")
  const user = await auth.getOAuthUser("a")
  isFalse<IsAny<typeof user>>()
  user.id satisfies string
  // @ts-expect-error no such field
  void user.thisFieldDoesNotExist

  const extended = createAuth({
    database,
    oauth: flag
      ? {
          google: {
            ...google,
            getUser: async (token) => ({ ...(await google.getUser(token)), a: 1 })
          }
        }
      : {
          github: {
            ...github,
            getUser: async (token) => ({ ...(await github.getUser(token)), b: "" })
          }
        }
  })

  const extendedUser = await extended.getOAuthUser("a")
  isFalse<IsAny<typeof extendedUser>>()
  if ("a" in extendedUser) extendedUser.a satisfies number
  else extendedUser.b satisfies string

  createAuth({ database, oauth: flag ? { google } : {} })
  createAuth({ database, oauth: flag ? { google: off.google } : { github } })
  createAuth({ database, oauth: flag ? { google: { ...google, enabled: flag } } : {} })
  createAuth({ database, emailAddress, password, oauth: flag ? { google: off.google } : {} })
  // @ts-expect-error nobody can sign in either way
  createAuth({ database, oauth: flag ? { google: off.google } : {} })
  // @ts-expect-error nobody can sign in either way
  createAuth({ database, oauth: flag ? { google: off.google } : { github: off.google } })
  // @ts-expect-error nobody can sign in either way
  createAuth({ database, oauth: flag ? off : { google: off.google, github: off.google } })
  // @ts-expect-error there are no providers
  createAuth({ database, oauth: flag ? {} : undefined })
}

export const misspelled = (): void => {
  // @ts-expect-error enabled
  createAuth({ database, oauth: { google: { ...google, enable: false } } })

  createAuth({
    database,
    // @ts-expect-error enabled
    oauth: flag ? { google: { ...google, enable: false } } : { github }
  })

  createAuth({
    database,
    // @ts-expect-error scope isn't an option, on the other side
    oauth: flag ? { google } : { github: { ...github, scope: [] } }
  })

  createAuth({
    database,
    // @ts-expect-error callbackURL, on both sides
    oauth: flag ? { a: { ...google, callbackUrl: "" } } : { b: { ...github, callbackUrl: "" } }
  })

  createAuth({
    database,
    // @ts-expect-error automaticLinking, for the same provider
    oauth: flag ? { google: { ...google, automaticLink: false } } : { google }
  })

  createAuth({
    database,
    // @ts-expect-error enabled, with nothing on the other side
    oauth: flag ? { google: { ...google, enable: false } } : {}
  })

  createAuth({
    database,
    // @ts-expect-error enabled, in a nested condition
    oauth: flag ? { google } : flag ? { github: { ...github, enable: false } } : { other: github }
  })

  createAuth({
    database,
    // @ts-expect-error enabled, next to a provider with its own user
    oauth: flag ? { google: { ...google, enable: false } } : { github: labeled }
  })

  createAuth(
    flag
      ? // @ts-expect-error enabled, in a condition around all of the options
        { database, oauth: { google: { ...google, enable: false } } }
      : { database, oauth: { github } }
  )

  // @ts-expect-error github isn't the provider that was named
  createAuth<{ google: OAuthProvider }>({ database, oauth: { github } })
  // @ts-expect-error google doesn't return the user that was named
  createAuth<{ google: typeof labeled }>({ database, oauth: { google } })

  createAuth<{ google: OAuthProvider & { enabled: true } }>({
    database,
    // @ts-expect-error it was named as always on
    oauth: { google: { ...google, enabled: false } }
  })
}

interface LabeledProvider extends OAuthProvider {
  displayName: string
  getUser: (accessToken: string) => Promise<OAuthUser & { plan: string }>
}

declare const labeled: LabeledProvider

// A provider from a variable can carry fields that aren't options.
export const extraFields = async (
  either: { google: LabeledProvider } | { github: LabeledProvider },
  optional: { oauth?: typeof either }
): Promise<void> => {
  createAuth({ database, oauth: { google: labeled } })
  const auth = createAuth({ database, oauth: flag ? { "my-provider": labeled } : { github } })
  const user = await auth.getOAuthUser("a")
  isFalse<IsAny<typeof user>>()
  if ("plan" in user) user.plan satisfies string
  // @ts-expect-error github's user doesn't have it
  void user.plan
  // @ts-expect-error passkeys aren't set up
  await createAuthClient<typeof auth>().sendAction("start_passkey_signin")

  const eitherUser = await createAuth({ database, oauth: either }).getOAuthUser("a")
  isFalse<IsAny<typeof eitherUser>>()
  eitherUser.plan satisfies string

  const options = { database, emailAddress, password, ...optional }
  const optionalUser = await createAuth(options).getOAuthUser("a")
  isFalse<IsAny<typeof optionalUser>>()
  optionalUser.plan satisfies string
}

export const eitherConfiguration = async (
  mixed:
    | { database: AuthDatabase; oauth: { google: LabeledProvider } }
    | { database: AuthDatabase; oauth: { github: OAuthProvider & { displayName: string } } },
  mixedFields:
    | { database: AuthDatabase; oauth: { google: OAuthProvider & { displayName: string } } }
    | { database: AuthDatabase; oauth: { google: Pick<LabeledProvider, keyof OAuthProvider> } }
): Promise<void> => {
  const oauthOptions = { database, oauth: { google } }
  const options = flag ? oauthOptions : { database, emailAddress, password }
  const auth = createAuth(options)
  // @ts-expect-error passkeys aren't set up in either
  await createAuthClient<typeof auth>().sendAction("start_passkey_signin")
  // @ts-expect-error only google's user has a plan, and TypeScript infers just one side of a variable
  createAuth(mixed)
  // @ts-expect-error the same, with the plan on the other side
  createAuth(mixedFields)

  createAuth(
    // @ts-expect-error the same, with a computed name next to google
    flag
      ? { database, oauth: flag ? { [name]: labeled } : { google: labeled } }
      : { database, oauth: { github } }
  )
}

export const actionsOnOneSide = async (request: Request): Promise<void> => {
  const auth = createAuth(
    flag
      ? { database, oauth: { google } }
      : { database, oauth: { google }, applicationActions: ["export"] }
  )

  await auth.startApplicationAction(request, { action: "export" })
  // @ts-expect-error not in applicationActions
  await auth.startApplicationAction(request, { action: "import" })

  const extended = createAuth(
    flag
      ? { database, oauth: { google: labeled } }
      : {
          database,
          oauth: { google: { ...google, getUser: (token) => google.getUser(token) } },
          applicationActions: ["export"]
        }
  )

  await extended.startApplicationAction(request, { action: "export" })
  // @ts-expect-error not in applicationActions
  await extended.startApplicationAction(request, { action: "import" })
  const user = await extended.getOAuthUser("a")
  isFalse<IsAny<typeof user>>()
  if ("plan" in user) user.plan satisfies string
  // @ts-expect-error only one side's user has it
  void user.plan
}

export const actionsWrapper = async <Names extends readonly ("export" | "import")[]>(
  applicationActions: Names,
  name: Names[number],
  request: Request
): Promise<void> => {
  const auth = createAuth({ database, oauth: { google }, applicationActions })
  await auth.startApplicationAction(request, { action: name })
  // @ts-expect-error not in applicationActions
  await auth.startApplicationAction(request, { action: "delete" })

  const eitherAuth = createAuth(
    flag
      ? { database, oauth: { google }, applicationActions }
      : { database, oauth: { google: labeled } }
  )

  await eitherAuth.startApplicationAction(request, { action: name })
  // @ts-expect-error not in applicationActions
  await eitherAuth.startApplicationAction(request, { action: "delete" })
}

declare const brand: unique symbol

interface LabeledConfiguration {
  database: AuthDatabase
  oauth: { google: LabeledProvider }
  applicationActions: ["export"]
}

export const brandedConfiguration = async (
  options: LabeledConfiguration & { readonly [brand]: never }
): Promise<void> => {
  const auth = createAuth(options)
  // @ts-expect-error not in applicationActions
  await auth.startApplicationAction(new Request("a"), { action: "import" })
  // @ts-expect-error passkeys aren't set up
  await createAuthClient<typeof auth>().sendAction("start_passkey_signin")
}

type EitherConfiguration =
  | LabeledConfiguration
  | { database: AuthDatabase; oauth: { github: LabeledProvider } }

interface NamedConfiguration {
  database: AuthDatabase
  oauth: { google: OAuthProvider & { displayName: string } }
  applicationActions: ["export"]
}

type IndexedProviders = Record<string, LabeledProvider> & {
  google: LabeledProvider & { enabled: true }
}

export const namedConfiguration = async (options: LabeledConfiguration): Promise<void> => {
  // The side for github has no applicationActions, so they aren't checked against google's.
  const auth = createAuth<EitherConfiguration["oauth"], EitherConfiguration>({
    database,
    oauth: { google: labeled },
    applicationActions: ["import"]
  })

  await auth.startApplicationAction(new Request("a"), { action: "import" })

  createAuth<LabeledConfiguration["oauth"], LabeledConfiguration>(options)

  createAuth<LabeledConfiguration["oauth"], LabeledConfiguration>({
    ...options,
    // @ts-expect-error google doesn't return the user that was named
    oauth: { google }
  })

  createAuth<NamedConfiguration["oauth"], NamedConfiguration>({
    database,
    // @ts-expect-error displayName is required
    oauth: { google },
    applicationActions: ["export"]
  })

  // The providers were named without displayName, so nothing is narrowed.
  const widened = createAuth<Record<string, OAuthProvider>, NamedConfiguration>({
    database,
    oauth: { google },
    applicationActions: ["export"]
  })

  await widened.startApplicationAction(new Request("a"), { action: "import" })

  createAuth<IndexedProviders, { database: AuthDatabase; oauth: IndexedProviders }>({
    database,
    // @ts-expect-error google is required
    oauth: {}
  })

  createAuth<IndexedProviders, { database: AuthDatabase; oauth: IndexedProviders }>({
    database,
    // @ts-expect-error google was named as always on
    oauth: { google: { ...labeled, enabled: false } }
  })
}

export const providerWrapper = <Provider extends OAuthProvider>(provider: Provider): void => {
  createAuth({ database, oauth: { google: provider } })
  createAuth({ database, oauth: { google: { ...provider, enabled: flag } } })
}

export const enabledProviderWrapper = <Provider extends OAuthProvider & { enabled: true }>(
  provider: Provider
): void => {
  // @ts-expect-error nobody can sign in
  createAuth({ database, oauth: { google: { ...provider, enabled: false } } })
}

export const addedProviderWrapper = <
  Providers extends { github: OAuthProvider } | { apple: OAuthProvider }
>(
  providers: Providers
): void => {
  createAuth({ database, oauth: { ...providers, google } })
  createAuth({ database, oauth: { google: labeled, ...providers } })
  // @ts-expect-error enabled
  createAuth({ database, oauth: { ...providers, google: { ...google, enable: false } } })
}

export const databaseWrapper = <Database extends AuthOptions["database"]>(
  genericDatabase: Database
): void => {
  createAuth({ database: genericDatabase, oauth: { google: labeled } })
  // @ts-expect-error enabled
  createAuth({ database: genericDatabase, oauth: { google: { ...google, enable: false } } })

  createAuth({
    database: genericDatabase,
    // @ts-expect-error enabled, in a condition
    oauth: flag ? { google: { ...google, enable: false } } : { github }
  })
}

export const optionsWrapper = <Options extends { basePath: string }>(options: Options): void => {
  createAuth({ ...options, database, oauth: { google: labeled } })
  // @ts-expect-error enabled
  createAuth({ ...options, database, oauth: { google: { ...google, enable: false } } })

  createAuth({ ...options, database, oauth: flag ? { google: labeled } : { github } })

  // @ts-expect-error enabled, in a condition
  createAuth({
    ...options,
    database,
    oauth: flag ? { google: { ...google, enable: false } } : { github }
  })

  // @ts-expect-error scope isn't an option, on the other side
  createAuth({
    ...options,
    database,
    oauth: flag ? { google } : { github: { ...github, scope: [] } }
  })
}

export const configurationUnion = (
  options:
    | {
        database: AuthDatabase
        oauth: { google: OAuthProvider & { displayName: string } } | { github: OAuthProvider }
      }
    | { database: AuthDatabase; oauth: { google: Pick<LabeledProvider, keyof OAuthProvider> } }
): void => {
  // @ts-expect-error the user type would lose plan
  createAuth(options)
}

export const databaseOptions = (
  db: DrizzleDatabaseOptions["db"],
  shared: { basePath: string; environment: string }
): void => {
  createAuth({ ...shared, database: { db, camelCase: true }, oauth: { google } })
  // @ts-expect-error camelCase
  createAuth({ ...shared, database: { db, camelcase: true }, oauth: { google } })
}

const configurationWrapper = <Options extends AuthOptions>(options: Options) =>
  createAuth<Record<string, OAuthProvider>, Options>({
    ...options,
    applicationActions: ["import"],
    passkey: {}
  })

export const addedOptions = async (): Promise<void> => {
  const auth = configurationWrapper({ database, oauth: { google } })
  await auth.startApplicationAction(new Request("a"), { action: "import" })
  await createAuthClient<typeof auth>().sendAction("start_passkey_signin")
}

export const providersWrapper = <Providers extends Record<string, OAuthProvider>>(
  oauth: Providers
): void => {
  createAuth({ database, oauth })
}

export const optionalProvidersWrapper = <
  Providers extends Record<string, OAuthProvider>
>(optional: {
  oauth?: Providers
}): void => {
  createAuth({ database, emailAddress, password, ...optional })
}

export const namedProviderWrapper = <Providers extends { google: OAuthProvider }>(
  oauth: Providers
): void => {
  createAuth({ database, oauth })
  createAuth<Providers>({ database, oauth })
}

export const eitherProviderWrapper = <
  Providers extends { google: OAuthProvider } | { github: OAuthProvider }
>(
  oauth: Providers
): void => {
  createAuth({ database, oauth })
  createAuth<Providers>({ database, oauth })
}

export const userWrapper = async <Providers extends Record<string, LabeledProvider>>(
  oauth: Providers
): Promise<string> => (await createAuth({ database, oauth }).getOAuthUser("a")).plan

// Options that only have providers can't turn on passwords or codes, even in a variable.
export const onlyProviders = (): void => {
  const options: AuthOptions = { database, oauth: { google } }
  const auth = createAuth({ ...options })
  const client = createAuthClient<typeof auth>()

  void client.sendAction("sign_out")
  // @ts-expect-error no passwords
  void client.sendAction("start_password_update")
  // @ts-expect-error no email codes
  void client.sendAction("start_email_code_signin", { emailAddress: "a" })

  // @ts-expect-error nobody can sign in
  createAuth({ ...options, oauth: {} })
  // @ts-expect-error nobody can sign in
  createAuth({ ...options, oauth: { google: { ...google, enabled: false } } })

  createAuth({ database, oauth: { google }, password: undefined, signinCode: undefined })
}
