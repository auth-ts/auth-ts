import { execFileSync, spawn, spawnSync } from "node:child_process"
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  utimes,
  writeFile
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { parseEnv } from "node:util"
import type { JwtAlgorithm } from "@auth-ts/core"
import { createAuth, importSigningKey } from "@auth-ts/core"
import { createMemoryDatabase } from "@auth-ts/core/testing"
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from "jose"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Jwks } from "../src/keygen"
import { keygen } from "../src/keygen"
import { existingEnvNames, writeEnvFile } from "../src/write"

let directory: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "auth-ts-keygen-"))
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

async function existingKey(algorithm: JwtAlgorithm = "ES256") {
  const { privateKeyPem, jwks } = await keygen({ algorithm })
  const escaped = privateKeyPem.trimEnd().replace(/\n/g, "\\n")
  const body = privateKeyPem.split("\n")[1] ?? ""
  return { privateKeyPem, escaped, body, jwks }
}

function serverFor(privateKeyPem: string, alg: JwtAlgorithm = "ES256") {
  return createAuth({
    database: createMemoryDatabase(),
    guest: true,
    jwt: { privateKey: privateKeyPem, alg },
    logLevel: "silent"
  })
}

const assignmentFixtures = [
  {
    name: "plain",
    source: 'JWT_PRIVATE_KEY="original"\n',
    replaced: 'JWT_PRIVATE_KEY="replacement"\n'
  },
  {
    name: "export",
    source: 'export JWT_PRIVATE_KEY="original"\n',
    replaced: 'export JWT_PRIVATE_KEY="replacement"\n'
  },
  {
    name: "indentation",
    source: '\t  JWT_PRIVATE_KEY="original"\n',
    replaced: '\t  JWT_PRIVATE_KEY="replacement"\n'
  },
  {
    name: "spacing",
    source: 'JWT_PRIVATE_KEY \t=  "original"\n',
    replaced: 'JWT_PRIVATE_KEY \t=  "replacement"\n'
  },
  {
    name: "combined formatting and CRLF",
    source: '\t export JWT_PRIVATE_KEY = "original" # old key\r\n',
    replaced: '\t export JWT_PRIVATE_KEY = "replacement"\r\n'
  },
  {
    name: "multiline double quotes",
    source: 'export JWT_PRIVATE_KEY="first\nsecond"\n',
    replaced: 'export JWT_PRIVATE_KEY="replacement"\n'
  },
  {
    name: "multiline single quotes",
    source: "JWT_PRIVATE_KEY='first\nsecond'\n",
    replaced: 'JWT_PRIVATE_KEY="replacement"\n'
  },
  {
    name: "multiline backticks",
    source: "JWT_PRIVATE_KEY=`first\nsecond`\n",
    replaced: 'JWT_PRIVATE_KEY="replacement"\n'
  },
  {
    name: "duplicates",
    source: 'JWT_PRIVATE_KEY="first"\r\nexport JWT_PRIVATE_KEY = "second"\r\n',
    replaced:
      'JWT_PRIVATE_KEY="replacement"\r\nexport JWT_PRIVATE_KEY = "replacement"\r\n'
  }
]

const emptyAssignments = [
  "JWT_PRIVATE_KEY=\n",
  'JWT_PRIVATE_KEY=""\n',
  "JWT_PRIVATE_KEY=''\n",
  "JWT_PRIVATE_KEY = \r\n",
  "JWT_PRIVATE_KEY= # set by keygen\n"
]

