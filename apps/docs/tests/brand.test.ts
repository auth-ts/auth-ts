import { readFileSync } from "node:fs"
import { expect, test } from "vitest"

test("the docs and standalone demos share the same shield and tint", () => {
  const shield = readFileSync("../../favicon.svg", "utf8")
  const tint = /fill="(#[\da-f]+)"/i.exec(shield)?.[1]
  expect(tint).toBeDefined()

  const demos = ["d1", "mongodb", "neon"].map((name) => "../../examples/tanstack-start-" + name)

  for (const app of [".", ...demos]) {
    expect(readFileSync(app + "/public/favicon.svg", "utf8"), app).toBe(shield)
    const css = app === "." ? "src/styles.css" : "src/styles/base.css"
    expect(readFileSync(app + "/" + css, "utf8"), app).toContain(`--accent: ${tint};`)
  }
})
