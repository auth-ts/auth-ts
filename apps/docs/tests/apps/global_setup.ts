import { execFileSync } from "node:child_process"
import { mkdirSync, rmSync, symlinkSync } from "node:fs"
import { join, resolve } from "node:path"
import { appsDirectory, packageDirectory } from "./helpers/app"

/** Packs the library like a release does, so the apps get the same files as from npm. */
export default function setup() {
  rmSync(appsDirectory, { recursive: true, force: true })
  mkdirSync(packageDirectory, { recursive: true })
  const source = resolve("../../packages/auth")
  const tarball = join(appsDirectory, "auth.tgz")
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

  return () => {
    if (!process.env.KEEP_APPS) rmSync(appsDirectory, { recursive: true, force: true })
  }
}
