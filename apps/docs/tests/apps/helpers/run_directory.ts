import { mkdirSync, mkdtempSync } from "node:fs"
import { join, resolve } from "node:path"

declare module "vitest" {
  interface ProvidedContext {
    /** The folder of this run, with the packed library and every app. */
    runDirectory: string
  }
}

// In the workspace, so that Vite can serve the linked packages. No folder above it has packages that
// an app could find without installing them.
export const runsDirectory = resolve("../../.apps")

/** A new folder for one run. Others can be there too, so only ever delete this one. */
export function createRunDirectory(): string {
  mkdirSync(runsDirectory, { recursive: true })
  return mkdtempSync(join(runsDirectory, "run-"))
}

export const getPackageDirectory = (runDirectory: string) => join(runDirectory, "package")
