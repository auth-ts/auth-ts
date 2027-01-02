import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, expect, inject, test, vi } from "vitest"
import setup from "./global_setup"
import { createRunDirectory, runsDirectory } from "./helpers/run_directory"

// What was there before: a file of someone's own, and the folder of a run that isn't finished.
let own: string
let otherRun: string

beforeEach(() => {
  own = mkdtempSync(join(runsDirectory, "own-"))
  otherRun = createRunDirectory()
  for (const directory of [own, otherRun]) writeFileSync(join(directory, "sentinel"), directory)
  vi.stubEnv("KEEP_APPS", undefined)
  vi.spyOn(console, "log").mockImplementation(() => undefined)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  for (const directory of [own, otherRun]) rmSync(directory, { recursive: true, force: true })
})

function expectOthersToSurvive(): void {
  for (const directory of [own, otherRun])
    expect(readFileSync(join(directory, "sentinel"), "utf8")).toBe(directory)

  // The run that this test is a part of.
  expect(existsSync(join(inject("runDirectory"), "package", "package.json"))).toBe(true)
}

/** Starts another run, and returns its folder. */
function start() {
  const provide = vi.fn<(name: string, directory: string) => void>()
  let teardown: (() => void) | undefined
  let error: unknown

  try {
    teardown = setup({ provide })
  } catch (thrown) {
    error = thrown
  }

  expect(provide).toHaveBeenCalledOnce()
  const [name, directory] = provide.mock.calls[0]
  expect(name).toBe("runDirectory")
  expect(dirname(directory)).toBe(runsDirectory)
  return { directory, teardown, error }
}

test("a run only deletes its own folder", () => {
  const { directory, teardown } = start()
  expect([own, otherRun, inject("runDirectory")]).not.toContain(directory)
  expect(existsSync(join(directory, "package", "package.json"))).toBe(true)
  expectOthersToSurvive()
  teardown!()
  expect(existsSync(directory)).toBe(false)
  expectOthersToSurvive()
})

test("a run that can't start only deletes its own folder", () => {
  // There's no pnpm in it.
  vi.stubEnv("PATH", own)
  const { directory, teardown, error } = start()
  expect(error).toMatchObject({ code: "ENOENT" })
  expect(teardown).toBeUndefined()
  expect(existsSync(directory)).toBe(false)
  expectOthersToSurvive()
})

test("KEEP_APPS keeps the folder and says where it is", () => {
  vi.stubEnv("KEEP_APPS", "1")
  const { directory, teardown } = start()

  try {
    teardown!()
    expect(existsSync(join(directory, "package", "package.json"))).toBe(true)
    expect(console.log).toHaveBeenCalledWith("The apps are in " + directory)
    expectOthersToSurvive()
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
