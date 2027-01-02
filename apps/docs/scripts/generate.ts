import { mkdirSync, readFileSync, writeFileSync, readdirSync, unlinkSync } from "node:fs"
import { resolve } from "node:path"
import {
  API,
  isUnionType,
  SymbolFlags,
  type Type,
  TypeFormatFlags,
  type StringLiteralType
} from "typescript/sync"
import {
  isFunctionDeclaration,
  isInterfaceDeclaration,
  isMethodSignatureDeclaration,
  isPropertySignatureDeclaration
} from "typescript/ast"
import {
  actionRules,
  getSessionIdKey,
  sessionTokenCookieNames,
  type ActionOption,
  type ActionName,
  type SessionTokenKey,
  type TwoFactorStartingAction
} from "../../../packages/auth/src/action_definitions"
import { generateSQL } from "../../../packages/auth/src/schema"
import { flows, type Flow } from "../src/lib/flows"
import { messages } from "../src/lib/messages"

const base = "../../packages/auth/src/"
const example = "../../examples/tanstack-start-d1/src/"
const reference = "content/docs/reference"
for (const dir of [reference + "/action", "src/generated", "public/examples"])
  mkdirSync(dir, { recursive: true })
for (const name of readdirSync(reference + "/action"))
  if (name.endsWith(".mdx")) unlinkSync(reference + "/action/" + name)

const read = (file: string) => readFileSync(file, "utf8")

const json = (name: string, data: unknown) =>
  writeFileSync("src/generated/" + name + ".json", JSON.stringify(data))

const api = new API()

const program = api.createProgram(
  [
    resolve(base + "index.ts"),
    resolve(base + "action_hints.ts"),
    resolve(example + "lib/webauthn.ts")
  ],
  { strict: true, skipLibCheck: true, types: [] }
)

const checker = program.getProject().checker

// Sign-up and account registration use the same browser prompt as the example app.
const webauthn = program.getSourceFile(resolve(example + "lib/webauthn.ts"))!

const creation = ["decodeBase64", "createPasskeyCredential"].map((name) => {
  const fn = webauthn.statements.find(
    (node) => isFunctionDeclaration(node) && node.name?.getText() === name
  )

  if (!fn) throw Error("Missing example function " + name)
  return fn.getText()
})

// The example app has its own display name. Give readers a placeholder to replace.
const nameApp = (source: string) => source.replace('rp: { name: "auth.ts"', 'rp: { name: "My app"')
writeFileSync("src/generated/create-passkey.txt", nameApp(creation.join("\n\n")))

// The configurator has the whole file.
json("webauthn", nameApp(webauthn.text.trim()))

function members(file: string, name: string) {
  const source = program.getSourceFile(resolve(base + file + ".ts"))!

  const declaration = source.statements.find(
    (node) => isInterfaceDeclaration(node) && node.name.text === name
  )

  if (!declaration || !isInterfaceDeclaration(declaration)) throw Error("Missing " + name)
  return declaration.members.filter(
    (member) => isMethodSignatureDeclaration(member) || isPropertySignatureDeclaration(member)
  )
}

const actionRoot = "/docs/reference/action/"

const mdx = (slug: string, title: string, description: string, body: string) => {
  const front =
    "---\ntitle: " +
    JSON.stringify(title) +
    "\ndescription: " +
    JSON.stringify(description) +
    "\n---\n\n"

  writeFileSync(reference + "/" + slug + ".mdx", front + body + "\n")
}

const fence = (s: string, lang = "ts") => "\n\n```" + lang + "\n" + s.trim() + "\n```\n\n"
const inline = (code: string) => "`" + code + "`"