describe("env assignments", () => {
  it.each(assignmentFixtures)(
    "preserves $name without replacement approval",
    async ({ source }) => {
      const path = join(directory, "keys.fixture")
      const original = `OTHER="keep"\n# keep this comment\n${source}LAST=keep\n`
      await writeFile(path, original)

      expect(Object.hasOwn(parseEnv(original), "JWT_PRIVATE_KEY")).toBe(true)
      expect(
        await existingEnvNames(path, ["JWT_PRIVATE_KEY", "OTHER", "MISSING"])
      ).toEqual(["JWT_PRIVATE_KEY", "OTHER"])
      await writeEnvFile(path, { JWT_PRIVATE_KEY: '"replacement"' })
      expect(await readFile(path, "utf8")).toBe(original)
    }
  )

  it.each(assignmentFixtures)(
    "replaces every $name assignment when approved",
    async ({ source, replaced }) => {
      const path = join(directory, "keys.fixture")
      const before = 'OTHER="keep"\n# keep this comment\n'
      const after = "LAST=keep\n"
      await writeFile(path, before + source + after)

      await writeEnvFile(path, { JWT_PRIVATE_KEY: '"replacement"' }, [
        "JWT_PRIVATE_KEY"
      ])
      const contents = await readFile(path, "utf8")
      expect(contents).toBe(before + replaced + after)
      expect(parseEnv(contents).JWT_PRIVATE_KEY).toBe("replacement")
    }
  )

  it.each(emptyAssignments)(
    "writes over an empty assignment without approval: %j",
    async (source) => {
      const path = join(directory, "keys.fixture")
      await writeFile(path, `OTHER=keep\n${source}LAST=keep\n`)

      expect(Object.hasOwn(parseEnv(source), "JWT_PRIVATE_KEY")).toBe(true)
      expect(parseEnv(source).JWT_PRIVATE_KEY).toBe("")
      expect(await existingEnvNames(path, ["JWT_PRIVATE_KEY"])).toEqual([])
      expect(
        await writeEnvFile(path, { JWT_PRIVATE_KEY: '"replacement"' })
      ).toEqual(["JWT_PRIVATE_KEY"])
      const contents = await readFile(path, "utf8")
      expect(contents.match(/JWT_PRIVATE_KEY/g)).toHaveLength(1)
      expect(parseEnv(contents)).toEqual({
        OTHER: "keep",
        JWT_PRIVATE_KEY: "replacement",
        LAST: "keep"
      })
    }
  )

  it("keeps a name set when any of its assignments has a value", async () => {
    const path = join(directory, "keys.fixture")
    const source = 'JWT_PRIVATE_KEY=""\nJWT_PRIVATE_KEY="original"\n'
    await writeFile(path, source)

    expect(await existingEnvNames(path, ["JWT_PRIVATE_KEY"])).toEqual([
      "JWT_PRIVATE_KEY"
    ])
    expect(
      await writeEnvFile(path, { JWT_PRIVATE_KEY: '"replacement"' })
    ).toEqual([])
    expect(await readFile(path, "utf8")).toBe(source)
  })

  it.each([
    '# JWT_PRIVATE_KEY="original"\n',
    'JWT_PRIVATE_KEY_OLD="original"\n',
    'OTHER="first\nJWT_PRIVATE_KEY=original\nlast"\n',
    "OTHER='first\nJWT_PRIVATE_KEY=original\nlast'\n",
    "OTHER=`first\nJWT_PRIVATE_KEY=original\nlast`\n",
    'OTHER.CONFIG="first\nJWT_PRIVATE_KEY=original\nlast"\n'
  ])(
    "ignores assignment-looking text outside a key assignment: %j",
    async (source) => {
      const path = join(directory, "keys.fixture")
      await writeFile(path, source)

      expect(Object.hasOwn(parseEnv(source), "JWT_PRIVATE_KEY")).toBe(false)
      expect(await existingEnvNames(path, ["JWT_PRIVATE_KEY"])).toEqual([])
      await writeEnvFile(path, { JWT_PRIVATE_KEY: '"replacement"' }, [
        "JWT_PRIVATE_KEY"
      ])
      const contents = await readFile(path, "utf8")
      expect(contents).toBe(`${source}JWT_PRIVATE_KEY="replacement"\n`)
      expect(parseEnv(contents).JWT_PRIVATE_KEY).toBe("replacement")
    }
  )

  it("compares variable names literally", async () => {
    const path = join(directory, "keys.fixture")
    const source = 'AUTHxKEY="keep"\nAUTH.KEY="original"\n'
    await writeFile(path, source)

    expect(
      await existingEnvNames(path, ["AUTH.KEY", "AUTHxKEY", "AUTH-KEY"])
    ).toEqual(["AUTH.KEY", "AUTHxKEY"])
    await writeEnvFile(path, { "AUTH.KEY": '"replacement"' }, ["AUTH.KEY"])
    expect(await readFile(path, "utf8")).toBe(
      'AUTHxKEY="keep"\nAUTH.KEY="replacement"\n'
    )
  })

  it("creates a missing file", async () => {
    const path = join(directory, "missing.fixture")
    expect(await existingEnvNames(path, ["JWT_PRIVATE_KEY"])).toEqual([])
    expect(
      await writeEnvFile(path, { JWT_PRIVATE_KEY: '"replacement"' })
    ).toEqual(["JWT_PRIVATE_KEY"])
    expect(await readFile(path, "utf8")).toBe('JWT_PRIVATE_KEY="replacement"\n')
  })

  it("returns only the names it wrote", async () => {
    const path = join(directory, "keys.fixture")
    await writeFile(path, "A=old\nB=old\n")

    expect(
      await writeEnvFile(path, { A: "new", B: "new", C: "new" }, ["A"])
    ).toEqual(["A", "C"])
    expect(await readFile(path, "utf8")).toBe("A=new\nB=old\nC=new\n")
  })

  it("does not rewrite a file it leaves unchanged", async () => {
    const path = join(directory, "keys.fixture")
    await writeFile(path, "A=old\n")
    const before = new Date("2020-01-01T00:00:00Z")
    await utimes(path, before, before)

    expect(await writeEnvFile(path, { A: "new" })).toEqual([])
    expect((await stat(path)).mtime).toEqual(before)
  })

  it.skipIf(process.platform === "win32")(
    "keeps an existing file's mode and a symlink to it",
    async () => {
      const target = join(directory, "real.fixture")
      const path = join(directory, "keys.fixture")
      await writeFile(target, "A=old\n")
      await chmod(target, 0o640)
      await symlink(target, path)

      expect(await writeEnvFile(path, { A: "new" }, ["A"])).toEqual(["A"])
      expect((await lstat(path)).isSymbolicLink()).toBe(true)
      expect(await readFile(target, "utf8")).toBe("A=new\n")
      expect((await stat(target)).mode & 0o777).toBe(0o640)
    }
  )

  it.skipIf(process.platform === "win32").each([
    ["a missing file", ["real.fixture"]],
    ["a missing folder", ["missing", "real.fixture"]],
    ["a chain to a missing file", ["chained.fixture"]]
  ])("refuses a symlink to %s and keeps it", async (_, parts) => {
    const path = join(directory, "keys.fixture")
    const link = parts[0] === "chained.fixture"
    if (link)
      await symlink(
        join(directory, "real.fixture"),
        join(directory, "chained.fixture")
      )
    await symlink(join(directory, ...parts), path)
    const before = (await readdir(directory)).sort()

    await expect(writeEnvFile(path, { A: "new" })).rejects.toThrow(
      "is a symlink to a missing file."
    )
    expect((await lstat(path)).isSymbolicLink()).toBe(true)
    expect((await readdir(directory)).sort()).toEqual(before)
  })

  it.skipIf(process.platform === "win32")(
    "creates a missing file readable only by its owner",
    async () => {
      const path = join(directory, "missing.fixture")
      await writeEnvFile(path, { JWT_PRIVATE_KEY: '"replacement"' })
      expect((await stat(path)).mode & 0o777).toBe(0o600)
    }
  )

  it("propagates non-missing read errors", async () => {
    const path = join(directory, "unreadable.fixture")
    await mkdir(path)

    await expect(
      existingEnvNames(path, ["JWT_PRIVATE_KEY"])
    ).rejects.toMatchObject({ code: "EISDIR" })
    await expect(
      writeEnvFile(path, { JWT_PRIVATE_KEY: '"replacement"' })
    ).rejects.toMatchObject({ code: "EISDIR" })
    const prefix = join(directory, "file.fixture")
    await writeFile(prefix, "keep")
    await expect(
      existingEnvNames(join(prefix, "child.fixture"), ["JWT_PRIVATE_KEY"])
    ).rejects.toMatchObject({ code: "ENOTDIR" })
    expect(await readFile(prefix, "utf8")).toBe("keep")
  })
})

