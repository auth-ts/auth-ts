import { spawnSync } from "node:child_process"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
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
import { createConsumerApp, emitAndUseDeclarations, runTypeScript } from "./helpers/consumer_app"

const root = resolve(import.meta.dirname, "..")

// Builds the package and runs TypeScript nine times, which took over 30 seconds on GitHub.
// tests/typescript/versions.ts compiles the same app with the other versions that we support.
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

    await createConsumerApp(dir)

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

    const [loose, exact, merging] = await Promise.all([
      emitAndUseDeclarations(tsc, dir, { exact: false, outDir: "loose" }),
      emitAndUseDeclarations(tsc, dir, { exact: true, outDir: "exact" }),
      runTypeScript(tsc, dir, ["--project", "tsconfig.merging.json"])
    ])

    expect(loose.output).toBe("")
    expect(loose.status).toBe(0)
    expect(exact.output).toBe("")
    expect(exact.status).toBe(0)
    expect(merging).toEqual({ status: 0, output: "" })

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

    const client = await readFile(join(dir, "loose/client.d.ts"), "utf8")
    const server = await readFile(join(dir, "loose/auth.d.ts"), "utf8")
    const wrapper = await readFile(join(dir, "loose/wrapper.d.ts"), "utf8")
    expect(await readFile(join(dir, "exact/wrapper.d.ts"), "utf8")).toContain("withJWT")
    expect(wrapper).toContain("(options: Options) => ConfiguredAuth<Options")
    expect(server).toContain(".ConfiguredAuth<")
    expect(server).toContain("SignupInfo")
    expect(server).toContain("SigninCompletedInfo")
    expect(server).toContain("session: SessionOptions")
    expect(server).toContain('readonly ["export_data", "delete_project"]')
    expect(client.match(/TypedAuthClient/g)).toHaveLength(2)
    const send = await readFile(join(dir, "loose/send.d.ts"), "utf8")
    expect(send).toContain("ActionInputParameter<A, import(")
    expect(send).toContain('createSend: <T>() => import("@auth-ts/auth/client").SendAction<T>')
    // The package keeps these to itself, so apps can't start to depend on them.
    expect(send).not.toMatch(/\b(Actions|ActionValues|SessionTokenKey|ActionIdentifiers)\b/)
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