const hints = new Map(
  members("action_hints", "ActionHints").map((m) => [
    m.name!.getText(),
    m.getFullText().match(/\/\*\* (.+) \*\//)?.[1]
  ])
)

const actionLink = (a: string) => "[" + inline(a) + "](" + actionRoot + a + ")"
const guideEntries: [string, Flow][] = Object.entries(flows)

const twoFactorEnabled = (option: string) =>
  inline(option) +
  ", unless " +
  inline("enabled: false") +
  " [pauses it](/docs/account/two-factor#pause-it)"

const optionNames: Record<ActionOption, string> = {
  username: "[username](/docs/account/username)",
  accountSwitching: "[session.accountSwitching](/docs/sessions/account-switching)",
  applicationActions: "[applicationActions](/docs/account/application-actions)",
  emailAddress: "emailAddress",
  phoneNumber: "phoneNumber",
  signupEmailAddress: "[email sign-up](/docs/sign-up/email)",
  signupPhoneNumber: "[phone sign-up](/docs/sign-up/phone)",
  signinEmailCode: inline("signinCode") + " with " + inline("emailAddress"),
  signinPhoneCode: inline("signinCode") + " with " + inline("phoneNumber"),
  passwordResetEmailCode: inline("password.reset") + " with " + inline("emailAddress"),
  passkeyOnly: "[passkey.allowPasskeyOnly](/docs/account/passkey-only)",
  recoveryCodes:
    "[passkey.allowPasskeyOnly](/docs/account/passkey-only) or [password.twoFactor](/docs/account/two-factor)",
  passwordResetPhoneCode: inline("password.reset") + " with " + inline("phoneNumber"),
  identityVerification: "[identity checks](/docs/account/verify)",
  identityVerificationEmailCode: "[identity checks by email](/docs/account/verify)",
  identityVerificationPhoneCode: "[identity checks by text](/docs/account/verify)",
  twoFactor: "[password.twoFactor](/docs/account/two-factor)",
  twoFactorEmailCode: inline("password.twoFactor.emailAddress"),
  twoFactorPhoneCode: inline("password.twoFactor.phoneNumber"),
  twoFactorTOTP: inline("password.twoFactor.totp"),
  allowRememberDevice:
    "[password.twoFactor.allowRememberDevice](/docs/account/two-factor#remember-a-device)",
  twoFactorRegistration: twoFactorEnabled("password.twoFactor"),
  twoFactorRegistrationEmailCode: twoFactorEnabled("password.twoFactor.emailAddress"),
  twoFactorRegistrationPhoneCode: twoFactorEnabled("password.twoFactor.phoneNumber"),
  twoFactorRegistrationTOTP: twoFactorEnabled("password.twoFactor.totp")
}

const identifierLabels: Record<string, string> = {
  emailAddress: "Email",
  phoneNumber: "Phone",
  username: "Username",
  sessionId: "One device",
  allOtherDevices: "All other devices",
  remove: "Remove it",
  destinations: "Custom destinations"
}

const optionalInputs: Record<string, { title: string; note: string; value?: boolean }> = {
  rememberDevice: {
    title: "Remember this device",
    note: "Set [allowRememberDevice](/docs/account/two-factor#remember-a-device) to use this. It's ignored when resetting a password."
  },
  forgetDevice: {
    title: "Forget this device",
    note: "The next sign-in with a password asks for the [second step](/docs/account/two-factor#remember-a-device) again. You can combine it with `sessionId`."
  },
  rememberMe: {
    title: "Don't stay signed in",
    note: "Optional, and `true` if you leave it out. With `false`, the browser usually [deletes the cookie when it closes](/docs/sign-in/remember-me).",
    value: false
  }
}

// The error has the ID of the second step.
const twoFactorStartingActions: Record<TwoFactorStartingAction, true> = {
  sign_in: true,
  verify_password_reset_email_code: true,
  verify_password_reset_phone_code: true
}

const validateFunctions = members("index", "Auth")
  .map((member) => member.name!.getText())
  .filter((name) => name.startsWith("validateRequest"))

// Such as "validateRequestSignupSessionToken". The one for password resets has a shorter name.
function getValidateFunction(token: string): string {
  const name = "validateRequest" + token.replace("passwordResetSession", "passwordReset")
  const found = validateFunctions.find((other) => other.toLowerCase() === name.toLowerCase())
  if (!found) throw Error("Missing the function for " + token)
  return found
}

const actions = Object.fromEntries(
  members("action_definitions", "Actions").map((member) => {
    const name = member.name!.getText() as ActionName
    const description = hints.get(name)
    if (!description) throw Error("Missing signature help for " + name)
    const type = checker.getTypeAtLocation(member)

    const prop = (key: string) =>
      checker.getTypeOfSymbolAtLocation(checker.getPropertyOfType(type, key)!, member)

    const fields = (shape: Type) => checker.getPropertiesOfType(shape).map((p) => p.name)
    const tokens = new Set<string>(Object.keys(sessionTokenCookieNames))

    // The client sends and gets the ID of a pending session in place of its token.
    const getPublicName = (key: string) =>
      tokens.has(key) ? getSessionIdKey(key as SessionTokenKey) : key

    const inputs = fields(prop("values"))
      .map(getPublicName)
      .filter((key) => key !== null)
      .sort((a, b) => Number(b.endsWith("SessionId")) - Number(a.endsWith("SessionId")))

    const output = prop("result")

    const outputs = checker.getPropertiesOfType(output).flatMap((p) => {
      const name = getPublicName(p.name)
      if (name === null) return []

      // Readers can't import the package's own names for unions, so this writes the values.
      const type = checker.typeToString(
        checker.getTypeOfSymbolAtLocation(p, member),
        member,
        TypeFormatFlags.InTypeAlias | TypeFormatFlags.NoTruncation
      )

      return p.flags & SymbolFlags.Optional
        ? name + "?: " + type.replace(/ \| undefined$/, "")
        : name + ": " + type
    })

    const error = prop("errorCode")

    const errors = (isUnionType(error) ? error.getTypes() : [error]).map(
      (t) => (t as StringLiteralType).value
    )

    const reads = fields(prop("values")).filter((k) => tokens.has(k))
    const writes = fields(output).filter((k) => tokens.has(k))

    const guides = guideEntries.filter(
      ([, f]) =>
        Object.values(f.paths).some((path) => path.includes(name)) || f.related?.includes(name)
    )

    if (!guides.length) throw Error("Missing walkthrough for " + name)

    const next = new Set(
      guides.flatMap(([, f]) =>
        Object.values(f.paths).flatMap((path) => {
          const i = path.indexOf(name)
          return i >= 0 && path[i + 1] ? [path[i + 1]] : []
        })
      )
    )

    const { methods, options } = actionRules[name]
    const identifiers = Object.keys(identifierLabels).filter((key) => inputs.includes(key))
    const multiple = identifiers.length > 1

    // Sending null removes the current value.
    const nullable = checker
      .getPropertiesOfType(prop("values"))
      .find((p) =>
        checker.typeToString(checker.getTypeOfSymbolAtLocation(p, member)).includes("null")
      )?.name

    const optional = name === "sign_out"
    const choices = Object.keys(optionalInputs).filter((key) => inputs.includes(key))
    const destinations = ["redirectURL", "errorURL"].filter((key) => inputs.includes(key))

    const ids = nullable
      ? ["", "remove"]
      : multiple
        ? [...identifiers, ...choices]
        : optional
          ? ["", ...identifiers, ...choices]
          : destinations.length
            ? ["", "destinations", ...choices]
            : ["", ...choices]

    const calls = ids.map((id) => {
      const args = inputs.filter(
        (k) =>
          ((!multiple && !optional) ||
            !identifiers.includes(k) ||
            k === id ||
            (multiple && choices.includes(id) && k === identifiers[0])) &&
          (id === "destinations" || !destinations.includes(k)) &&
          (id === k || !choices.includes(k))
      )

      const call =
        'await authClient.sendAction("' +
        name +
        '"' +
        (args.length
          ? ", {\n  " +
            args
              .map((k) =>
                k === "allOtherDevices" || choices.includes(k)
                  ? k + ": " + (optionalInputs[k]?.value ?? true)
                  : id === "remove" && k === nullable
                    ? k + ": null"
                    : k
              )
              .join(",\n  ") +
            "\n}"
          : "") +
        ")"

      return { id, call, args }
    })

    const list = (items: string[]) => items.map(inline).join(" or ")
    const linked = guides.map(([slug, f]) => "[" + f.title + "](/docs/" + slug + ")")

    const prerequisites = [
      methods ? "Method · " + list([...methods]) : "",
      options ? "Configuration · " + options.map((option) => optionNames[option]).join(" or ") : "",
      reads.length
        ? "The browser sends " +
          reads
            .map((k) => inline(sessionTokenCookieNames[k as keyof typeof sessionTokenCookieNames]))
            .join(", ") +
          "."
        : ""
    ].filter(Boolean)

    const nextStep =
      name === "check_username_availability"
        ? "\n\nIf " +
          inline("result.values.available") +
          " is false, ask for another name. Otherwise, a signed-in user can call " +
          actionLink("set_username") +
          "."
        : next.size
          ? "\n\nContinue with " +
            Array.from(next, actionLink).join(" or ") +
            ", depending on the flow."
          : ""

    const errorList = errors.map((e) => {
      const label = messages[e as keyof typeof messages]
      if (!label) throw Error("Missing message for " + e)
      return "| " + inline(e) + " | " + label + " |"
    })

    mdx(
      "action/" + name,
      name,
      description,
      "Part of " +
        linked.join(", ") +
        ".\n\n## Request\n\n" +
        prerequisites.join("\n\n") +
        "\n\n" +
        (multiple
          ? name === "start_session_deletion"
            ? "Supply exactly one of these.\n\n"
            : "Supply exactly one identifier.\n\n"
          : "") +
        calls
          .map(
            ({ id, call }) =>
              (id
                ? "### " +
                  (optionalInputs[id]?.title ??
                    (optional ? "Another account" : identifierLabels[id]))
                : "") +
              (optionalInputs[id] ? "\n\n" + optionalInputs[id].note : "") +
              (id === "sessionId" && optional
                ? "\n\nEnable [account switching](/docs/sessions/account-switching) to sign out an account in this browser that isn't active."
                : "") +
              (id === "destinations"
                ? "\n\nBoth are optional. Each one is `/` if you leave it out. [Where people come back](/docs/sign-in/oauth#add-the-button)"
                : "") +
              (id === "username"
                ? "\n\nEnable [usernames](/docs/account/username) to use this form."
                : "") +
              fence("const result = " + call)
          )
          .join("") +
        (name === "start_password_reset"
          ? "For username resets, [choose the verification screen on the server](/docs/account/reset#reset-by-username) and hide the destination.\n\n"
          : "") +
        reads
          .flatMap((token) => {
            const id = getPublicName(token)
            if (id === null) return []
            const validate = getValidateFunction(token)

            return [
              inline(id) +
                " says which one the page shows. " +
                (id === "twoFactorVerificationSessionId"
                  ? "The " + inline("two_factor_required") + " result has the ID"
                  : "The action that starts it returns the ID") +
                ", and [" +
                inline(validate) +
                "](/docs/reference/server#" +
                validate.toLowerCase() +
                ") has it as " +
                inline(token.replace(/Token$/, "") + ".id") +
                ". If another tab has started a newer one since, you get " +
                inline("conflict") +
                " and nothing changes. [Several tabs](/docs/sessions#several-tabs)\n\n"
            ]
          })
          .join("") +
        "## Success\n\n" +
        (outputs.length
          ? "Read " +
            inline("result.values") +
            " after checking " +
            inline("result.ok") +
            "." +
            fence(
              outputs.join().length < 80
                ? "type Values = { " + outputs.join("; ") + " }"
                : "type Values = {\n  " +
                    outputs.join("\n  ").replaceAll(/(?: \|)? "/g, '\n    | "') +
                    "\n}"
            )
          : "The action returns " +
            inline("{ ok: true, requestId: string, values: {} }") +
            ". No extra fields are needed.") +
        (writes.length
          ? "\n\nThe server manages " +
            writes
              .map((k) =>
                inline(sessionTokenCookieNames[k as keyof typeof sessionTokenCookieNames])
              )
              .join(", ") +
            " when applicable."
          : "") +
        nextStep +
        "\n\n## Errors\n\n| " +
        inline("result.errorCode") +
        " | Suggested message |\n|---|---|\n" +
        errorList.join("\n") +
        (name in twoFactorStartingActions
          ? "\n\nWith " +
            inline("two_factor_required") +
            ", the result also has " +
            inline("twoFactorVerificationSessionId") +
            ". Send it with the actions of the [second step](/docs/sign-in/two-factor)."
          : "") +
        "\n\n[Handling errors and HTTP failures](/docs/reference/errors)"
    )

    const startsSecondStep = name in twoFactorStartingActions
    return [name, { description, outputs, errors, calls, startsSecondStep }]
  })
)

json("actions", actions)
json("count", Object.keys(actions).length)

const serverGroups: Record<string, string[]> = {
  Requests: [],
  Users: [],
  Sessions: [],
  Passkeys: [],
  OAuth: [],
  "Application actions": [],
  Maintenance: []
}

for (const m of members("index", "Auth")) {
  const name = m.name!.getText()
  const signature = m.getText()

  const note =
    name.startsWith("validateRequest") && name.endsWith("Token")
      ? "Read and validate the matching cookie on the server. Catch " +
        inline("Invalid" + name.slice("validateRequest".length) + "Error") +
        " and restart the corresponding flow. Keep the returned token on the server."
      : (name.startsWith("get") && name.endsWith("Address")) || name.endsWith("PhoneNumber")
        ? "Look up the destination for the current step using the ID from its validated session. Handle " +
          inline("ItemNotFoundError") +
          " if the record is gone."
        : (
            {
              handleRequest:
                "Mount this handler on the auth route for actions and OAuth callbacks. [Installation](/docs/installation)",
              cleanDatabase:
                "Run from a daily scheduler to delete expired rows. Sessions can be deleted two hours after they expire, because a request that is still running can extend them. A failed run rejects so the host can report it.",
              startApplicationAction:
                "Ask the user to confirm one operation of your own. Call it in a POST request, after checking that they may do it. Leave out operationId to get a new one, or pass the ID of the details you saved. The operation ID is returned either way. [Confirm your own actions](/docs/account/application-actions)",
              completeApplicationAction:
                "Finish a confirmed operation, once. Call it in a POST request right before your own work, with the operation ID the page showed. Handle InvalidApplicationActionSessionTokenError by starting again and IdentityNotVerifiedError by returning to the identity page.",
              getUser:
                "Read a user by ID. Email, phone, username, displayUsername, name and picture can be null. createdAt and updatedAt are dates, and [updatedAt](/docs/database#change-users-in-your-own-code) is when the user’s row last changed. passkeyOnly says whether the account [only allows passkeys](/docs/account/passkey-only). twoFactorEnabled says whether the account uses [two-step verification](/docs/account/two-factor). [Username fields](/docs/account/username) explain which spelling to display. Only return the fields the UI needs.",
              getUserSessions:
                "List the unexpired sessions of an authenticated user, last used first. It never returns secrets. [List devices](/docs/sessions/devices)",
              validateRequestSessionJWT:
                "Get the session of the user who sent the request, and only read the database when the last check was more than 5 minutes ago, or your jwt.expirationTime. Someone who was signed out from elsewhere can pass for that long. Catch " +
                inline("InvalidSessionTokenError") +
                ". It needs jwt and setCookie. [Session JWTs](/docs/sessions/jwt)",
              createSessionJWT:
                "Create a JWT with the session in it, for another service. It lasts 5 minutes, or your jwt.expirationTime. Pass the session from validateRequestSessionToken. This throws InvalidSessionTokenError if the session's expiresAt has passed. It doesn't read the database, so it can't tell if the user was signed out since. The jwt option has the defaults, and each call can replace them. [Send a JWT to another service](/docs/sessions/jwt#send-a-jwt-to-another-service)",
              validateSessionJWT:
                "Check a JWT from createSessionJWT and get the session in it, without reading the database. Catch " +
                inline("InvalidSessionJWTError") +
                ". The jwt option has the defaults, and each call can replace them. [Check it in your own apps](/docs/sessions/jwt#check-it-in-your-own-apps)",
              getJWKS:
                "Get the public keys that " +
                inline("/api/auth/jwks.json") +
                " has, to serve them from somewhere else. It needs jwt with RS256. [Host the keys somewhere else](/docs/sessions/jwt#host-the-keys-somewhere-else)",
              getDeviceSessions:
                "List the accounts signed in on the browser that sent the request, the active one first. It never returns secrets and doesn’t extend the sessions. Without [account switching](/docs/sessions/account-switching) it returns the current account only.",
              deleteUserSessions:
                "Sign a user out on every device and forget their [remembered devices](/docs/account/two-factor#remember-a-device). Check that the caller is allowed to first. The user can sign in again. [Sign out everywhere](/docs/sessions/everywhere#from-your-server)",
              deleteAllSessions:
                "Sign every user out on every device, deleting all session-bound verifications and [remembered devices](/docs/account/two-factor#remember-a-device). Check that the caller is allowed to first. [Sign out everywhere](/docs/sessions/everywhere#sign-every-user-out-incident-response)",
              getUserPasskeys:
                "List registered passkeys for an authenticated user. Return only the IDs and names to the UI. It’s empty if you never turned on passkeys.",
              getUserTwoFactorMethods:
                "List the methods an authenticated user set up for [two-step verification](/docs/account/two-factor#show-whats-set-up): totp, email_code or phone_code. It includes ones you no longer offer. Never show it before the password is right.",
              getUserRecoveryCodeCount:
                "Count the unused recovery codes. Show a warning when few are left. The codes themselves can’t be read. It’s 0 without [allowPasskeyOnly](/docs/account/passkey-only) or [twoFactor](/docs/account/two-factor). [Recovery codes](/docs/account/recovery-codes)",
              getUserPasskeyCount:
                "Check the number of registered passkeys before displaying the add button. It’s 0 if you never turned on passkeys.",
              getPasskey:
                "Read a passkey by ID. Check its user ID against the current user before displaying it.",
              getUserOAuthAccounts:
                "List the current user’s provider accounts and stored labels. It’s empty if you never added a provider.",
              getOAuthAccount:
                "Return one connection’s metadata. Check ownership before displaying it.",
              getOAuthAccessToken:
                "Read the provider token on the server, refreshing if needed. Handle InvalidOAuthAccessTokenError by offering provider sign-in again.",
              getOAuthUser:
                "Fetch current provider data, refresh the stored label and fill empty profile fields. Custom fields are returned but never stored.",
              getWebauthnAuthenticatorName:
                "Suggest a label from an authenticator ID. Returns null if unrecognized.",
              createPasskeySigninAttempt:
                "Create a passkey sign-in attempt and challenge for the browser that sent the request. Without setCookie, add its headers to your response. It throws without the [passkey](/docs/sign-in/passkey) option. Each call writes a database row without per-IP rate limiting, so prefer calling " +
                inline("start_passkey_signin") +
                " lazily on the client rather than calling this in an unauthenticated GET loader. [Passkey sign-in](/docs/sign-in/passkey)"
            } as Record<string, string>
          )[name]

  if (!note) throw Error("Missing server docs " + name)

  const resetNote =
    name === "validateRequestPasswordResetToken" || name.startsWith("getPasswordResetUser")
      ? " If " +
        inline("passwordResetSession.startedWithUsername") +
        " is true, [hide the destination](/docs/account/reset#reset-by-username)."
      : ""

  let group = "Users"
  if (name === "handleRequest") group = "Requests"
  else if (name.includes("ApplicationAction")) group = "Application actions"
  else if (name === "cleanDatabase") group = "Maintenance"
  else if (
    name.startsWith("validateRequest") ||
    name === "createSessionJWT" ||
    name === "validateSessionJWT" ||
    name === "getJWKS" ||
    name === "getUserSessions" ||
    name === "getDeviceSessions" ||
    name === "deleteUserSessions" ||
    name === "deleteAllSessions" ||
    name.endsWith("Address") ||
    name.endsWith("PhoneNumber")
  )
    group = "Sessions"
  else if (name.includes("OAuth")) group = "OAuth"
  else if (name.includes("Passkey") || name.includes("RecoveryCode") || name.includes("Webauthn"))
    group = "Passkeys"

  serverGroups[group].push(
    "### " + name + "\n\n" + note + resetNote + fence("interface Auth {\n  " + signature + "\n}")
  )
}

api.close()

mdx(
  "server",
  "Server functions",
  "Methods on the auth object returned by createAuth.",
  "Call these functions in server code. Signatures below show parameters and return types. [Read the current user](/docs/sessions/current) for a complete loader.\n\nYour " +
    inline("auth") +
    " only has the functions for what you’ve configured. This page lists all of them. With " +
    inline("enabled: false") +
    ", you can still get what’s in the database, but the functions for pages that no longer work are gone.\n\nIf TypeScript can’t tell what your options turn on, " +
    inline("auth") +
    " keeps every function that might be needed. One for a feature that was never on acts as if there is nothing saved: lists are empty, counts are 0, looking something up by ID throws " +
    inline("ItemNotFoundError") +
    " and reading a cookie throws its usual error.\n\n## Pass auth to a helper\n\n" +
    inline("Auth") +
    " is the type with every function, so your " +
    inline("auth") +
    " usually doesn’t fit it. In a helper that several apps share, name the functions it needs instead. Use " +
    inline("Partial") +
    " for the ones that some of the apps don’t have:" +
    fence(
      'import type { Auth } from "@auth-ts/auth"\n\ntype UserAuth = Pick<Auth, "getUser"> & Partial<Pick<Auth, "getUserPasskeys">>\n\nexport async function exportUser(auth: UserAuth, userId: string) {\n  const user = await auth.getUser(userId)\n  const passkeys = (await auth.getUserPasskeys?.(userId)) ?? []\n  return { emailAddress: user.emailAddress, passkeys: passkeys.map(({ name }) => name) }\n}'
    ) +
    "In a single app, " +
    inline("typeof auth") +
    " is enough. To get every function, give your options the type " +
    inline("AuthOptions") +
    " before you pass them to " +
    inline("createAuth") +
    ".\n\n" +
    Object.entries(serverGroups)
      .map(([group, methods]) => "## " + group + "\n\n" + methods.join(""))
      .join("")
)

const requestFailureExample = `import { AuthRequestError } from "@auth-ts/auth/client"
import { authClient } from "./auth-client"
import { getErrorMessage } from "./messages"

export async function sendCode(emailAddress: string) {
  try {
    const result = await authClient.sendAction("start_email_code_signin", { emailAddress })
    if (!result.ok) return getErrorMessage(result.errorCode)

    window.location.assign("/sign-in/verify-email-code")
  } catch (error) {
    console.error(error)

    return error instanceof AuthRequestError && error.status === 429
      ? "Too many requests. Wait a moment and try again."
      : "Check your inbox before you ask for another code."
  }
}`

const requestFailureGuide = `To use this for every form, copy [\`runAction\`](/docs/first-sign-in#handle-failed-requests).

## When a request fails

| What happened | \`sendAction\` throws |
|---|---|
| The response isn't 2xx | \`AuthRequestError\`, with the HTTP \`status\` |
| No response, such as when the connection drops or the request is aborted | The error from \`fetch\` |
| The response isn't JSON, such as a page from a proxy | A \`SyntaxError\` |
| The response is JSON, but not an action result, such as from another route | A \`TypeError\` |

None of them has a \`requestId\`. \`fetch\` also throws a \`TypeError\` when the connection drops, so handle both the same way. If you pass your own \`fetch\` and it throws, you get that error.

**Check before you send an action again.** The action may have worked even though its answer got lost, a proxy gave up and sent a 5xx, or something replaced the answer with its own. Sending it again can then return an error or send a second code. Load the page again, or see if they're signed in. The same goes for \`unexpected_error\`.

If auth.ts itself refuses a request, nothing has changed yet. These are its statuses:

| Status | Why | What to do |
|---|---|---|
| \`400\` | The action is off, doesn't exist or got the wrong values | Fix your code or configuration. [The terminal says why](/docs/production/logging#refused-actions-during-development) during development |
| \`403\` | The request isn't from your own site or one in \`trustedOrigins\` | Check [\`trustedOrigins\`](/docs/production/several-apps), and that your proxy keeps the \`Sec-Fetch-Site\` and \`Origin\` headers |
| \`404\` | There's nothing at that address | Set the same \`basePath\` in \`createAuth\` and \`createAuthClient\` |
| \`415\` | The body isn't sent as JSON | Check your own \`fetch\` |
| \`429\` | Too many requests from one IP address | Wait a moment and try again |

When an app calls an auth server on another origin, the browser can hide the status. You then get the error from \`fetch\`.

## Two kinds of rate limit

- **\`result.errorCode === "rate_limited"\`** is the limit of one action, such as five wrong passwords. It's a normal result with a \`requestId\`.
- **\`error.status === 429\`** is the limit for all requests from an IP address. It's an \`AuthRequestError\`, without a \`requestId\`.

See [all limits](/docs/production/rate-limits).

`

mdx(
  "errors",
  "Error codes",
  "Show actionable messages, handle expired steps and distinguish transport failures.",
  "Check " +
    inline("result.ok") +
    " before reading " +
    inline("result.values") +
    ". Either way, " +
    inline("result.requestId") +
    " is the ID your server [logs](/docs/options) with an unexpected error. A normal rejection gives you a typed " +
    inline("errorCode") +
    ". If the request itself fails, there is no result and " +
    inline("sendAction") +
    " throws. OAuth callbacks return redirect errors instead.\n\n## Handle both cases" +
    fence(requestFailureExample) +
    requestFailureGuide +
    "## Message dictionary\n\nCopy this into " +
    inline("messages.ts") +
    ". Adapt the messages for your UI. An expired sign-in should return to sign-in. An expired account change should restart just that change." +
    fence(read("src/lib/messages.ts")) +
    "## Lookup\n\n| Code | Suggested message |\n|---|---|\n" +
    Object.entries(messages)
      .map(([key, value]) => "| " + inline(key) + " | " + value + " |")
      .join("\n")
)

const sql = generateSQL({
  dialect: "sqlite",
  emailAddress: true,
  phoneNumber: true,
  username: true,
  ipCountry: true,
  passkeyOnly: true,
  twoFactor: true,
  twoFactorTOTP: true,
  authMethods: { password: true, passkey: true, signinCode: true, oauth: true },
  rateLimitsInDatabase: true
})

mdx(
  "database",
  "Database tables",
  "The full SQLite schema with every method, a country header and database rate limits.",
  "Generate your own [database schema](/docs/database) for your selected methods, dialect and naming options. This reference uses the defaults. Dates are stored as Unix milliseconds. On Postgres they are `TIMESTAMPTZ(3)`, and `reset_at` in `rate_limit` is still a number. See [how dates are saved](/docs/database#how-dates-are-saved). SQLite has no booleans, so flags such as `passkey_only` are `0` or `1`. On Postgres they are `BOOLEAN`. MongoDB has collections instead. See [how records are stored](/docs/database#how-records-are-stored).\n\n" +
    sql
      .split(/(?=CREATE TABLE )/)
      .map((part) => "## " + part.split(" ")[2] + fence(part, "sql"))
      .join("")
)

const authSource = read(example + "lib/auth.ts")

const providers = Object.fromEntries(
  ["google", "github"].map((k) => {
    const start = authSource.indexOf("    " + k + ": {")
    const end = authSource.indexOf("\n    }", start)
    if (start < 0 || end < 0) throw Error("Cannot find provider " + k)
    return [
      k,
      authSource
        .slice(start, end + 6)
        .replace(/ +enabled: Boolean\(.+\),\n/, "")
        .replaceAll(' ?? ""', "!")
    ]
  })
)

json("providers", providers)

for (const name of new Set(guideEntries.flatMap(([, f]) => f.files))) {
  writeFileSync(
    "public/examples/" + name.replaceAll("/", "-") + ".txt",
    read(example + "routes/" + name + ".tsx")
  )
}