describe("keygen", () => {
  it.each(["RS256", "ES256", "EdDSA"] as const)(
    "generates a %s key whose tokens verify against the written jwks.json, as a database would",
    async (algorithm) => {
      const result = await keygen({ algorithm })
      const auth = serverFor(result.privateKeyPem, algorithm)
      const token = await auth.signToken({ userId: "user-1" })

      expect(decodeProtectedHeader(token).kid).toBe(result.jwks.keys[0]?.kid)
      expect(decodeProtectedHeader(token).alg).toBe(algorithm)

      const { payload } = await jwtVerify(token, createLocalJWKSet(result.jwks))
      expect(payload.sub).toBe("user-1")
    }
  )

  it("appends variables an env file does not have", async () => {
    const path = join(directory, "keys.fixture")
    await writeFile(path, "EXISTING=1")

    await writeEnvFile(path, { A: '"one"', B: '"two"' })

    expect(await readFile(path, "utf8")).toBe('EXISTING=1\nA="one"\nB="two"\n')
  })

  it("leaves a variable that is already set unless told to replace it", async () => {
    const path = join(directory, "keys.fixture")
    await writeFile(path, 'JWT_PRIVATE_KEY="original"\n')

    expect(await existingEnvNames(path, ["JWT_PRIVATE_KEY", "OTHER"])).toEqual([
      "JWT_PRIVATE_KEY"
    ])

    await writeEnvFile(path, { JWT_PRIVATE_KEY: '"replacement"' })
    expect(await readFile(path, "utf8")).toContain('JWT_PRIVATE_KEY="original"')

    await writeEnvFile(path, { JWT_PRIVATE_KEY: '"replacement"' }, [
      "JWT_PRIVATE_KEY"
    ])
    const after = await readFile(path, "utf8")
    expect(after).toContain('JWT_PRIVATE_KEY="replacement"')
    expect(after).not.toContain("original")
  })

  it.each([
    ["RS256", { kty: "RSA", n: expect.any(String), e: "AQAB" }],
    [
      "ES256",
      { kty: "EC", crv: "P-256", x: expect.any(String), y: expect.any(String) }
    ],
    ["EdDSA", { kty: "OKP", crv: "Ed25519", x: expect.any(String) }]
  ] as const)(
    "publishes only public key material for %s",
    async (algorithm, publicKey) => {
      const result = await keygen({ algorithm })

      expect(result.jwks.keys).toHaveLength(1)
      expect(result.jwks.keys[0]).toStrictEqual({
        ...publicKey,
        alg: algorithm,
        use: "sig",
        kid: expect.any(String)
      })
      expect(JSON.stringify(result.jwks)).not.toContain("PRIVATE")
    }
  )

  it("draws a new key every time: the key set belongs to the key", async () => {
    const first = await keygen({ algorithm: "RS256" })
    const second = await keygen({ algorithm: "RS256" })

    expect(second.jwks.keys[0]?.kid).not.toBe(first.jwks.keys[0]?.kid)
  })

  it("generates a 32-byte secret a server with providers accepts", async () => {
    const first = await keygen({ algorithm: "ES256" })
    const second = await keygen({ algorithm: "ES256" })

    expect(Buffer.from(first.secret, "base64url")).toHaveLength(32)
    expect(first.secret).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(second.secret).not.toBe(first.secret)

    const providers = { github: { clientId: "id", clientSecret: "secret" } }
    const options = {
      database: createMemoryDatabase(),
      jwt: { privateKey: first.privateKeyPem },
      logLevel: "silent" as const,
      providers
    }
    expect(() => createAuth(options)).toThrow(/AUTH_SECRET/)
    expect(createAuth({ ...options, secret: first.secret }).config.secret).toBe(
      first.secret
    )
  })
})

