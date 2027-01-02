import { execFileSync } from "node:child_process"
import { mkdirSync, rmSync, symlinkSync } from "node:fs"
import { join, resolve } from "node:path"
import type { TestProject } from "vitest/node"
import { createRunDirectory, getPackageDirectory } from "./helpers/run_directory"

/** Packs the library like a release does, so the apps get the same files as from npm. */
export default function setup(project: Pick<TestProject, "provide">): () => void {
  const runDirectory = createRunDirectory()
  project.provide("runDirectory", runDirectory)

  function teardown(): void {
    if (process.env.KEEP_APPS) console.log("The apps are in " + runDirectory)
    else rmSync(runDirectory, { recursive: true, force: true })
  }

  try {
    packLibrary(runDirectory)
  } catch (error) {
    // Vitest only gets the teardown from a setup that finishes.
    teardown()
    throw error
  }

  return teardown
}

function packLibrary(runDirectory: string): void {
  const packageDirectory = getPackageDirectory(runDirectory)
  mkdirSync(packageDirectory)
  const source = resolve("../../packages/auth")
  const tarball = join(runDirectory, "auth.tgz")
  execFileSync("pnpm", ["pack", "--out", tarball], { cwd: source, stdio: "pipe" })

  execFileSync("tar", ["-xzf", tarball, "-C", packageDirectory, "--strip-components=1"])

  // Its own dependencies, and the driver that only some apps install.
  for (const name of [
    "@noble/hashes",
    "@oslojs/encoding",
    "@phi-ag/argon2",
    "jiti",
    "jose",
    "mongodb"
  ]) {
    const link = join(packageDirectory, "node_modules", name)
    mkdirSync(join(link, ".."), { recursive: true })
    symlinkSync(join(source, "node_modules", name), link, "dir")
  }
}
