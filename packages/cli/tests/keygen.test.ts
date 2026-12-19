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
import { afterEach, beforeEach, describe, expect, it } from "vitest"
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

  it("leaves the file whole when its write fails", async () => {
    const path = join(directory, "keys.fixture")
    await writeFile(path, "A=old\n")
    await mkdir(`${path}.${process.pid}.tmp`)

    await expect(writeEnvFile(path, { A: "new" }, ["A"])).rejects.toThrow()
    expect(await readFile(path, "utf8")).toBe("A=old\n")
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
    "refuses a symlink chain to a missing file and keeps the links",
    async () => {
      const path = join(directory, "keys.fixture")
      await symlink("middle.fixture", path)
      await symlink("real.fixture", join(directory, "middle.fixture"))

      await expect(writeEnvFile(path, { A: "new" })).rejects.toThrow(
        /links to a missing file/
      )
      expect((await lstat(path)).isSymbolicLink()).toBe(true)
      expect(
        (await lstat(join(directory, "middle.fixture"))).isSymbolicLink()
      ).toBe(true)
      await expect(lstat(join(directory, "real.fixture"))).rejects.toThrow()
    }
  )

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
    expect(await readdir(join(directory, "public"))).toEqual([])
  })

  it("prints and saves nothing when the env file cannot be written", async () => {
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
    expect(await readdir(join(directory, "public")).catch(() => [])).toEqual([])
  })

  it("refuses to write while another keygen holds the lock", async () => {
    await writeFile(join(directory, "keys.fixture.lock"), "")

    expect(() => run(["keygen", "--yes"])).toThrow(
      expect.objectContaining({
        stdout: "",
        stderr: expect.stringContaining("Another keygen is writing")
      })
    )
    await expect(
      readFile(join(directory, "keys.fixture"))
    ).rejects.toMatchObject({ code: "ENOENT" })
    expect(await readdir(directory)).toEqual(["keys.fixture.lock"])
  })

  it("prints only the message when it fails", async () => {
    await writeFile(join(directory, "keys.fixture.lock"), "")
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
    expect(failure.stderr).toMatch(
      /^Another keygen is writing .+keys\.fixture\. If none is running, delete .+keys\.fixture\.lock\.\n$/
    )
  })

  it.skipIf(process.platform === "win32")(
    "locks the file a symlinked env path points to",
    async () => {
      await writeFile(join(directory, "real.fixture"), "")
      await symlink("real.fixture", join(directory, "keys.fixture"))
      await writeFile(join(directory, "real.fixture.lock"), "")

      expect(() => run(["keygen", "--yes"])).toThrow(
        expect.objectContaining({
          stderr: expect.stringContaining("Another keygen is writing")
        })
      )
      expect(await readFile(join(directory, "real.fixture"), "utf8")).toBe("")
    }
  )

  it("releases the lock once it has written", async () => {
    run(["keygen", "--yes"])

    expect((await readdir(directory)).sort()).toEqual([
      "keys.fixture",
      "public"
    ])
  })

  it("prints and saves nothing when the key set cannot be written, so a retry writes both", async () => {
    await writeFile(join(directory, "blocked"), "")

    expect(() => run(["keygen", "--yes", "--out", "blocked/public"])).toThrow(
      expect.objectContaining({ stdout: "" })
    )
    await expect(
      readFile(join(directory, "keys.fixture"))
    ).rejects.toMatchObject({ code: "ENOENT" })

    const stdout = run(["keygen", "--yes"])
    const printed = (
      stdout.match(/^JWT_PRIVATE_KEY="(.+)"$/m)?.[1] ?? ""
    ).replace(/\\n/g, "\n")
    const token = await serverFor(printed).signToken({ userId: "user-1" })
    const published = JSON.parse(
      await readFile(join(directory, "public/jwks.json"), "utf8")
    ) as Jwks
    await expect(
      jwtVerify(token, createLocalJWKSet(published))
    ).resolves.toBeDefined()
  })

  it("keeps the staged key set beside jwks.json when it cannot replace it", async () => {
    await mkdir(join(directory, "public/jwks.json"), { recursive: true })

    expect(() => run(["keygen", "--yes"])).toThrow(
      expect.objectContaining({ stdout: "" })
    )

    const privateKeyPem = (
      parseEnv(await readFile(join(directory, "keys.fixture"), "utf8"))
        .JWT_PRIVATE_KEY ?? ""
    ).replace(/\\n/g, "\n")
    const staged = (await readdir(join(directory, "public"))).filter(
      (name) => name !== "jwks.json"
    )
    expect(staged).toHaveLength(1)
    const token = await serverFor(privateKeyPem).signToken({ userId: "user-1" })
    const published = JSON.parse(
      await readFile(join(directory, "public", staged[0] ?? ""), "utf8")
    ) as Jwks
    await expect(
      jwtVerify(token, createLocalJWKSet(published))
    ).resolves.toBeDefined()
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
    await writeFile(
      join(directory, "keys.fixture"),
      'JWT_PRIVATE_KEY="original"\n'
    )

    run(["keygen", "--yes"])

    const env = await readFile(join(directory, "keys.fixture"), "utf8")
    expect(env).toContain('JWT_PRIVATE_KEY="original"')
    expect(env).not.toContain("BEGIN PRIVATE KEY")
  })

  it("adds the secret an env file lacks, beside the key it keeps", async () => {
    const path = join(directory, "keys.fixture")
    await writeFile(path, 'JWT_PRIVATE_KEY="original"\n')

    const stdout = run(["keygen", "--yes"])

    expect(await readFile(path, "utf8")).toBe(
      `JWT_PRIVATE_KEY="original"\nAUTH_SECRET=${stdout.match(/^AUTH_SECRET=(.+)$/m)?.[1]}\n`
    )
    await expect(
      readFile(join(directory, "public/jwks.json"))
    ).rejects.toMatchObject({ code: "ENOENT" })
  })

  it("prints only what it writes when the env file keeps its key", async () => {
    const path = join(directory, "keys.fixture")
    await writeFile(path, 'JWT_PRIVATE_KEY="original"\n')

    const stdout = run(["keygen", "--yes"])

    expect(stdout).not.toContain("JWT_PRIVATE_KEY")
    expect(stdout).not.toContain("jwks.json")
    expect(stdout).toContain(
      `AUTH_SECRET=${parseEnv(await readFile(path, "utf8")).AUTH_SECRET}`
    )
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

  it("fails with --yes when the env file sets both, saying how to replace them", async () => {
    const path = join(directory, "keys.fixture")
    const original = 'AUTH_SECRET=original\nJWT_PRIVATE_KEY="original"\n'
    await writeFile(path, original)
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
    expect(await readdir(directory)).toEqual(["keys.fixture"])
  })

  it("fails with --yes when another writer sets both before it takes the lock", async () => {
    const path = join(directory, "keys.fixture")
    const other = 'AUTH_SECRET=other\nJWT_PRIVATE_KEY="other"\n'
    const fill = `import fs from "node:fs"
import { syncBuiltinESMExports } from "node:module"
const write = fs.promises.writeFile
fs.promises.writeFile = (file, ...rest) => {
  if (String(file).endsWith(".lock")) fs.appendFileSync(${JSON.stringify(path)}, ${JSON.stringify(other)})
  return write(file, ...rest)
}
syncBuiltinESMExports()`
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NO_COLOR: "1",
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=data:text/javascript,${encodeURIComponent(fill)}`
    }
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
    expect(await readFile(path, "utf8")).toBe(other)
    expect(await readdir(directory)).toEqual(["keys.fixture", "public"])
    expect(await readdir(join(directory, "public"))).toEqual([])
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

  it("does not create a JWKS when an existing formatted key is retained", async () => {
    const path = join(directory, "keys.fixture")
    const original = 'AUTH_SECRET=keep\nexport JWT_PRIVATE_KEY = "original"\n'
    await writeFile(path, original)

    expect(() => run(["keygen", "--yes"])).toThrow(/already set/)

    expect(await readFile(path, "utf8")).toBe(original)
    await expect(
      readFile(join(directory, "public/jwks.json"))
    ).rejects.toMatchObject({ code: "ENOENT" })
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
