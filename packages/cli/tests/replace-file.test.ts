import * as fs from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { replaceFile, writeEnvFile } from "../src/write"

vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof import("node:fs/promises")>()
  return { ...actual, writeFile: vi.fn(actual.writeFile) }
})

let directory: string

beforeEach(async () => {
  directory = await fs.mkdtemp(join(tmpdir(), "auth-ts-replace-"))
})

afterEach(async () => {
  vi.mocked(fs.writeFile).mockClear()
  await fs.rm(directory, { recursive: true, force: true })
})

function failHalfway() {
  const actual = vi.mocked(fs.writeFile).getMockImplementation()
  vi.mocked(fs.writeFile).mockImplementationOnce(
    async (path, data, options) => {
      await actual?.(path, String(data).slice(0, 4), options)
      throw Object.assign(new Error("EIO"), { code: "EIO" })
    }
  )
}

it("keeps the old env file and its other settings when a write fails halfway", async () => {
  const path = join(directory, ".env.fixture")
  await fs.writeFile(path, "DATABASE_URL=postgres://keep\n")
  failHalfway()

  await expect(
    writeEnvFile(path, { JWT_PRIVATE_KEY: '"new"' })
  ).rejects.toThrow("EIO")
  expect(await fs.readFile(path, "utf8")).toBe("DATABASE_URL=postgres://keep\n")
  expect(await fs.readdir(directory)).toEqual([".env.fixture"])
})

it("keeps the old key set when a write fails halfway", async () => {
  const path = join(directory, "jwks.json")
  await fs.writeFile(path, '{"keys":[{"kid":"old"}]}\n')
  failHalfway()

  await expect(replaceFile(path, '{"keys":[]}\n', 0o666)).rejects.toThrow("EIO")
  expect(await fs.readFile(path, "utf8")).toBe('{"keys":[{"kid":"old"}]}\n')
  expect(await fs.readdir(directory)).toEqual(["jwks.json"])
})