describe("auth-ts keygen", () => {
  beforeEach(() => {
    vi.stubEnv("JWT_PRIVATE_KEY", undefined)
    vi.stubEnv("AUTH_SECRET", undefined)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  const entry = resolve(import.meta.dirname, "../src/cli.ts")
  const tsconfig = resolve(import.meta.dirname, "../tsconfig.json")

  function run(args: string[]) {
    const command =
      args[0] === "keygen" && !args.includes("--env")
        ? [...args, "--env", "keys.fixture"]
        : args
    return execFileSync("tsx", ["--tsconfig", tsconfig, entry, ...command], {
      cwd: directory,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    })
  }

  function converse(
    args: string[],
    steps: { prompt: string; edit?: () => Promise<void>; answer: string }[]
  ) {
    const child = spawn(
      "tsx",
      ["--tsconfig", tsconfig, entry, ...args, "--env", "keys.fixture"],
      {
        cwd: directory,
        env: {
          ...process.env,
          NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=data:text/javascript,process.stdin.isTTY=true`
        }
      }
    )
    let stdout = ""
    let stderr = ""
    let asked = 0
    child.stdout.on("data", (chunk) => {
      stdout += chunk
    })
    child.stderr.on("data", async (chunk) => {
      stderr += chunk
      const step = steps[asked]
      if (!step || stderr.split(step.prompt).length - 1 <= asked) return
      asked++
      await step.edit?.()
      child.stdin.write(`${step.answer}\n`)
    })
    return new Promise<{ stdout: string; stderr: string; code: number | null }>(
      (done) => child.on("close", (code) => done({ stdout, stderr, code }))
    )
  }

  it("leaves a secret added while asking about the key", async () => {
    const path = join(directory, "keys.fixture")
    await writeFile(path, 'JWT_PRIVATE_KEY="original"\n')

    const { stdout, code } = await converse(
      ["keygen"],
      [
        { prompt: "?", answer: "y" },
        {
          prompt: "?",
          edit: () => writeFile(path, "AUTH_SECRET=other\n", { flag: "a" }),
          answer: "y"
        }
      ]
    )

    expect(code).toBe(0)
    const env = parseEnv(await readFile(path, "utf8"))
    expect(env.AUTH_SECRET).toBe("other")
    expect(stdout).not.toContain("AUTH_SECRET")
    const printed = (
      stdout.match(/^JWT_PRIVATE_KEY="(.+)"$/m)?.[1] ?? ""
    ).replace(/\\n/g, "\n")
    expect(env.JWT_PRIVATE_KEY).toBe(printed)
    const token = await serverFor(printed).signToken({ userId: "user-1" })
    const published = JSON.parse(
      await readFile(join(directory, "public/jwks.json"), "utf8")
    ) as Jwks
    await expect(
      jwtVerify(token, createLocalJWKSet(published))
    ).resolves.toBeDefined()
  })

  it("leaves a key added while asking about the secret, and its key set", async () => {
    const path = join(directory, "keys.fixture")
    await writeFile(path, "AUTH_SECRET=original\n")

    const { stdout, code } = await converse(
      ["keygen"],
      [
        { prompt: "?", answer: "y" },
        {
          prompt: "?",
          edit: () =>
            writeFile(path, 'JWT_PRIVATE_KEY="other"\n', { flag: "a" }),
          answer: "n"
        }
      ]
    )

    expect(code).toBe(0)
    expect(await readFile(path, "utf8")).toBe(
      'AUTH_SECRET=original\nJWT_PRIVATE_KEY="other"\n'
    )
    expect(stdout).toBe("")
    expect(await readdir(join(directory, "public")).catch(() => [])).toEqual([])
  })

  it("prints nothing when the env file cannot be written, and a rerun saves a matching pair", async () => {
    const failure = spawnSync(
      "tsx",
      [
        "--tsconfig",
        tsconfig,
        entry,
        "keygen",
        "--yes",
        "--env",
        "missing/keys.fixture"
      ],
      { cwd: directory, encoding: "utf8" }
    )

    expect(failure.status).not.toBe(0)
    expect(failure.stderr).toContain("ENOENT")
    expect(failure.stdout).toBe("")
    expect(await readdir(join(directory, "public"))).toEqual([])

    const stdout = run(["keygen", "--yes"])
    const privateKeyPem = (
      stdout.match(/^JWT_PRIVATE_KEY="(.+)"$/m)?.[1] ?? ""
    ).replace(/\\n/g, "\n")
    const token = await serverFor(privateKeyPem).signToken({ userId: "user-1" })
    const published = JSON.parse(
      await readFile(join(directory, "public/jwks.json"), "utf8")
    ) as Jwks
    await expect(
      jwtVerify(token, createLocalJWKSet(published))
    ).resolves.toBeDefined()
  })

  it("restores the existing key set when the env file cannot be written", async () => {
    const stdout = run(["keygen", "--yes"])
    const jwksPath = join(directory, "public/jwks.json")
    const original = await readFile(jwksPath, "utf8")

    expect(() =>
      run(["keygen", "--yes", "--env", "missing/keys.fixture"])
    ).toThrow(/ENOENT/)
    expect(await readFile(jwksPath, "utf8")).toBe(original)

    expect(() => run(["keygen", "--yes"])).toThrow(/already set/)
    expect(await readFile(jwksPath, "utf8")).toBe(original)
    const privateKeyPem = (
      stdout.match(/^JWT_PRIVATE_KEY="(.+)"$/m)?.[1] ?? ""
    ).replace(/\\n/g, "\n")
    const token = await serverFor(privateKeyPem).signToken({ userId: "user-1" })
    await expect(
      jwtVerify(token, createLocalJWKSet(JSON.parse(original) as Jwks))
    ).resolves.toBeDefined()
  })

  it("prints only the message when it fails", async () => {
    const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: "1" }
    delete env.FORCE_COLOR

    const failure = spawnSync(
      "tsx",
      [
        "--tsconfig",
        tsconfig,
        entry,
        "keygen",
        "--yes",
        "--env",
        "missing/keys.fixture"
      ],
      { cwd: directory, encoding: "utf8", env }
    )

    expect(failure.status).toBe(1)
    expect(failure.stderr).toMatch(
      /^ENOENT: no such file or directory, open '.+keys\.fixture[^']*'\n$/
    )
  })

  it("writes only the env file and the key set", async () => {
    run(["keygen", "--yes"])

    expect((await readdir(directory)).sort()).toEqual([
      "keys.fixture",
      "public"
    ])
  })

  it("saves nothing when the key set cannot be written, so a rerun works", async () => {
    await writeFile(join(directory, "blocked"), "")

    expect(() => run(["keygen", "--yes", "--out", "blocked/public"])).toThrow(
      expect.objectContaining({ stdout: "" })
    )
    expect((await readdir(directory)).sort()).toEqual(["blocked"])

    run(["keygen", "--yes"])
    expect(
      parseEnv(await readFile(join(directory, "keys.fixture"), "utf8"))
    ).toHaveProperty("JWT_PRIVATE_KEY")
    expect(await readdir(join(directory, "public"))).toEqual(["jwks.json"])
  })

  it.skipIf(process.platform === "win32")(
    "saves nothing when jwks.json's folder is read-only, so a rerun works",
    async () => {
      const jwksPath = join(directory, "public/jwks.json")
      await mkdir(join(directory, "public"))
      await writeFile(jwksPath, '{"keys":[]}\n')
      await chmod(join(directory, "public"), 0o555)

      expect(() => run(["keygen", "--yes"])).toThrow(/EACCES/)
      expect(await readdir(directory)).toEqual(["public"])
      expect(await readdir(join(directory, "public"))).toEqual(["jwks.json"])

      await chmod(join(directory, "public"), 0o755)
      run(["keygen", "--yes"])
      expect(
        parseEnv(await readFile(join(directory, "keys.fixture"), "utf8"))
      ).toHaveProperty("JWT_PRIVATE_KEY")
    }
  )

  it("saves nothing when jwks.json is a folder, so a rerun works", async () => {
    await mkdir(join(directory, "public/jwks.json"), { recursive: true })

    expect(() => run(["keygen", "--yes"])).toThrow(/EISDIR/)
    expect(await readdir(directory)).toEqual(["public"])

    await rm(join(directory, "public/jwks.json"), { recursive: true })
    run(["keygen", "--yes"])
    expect(
      parseEnv(await readFile(join(directory, "keys.fixture"), "utf8"))
    ).toHaveProperty("JWT_PRIVATE_KEY")
  })

  it("prints all three and writes nothing without an answer", async () => {
    const stdout = run(["keygen"])

    expect(stdout).toMatch(/^AUTH_SECRET=[A-Za-z0-9_-]{43}$/m)
    expect(stdout).toMatch(
      /^JWT_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\\n[^"\n]+\\n-----END PRIVATE KEY-----"$/m
    )
    const jwks = stdout.slice(stdout.indexOf("jwks.json") + "jwks.json".length)
    expect(JSON.parse(jwks)).toHaveProperty("keys")
    expect(jwks).toContain("\n  ")

    // No TTY answers, so nothing is written.
    await expect(readFile(join(directory, "keys.fixture"))).rejects.toThrow()
    await expect(
      readFile(join(directory, "public/jwks.json"))
    ).rejects.toThrow()
  })

  it("keeps them with --yes, and the printed key verifies against the written set", async () => {
    const stdout = run(["keygen", "--yes"])

    const env = await readFile(join(directory, "keys.fixture"), "utf8")
    expect(env).toContain("JWT_PRIVATE_KEY=")
    expect(parseEnv(env).AUTH_SECRET).toBe(
      stdout.match(/^AUTH_SECRET=(.+)$/m)?.[1]
    )

    const privateKeyPem = (
      stdout.match(/^JWT_PRIVATE_KEY="(.+)"$/m)?.[1] ?? ""
    ).replace(/\\n/g, "\n")
    const auth = serverFor(privateKeyPem)
    const token = await auth.signToken({ userId: "user-1" })
    const published = JSON.parse(
      await readFile(join(directory, "public/jwks.json"), "utf8")
    ) as Jwks

    await expect(
      jwtVerify(token, createLocalJWKSet(published))
    ).resolves.toBeDefined()
  })

  it.skipIf(process.platform === "win32").each([
    [0o644, "keys.fixture", true],
    [0o620, "keys.fixture", true],
    [0o600, "keys.fixture", false],
    [0o640, "my key's.fixture", true]
  ])(
    "with an env file of mode %o named %s, warns: %s",
    async (mode, name, warns) => {
      const path = join(directory, name)
      await writeFile(path, "EXISTING=1\n")
      await chmod(path, mode)
      const { stderr } = spawnSync(
        "tsx",
        ["--tsconfig", tsconfig, entry, "keygen", "--yes", "--env", name],
        { cwd: directory, encoding: "utf8" }
      )

      const quoted = `/${name.replaceAll("'", "'\\''")}'.`
      expect(stderr.includes("chmod 600 '") && stderr.includes(quoted)).toBe(
        warns
      )
      expect((await stat(path)).mode & 0o777).toBe(mode)
    }
  )

  it("honours --out and --env", async () => {
    run(["keygen", "--yes", "--out", "static", "--env", "custom.fixture"])

    expect(
      JSON.parse(await readFile(join(directory, "static/jwks.json"), "utf8"))
    ).toHaveProperty("keys")
    expect(await readFile(join(directory, "custom.fixture"), "utf8")).toContain(
      "JWT_PRIVATE_KEY="
    )
    await expect(readFile(join(directory, "keys.fixture"))).rejects.toThrow()
  })

  it("will not replace a key the env file already has, even with --yes", async () => {
    const { escaped } = await existingKey()
    const original = `JWT_PRIVATE_KEY="${escaped}"\n`
    await writeFile(join(directory, "keys.fixture"), original)

    run(["keygen", "--yes"])

    const env = await readFile(join(directory, "keys.fixture"), "utf8")
    expect(env.startsWith(original)).toBe(true)
    expect(env.match(/BEGIN PRIVATE KEY/g)).toHaveLength(1)
  })

  it("adds the secret an env file lacks, and the key set of the key it keeps", async () => {
    const path = join(directory, "keys.fixture")
    const { escaped, jwks } = await existingKey()
    await writeFile(path, `JWT_PRIVATE_KEY="${escaped}"\n`)

    const stdout = run(["keygen", "--yes"])

    expect(await readFile(path, "utf8")).toBe(
      `JWT_PRIVATE_KEY="${escaped}"\nAUTH_SECRET=${stdout.match(/^AUTH_SECRET=(.+)$/m)?.[1]}\n`
    )
    expect(
      JSON.parse(await readFile(join(directory, "public/jwks.json"), "utf8"))
    ).toEqual(jwks)
  })

  it("prints only what it writes when the env file keeps its key", async () => {
    const path = join(directory, "keys.fixture")
    const { escaped, body } = await existingKey()
    await writeFile(path, `JWT_PRIVATE_KEY="${escaped}"\n`)

    const result = spawnSync(
      "tsx",
      ["--tsconfig", tsconfig, entry, "keygen", "--yes", "--env", path],
      { cwd: directory, encoding: "utf8" }
    )

    expect(result.status).toBe(0)
    expect(result.stdout).not.toContain("JWT_PRIVATE_KEY")
    expect(`${result.stdout}${result.stderr}`).not.toContain(body)
    expect(result.stdout).toContain(
      `AUTH_SECRET=${parseEnv(await readFile(path, "utf8")).AUTH_SECRET}`
    )
    expect(
      JSON.parse(
        result.stdout.slice(
          result.stdout.indexOf("jwks.json") + "jwks.json".length
        )
      )
    ).toEqual(
      JSON.parse(await readFile(join(directory, "public/jwks.json"), "utf8"))
    )
    expect(result.stderr).toContain(`from the key in ${path}`)
  })

  it("prints only the key and its set when the env file keeps its secret", async () => {
    const path = join(directory, "keys.fixture")
    await writeFile(path, "AUTH_SECRET=original\n")

    const stdout = run(["keygen", "--yes"])

    expect(stdout).not.toContain("AUTH_SECRET")
    const printed = (
      stdout.match(/^JWT_PRIVATE_KEY="(.+)"$/m)?.[1] ?? ""
    ).replace(/\\n/g, "\n")
    expect(parseEnv(await readFile(path, "utf8")).JWT_PRIVATE_KEY).toBe(printed)
    expect(
      JSON.parse(stdout.slice(stdout.indexOf("jwks.json") + "jwks.json".length))
    ).toEqual(
      JSON.parse(await readFile(join(directory, "public/jwks.json"), "utf8"))
    )
  })

  it("fails with --yes when the env file sets both and the key set exists, saying how to replace them", async () => {
    const path = join(directory, "keys.fixture")
    const original = 'AUTH_SECRET=original\nJWT_PRIVATE_KEY="original"\n'
    await writeFile(path, original)
    await mkdir(join(directory, "public"))
    await writeFile(join(directory, "public/jwks.json"), '{"keys":[]}\n')
    const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: "1" }
    delete env.FORCE_COLOR

    const failure = spawnSync(
      "tsx",
      [
        "--tsconfig",
        tsconfig,
        entry,
        "keygen",
        "--yes",
        "--env",
        "keys.fixture"
      ],
      { cwd: directory, encoding: "utf8", env }
    )

    expect(failure.status).toBe(1)
    expect(failure.stdout).toBe("")
    expect(failure.stderr).toMatch(
      /^JWT_PRIVATE_KEY and AUTH_SECRET are already set in .+keys\.fixture\. To replace them, run keygen in a terminal\.\n$/
    )
    expect(await readFile(path, "utf8")).toBe(original)
    expect(await readFile(join(directory, "public/jwks.json"), "utf8")).toBe(
      '{"keys":[]}\n'
    )
  })

  it("fills the names a copied example leaves empty, with --yes", async () => {
    const path = join(directory, "keys.fixture")
    await writeFile(
      path,
      'DATABASE_URL="postgresql://host/db"\nJWT_PRIVATE_KEY=\nAUTH_SECRET=""\nGITHUB_CLIENT_ID=""\n'
    )

    const stdout = run(["keygen", "--yes"])

    const env = parseEnv(await readFile(path, "utf8"))
    expect(env.AUTH_SECRET).toBe(stdout.match(/^AUTH_SECRET=(.+)$/m)?.[1])
    const printed = (
      stdout.match(/^JWT_PRIVATE_KEY="(.+)"$/m)?.[1] ?? ""
    ).replace(/\\n/g, "\n")
    expect(env.JWT_PRIVATE_KEY).toBe(printed)
    expect(env.DATABASE_URL).toBe("postgresql://host/db")
    expect(env.GITHUB_CLIENT_ID).toBe("")
    const token = await serverFor(printed).signToken({ userId: "user-1" })
    const published = JSON.parse(
      await readFile(join(directory, "public/jwks.json"), "utf8")
    ) as Jwks
    await expect(
      jwtVerify(token, createLocalJWKSet(published))
    ).resolves.toBeDefined()
  })

  it("will not replace a secret the env file already has, even with --yes", async () => {
    const path = join(directory, "keys.fixture")
    await writeFile(path, "AUTH_SECRET=original\n")

    run(["keygen", "--yes"])

    const env = parseEnv(await readFile(path, "utf8"))
    expect(env.AUTH_SECRET).toBe("original")
    expect(env.JWT_PRIVATE_KEY).toContain("BEGIN PRIVATE KEY")
  })

  it("leaves the key set alone when the env file keeps its own key", async () => {
    run(["keygen", "--yes"])
    const first = await readFile(join(directory, "public/jwks.json"), "utf8")

    expect(() => run(["keygen", "--yes"])).toThrow(/already set/)

    expect(await readFile(join(directory, "public/jwks.json"), "utf8")).toBe(
      first
    )
  })

  it.each(assignmentFixtures)(
    "keeps both files with --yes for $name",
    async ({ source }) => {
      const path = join(directory, "keys.fixture")
      const original = `OTHER=keep\nAUTH_SECRET=keep\n${source}`
      await writeFile(path, original)
      await mkdir(join(directory, "public"))
      const jwksPath = join(directory, "public/jwks.json")
      const published = '{"keys":[]}\n'
      await writeFile(jwksPath, published)

      expect(() => run(["keygen", "--yes"])).toThrow(/already set/)

      expect(await readFile(path, "utf8")).toBe(original)
      expect(await readFile(jwksPath, "utf8")).toBe(published)
    }
  )

  it("keeps a formatted private key matched to its existing JWKS", async () => {
    const initial = run(["keygen", "--yes"])
    const quoted = initial.match(/^JWT_PRIVATE_KEY=(".+")$/m)?.[1]
    expect(quoted).toBeDefined()
    const path = join(directory, "keys.fixture")
    const formatted = `AUTH_SECRET=keep\n  export JWT_PRIVATE_KEY = ${quoted}\n`
    await writeFile(path, formatted)
    const jwksPath = join(directory, "public/jwks.json")
    const originalJwks = await readFile(jwksPath, "utf8")
    const privateKeyPem = (parseEnv(formatted).JWT_PRIVATE_KEY ?? "").replace(
      /\\n/g,
      "\n"
    )
    const token = await serverFor(privateKeyPem).signToken({
      userId: "existing-user"
    })

    expect(() => run(["keygen", "--yes"])).toThrow(/already set/)

    expect(await readFile(path, "utf8")).toBe(formatted)
    expect(await readFile(jwksPath, "utf8")).toBe(originalJwks)
    const verified = await jwtVerify(
      token,
      createLocalJWKSet(JSON.parse(originalJwks) as Jwks)
    )
    expect(verified.payload.sub).toBe("existing-user")
  })

  it.each([
    [
      "export and spaces, escaped in double quotes",
      (key: string) => `export JWT_PRIVATE_KEY = "${key}"`
    ],
    ["escaped in single quotes", (key: string) => `JWT_PRIVATE_KEY='${key}'`],
    [
      "escaped without quotes",
      (key: string) => `JWT_PRIVATE_KEY=${key} # kept`
    ],
    [
      "multiline double quotes",
      (key: string) => `JWT_PRIVATE_KEY="${key.replace(/\\n/g, "\n")}"`
    ]
  ])("writes the missing key set from a kept key: %s", async (_, assign) => {
    const path = join(directory, "keys.fixture")
    const { privateKeyPem, escaped, body } = await existingKey()
    const original = `AUTH_SECRET=keep\nJWT_PRIVATE_KEY=\n${assign(escaped)}\n`
    await writeFile(path, original)
    const token = await serverFor(privateKeyPem).signToken({
      userId: "existing-user"
    })

    const result = spawnSync(
      "tsx",
      ["--tsconfig", tsconfig, entry, "keygen", "--yes", "--env", path],
      { cwd: directory, encoding: "utf8" }
    )

    expect(result.status).toBe(0)
    expect(await readFile(path, "utf8")).toBe(original)
    expect(`${result.stdout}${result.stderr}`).not.toContain(body)
    expect(`${result.stdout}${result.stderr}`).not.toContain("PRIVATE KEY")
    const published = JSON.parse(
      await readFile(join(directory, "public/jwks.json"), "utf8")
    ) as Jwks
    const verified = await jwtVerify(token, createLocalJWKSet(published))
    expect(verified.payload.sub).toBe("existing-user")
  })

  it("leaves an existing key set alone when it keeps the key", async () => {
    const path = join(directory, "keys.fixture")
    const { escaped } = await existingKey()
    await writeFile(path, `JWT_PRIVATE_KEY="${escaped}"\n`)
    await mkdir(join(directory, "public"))
    const jwksPath = join(directory, "public/jwks.json")
    await writeFile(jwksPath, '{"keys":[]}\n')

    const stdout = run(["keygen", "--yes"])

    expect(stdout).not.toContain("jwks.json")
    expect(parseEnv(await readFile(path, "utf8")).AUTH_SECRET).toBe(
      stdout.match(/^AUTH_SECRET=(.+)$/m)?.[1]
    )
    expect(await readFile(jwksPath, "utf8")).toBe('{"keys":[]}\n')
  })

  it("fails on a kept key that is not for --alg, without printing it", async () => {
    const path = join(directory, "keys.fixture")
    const { escaped, body } = await existingKey("ES256")
    const original = `JWT_PRIVATE_KEY="${escaped}"\n`
    await writeFile(path, original)

    const result = spawnSync(
      "tsx",
      [
        "--tsconfig",
        tsconfig,
        entry,
        "keygen",
        "--yes",
        "--alg",
        "RS256",
        "--env",
        path
      ],
      { cwd: directory, encoding: "utf8" }
    )

    expect(result.status).toBe(1)
    expect(result.stdout).toBe("")
    expect(result.stderr).toBe(
      `JWT_PRIVATE_KEY in ${path} is not an RS256 private key. Run keygen with the --alg it was made with.\n`
    )
    expect(result.stderr).not.toContain(body)
    expect(await readFile(path, "utf8")).toBe(original)
    expect(await readdir(directory)).toEqual(["keys.fixture"])
  })

  describe("with the key in the environment", () => {
    function spawnKeygen(args: string[]) {
      return spawnSync(
        "tsx",
        [
          "--tsconfig",
          tsconfig,
          entry,
          "keygen",
          ...args,
          "--env",
          "keys.fixture"
        ],
        { cwd: directory, encoding: "utf8" }
      )
    }

    it("writes jwks.json from it with --yes and no terminal, and never the key", async () => {
      const { privateKeyPem, escaped, body } = await existingKey()
      vi.stubEnv("JWT_PRIVATE_KEY", escaped)
      const path = join(directory, "keys.fixture")

      const result = spawnKeygen(["--yes"])

      expect(result.status).toBe(0)
      const env = parseEnv(await readFile(path, "utf8"))
      expect(env).not.toHaveProperty("JWT_PRIVATE_KEY")
      expect(env.AUTH_SECRET).toBe(
        result.stdout.match(/^AUTH_SECRET=(.+)$/m)?.[1]
      )
      expect(`${result.stdout}${result.stderr}`).not.toContain(body)
      expect(`${result.stdout}${result.stderr}`).not.toContain("PRIVATE KEY")
      expect(result.stdout).not.toContain("JWT_PRIVATE_KEY=")
      expect(result.stderr).toContain(
        "Using JWT_PRIVATE_KEY from the environment."
      )
      expect(result.stderr).toContain("from the key in the environment")
      const token = await serverFor(privateKeyPem).signToken({
        userId: "env-user"
      })
      const published = JSON.parse(
        await readFile(join(directory, "public/jwks.json"), "utf8")
      ) as Jwks
      const verified = await jwtVerify(token, createLocalJWKSet(published))
      expect(verified.payload.sub).toBe("env-user")
    })

    it("does not generate or write a secret the environment sets", async () => {
      const { escaped } = await existingKey()
      vi.stubEnv("JWT_PRIVATE_KEY", escaped)
      vi.stubEnv("AUTH_SECRET", "from-environment")

      const result = spawnKeygen(["--yes"])

      expect(result.status).toBe(0)
      expect(result.stdout).not.toContain("AUTH_SECRET")
      expect(result.stderr).toContain(
        "Using JWT_PRIVATE_KEY and AUTH_SECRET from the environment."
      )
      expect(await readdir(directory)).toEqual(["public"])
      expect(
        JSON.parse(await readFile(join(directory, "public/jwks.json"), "utf8"))
      ).toHaveProperty("keys")
    })

    it("uses the env file's key over the environment's", async () => {
      const fromFile = await existingKey()
      const fromEnvironment = await existingKey()
      vi.stubEnv("JWT_PRIVATE_KEY", fromEnvironment.escaped)
      await writeFile(
        join(directory, "keys.fixture"),
        `JWT_PRIVATE_KEY="${fromFile.escaped}"\n`
      )

      expect(spawnKeygen(["--yes"]).status).toBe(0)

      expect(
        JSON.parse(await readFile(join(directory, "public/jwks.json"), "utf8"))
      ).toEqual(fromFile.jwks)
    })

    it("leaves an existing jwks.json alone without asking", async () => {
      const { escaped } = await existingKey()
      vi.stubEnv("JWT_PRIVATE_KEY", escaped)
      await mkdir(join(directory, "public"))
      await writeFile(join(directory, "public/jwks.json"), '{"keys":[]}\n')

      const { stdout, stderr, code } = await converse(
        ["keygen"],
        [{ prompt: "?", answer: "y" }]
      )

      expect(code).toBe(0)
      expect(stderr).not.toContain("make new keys")
      expect(stdout).not.toContain("jwks.json")
      expect(await readFile(join(directory, "public/jwks.json"), "utf8")).toBe(
        '{"keys":[]}\n'
      )
      expect(
        parseEnv(await readFile(join(directory, "keys.fixture"), "utf8"))
      ).not.toHaveProperty("JWT_PRIVATE_KEY")
    })

    it("fails on a key that is not for --alg, without printing it", async () => {
      const { escaped, body } = await existingKey("ES256")
      vi.stubEnv("JWT_PRIVATE_KEY", escaped)

      const result = spawnKeygen(["--yes", "--alg", "EdDSA"])

      expect(result.status).toBe(1)
      expect(result.stdout).toBe("")
      expect(result.stderr).toBe(
        "JWT_PRIVATE_KEY in the environment is not an EdDSA private key. Run keygen with the --alg it was made with.\n"
      )
      expect(result.stderr).not.toContain(body)
      expect(await readdir(directory)).toEqual([])
    })

    it("asks whether to use it, and Enter uses it", async () => {
      const { privateKeyPem, escaped } = await existingKey()
      vi.stubEnv("JWT_PRIVATE_KEY", escaped)

      const { stdout, stderr, code } = await converse(
        ["keygen"],
        [
          { prompt: "?", answer: "" },
          { prompt: "?", answer: "y" }
        ]
      )

      expect(code).toBe(0)
      expect(stderr).toContain(
        "Generate jwks.json from the existing private key, or make new keys?"
      )
      expect(stderr).toContain("from the key in the environment?")
      expect(stdout).not.toContain("JWT_PRIVATE_KEY")
      expect(
        parseEnv(await readFile(join(directory, "keys.fixture"), "utf8"))
      ).not.toHaveProperty("JWT_PRIVATE_KEY")
      const token = await serverFor(privateKeyPem).signToken({
        userId: "env-user"
      })
      const published = JSON.parse(
        await readFile(join(directory, "public/jwks.json"), "utf8")
      ) as Jwks
      await expect(
        jwtVerify(token, createLocalJWKSet(published))
      ).resolves.toBeDefined()
    })

    it("makes new keys when asked, and says to update the environment", async () => {
      const { escaped } = await existingKey()
      vi.stubEnv("JWT_PRIVATE_KEY", escaped)

      const { stdout, stderr, code } = await converse(
        ["keygen"],
        [
          { prompt: "?", answer: "new" },
          { prompt: "?", answer: "y" }
        ]
      )

      expect(code).toBe(0)
      const env = parseEnv(
        await readFile(join(directory, "keys.fixture"), "utf8")
      )
      const printed = (
        stdout.match(/^JWT_PRIVATE_KEY="(.+)"$/m)?.[1] ?? ""
      ).replace(/\\n/g, "\n")
      expect(env.JWT_PRIVATE_KEY).toBe(printed)
      expect(printed).not.toBe(escaped.replace(/\\n/g, "\n"))
      const token = await serverFor(printed).signToken({ userId: "user-1" })
      const published = JSON.parse(
        await readFile(join(directory, "public/jwks.json"), "utf8")
      ) as Jwks
      await expect(
        jwtVerify(token, createLocalJWKSet(published))
      ).resolves.toBeDefined()
      expect(stderr).toContain(
        "JWT_PRIVATE_KEY is also set in the environment and usually overrides"
      )
    })
  })

  it("stops on a read failure before writing the JWKS", async () => {
    const path = join(directory, "unreadable.fixture")
    await mkdir(path)
    await mkdir(join(directory, "public"))
    const jwksPath = join(directory, "public/jwks.json")
    const original = '{"keys":[]}\n'
    await writeFile(jwksPath, original)

    expect(() => run(["keygen", "--yes", "--env", path])).toThrow(/EISDIR/)
    expect(await readFile(jwksPath, "utf8")).toBe(original)
  })

  it.each([
    ["es256", "ES256"],
    ["rs256", "RS256"],
    ["eddsa", "EdDSA"],
    ["EDDSA", "EdDSA"]
  ])("takes the algorithm in any case: %s", (typed, algorithm) => {
    expect(run(["keygen", "--alg", typed])).toContain(`"alg": "${algorithm}"`)
  })

  it("prints an EdDSA key that imports, and the OKP key it publishes", async () => {
    const stdout = run(["keygen", "--alg", "EdDSA"])

    const privateKeyPem = (
      stdout.match(
        /^JWT_PRIVATE_KEY="(-----BEGIN PRIVATE KEY-----.+-----END PRIVATE KEY-----)"$/m
      )?.[1] ?? ""
    ).replace(/\\n/g, "\n")
    const { keys } = JSON.parse(
      stdout.slice(stdout.indexOf("jwks.json") + "jwks.json".length)
    ) as Jwks

    expect(keys).toStrictEqual([
      {
        kty: "OKP",
        crv: "Ed25519",
        x: expect.any(String),
        alg: "EdDSA",
        use: "sig",
        kid: expect.any(String)
      }
    ])
    expect((await importSigningKey(privateKeyPem, "EdDSA")).publicJwk).toEqual(
      keys[0]
    )
  })

  it("accepts --alg ES256", () => {
    const stdout = run(["keygen", "--alg", "ES256"])

    expect(stdout).toMatch(/^JWT_PRIVATE_KEY=/)
  })

  it.each([
    [["keygen", "--alg", "HS256"]],
    [["keygen", "--alg", "Ed25519"]],
    [["keygen", "--bogus"]],
    [["rotate"]]
  ])("rejects %j without writing anything", async (args) => {
    expect(() => run(args)).toThrow(/Usage:/)
    await expect(readFile(join(directory, "jwks.json"))).rejects.toThrow()
  })

  it("prints usage with no command", () => {
    expect(run([])).toMatch(/^Usage: npx @auth-ts\/cli <command>/)
  })
})
