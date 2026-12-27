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

// An image needs its own request, so the shield would appear after the text next to it.
test("every page draws the shield itself instead of loading it", () => {
  const shield = readFileSync("../../favicon.svg", "utf8")
  const path = /\bd="([^"]+)"/.exec(shield)?.[1]
  const tint = /fill="(#[\da-f]+)"/i.exec(shield)?.[1]
  expect(path).toBeDefined()

  const demos = ["d1", "mongodb", "neon"].map(
    (name) => `../../examples/tanstack-start-${name}/src/routes/__root.tsx`
  )

  for (const file of ["src/components/header.tsx", "public/404.html", ...demos]) {
    const source = readFileSync(file, "utf8")
    const svg = /<svg\b[^>]*viewBox="0 0 64 64"[\s\S]*?<\/svg>/.exec(source)?.[0]
    expect(svg, file).toContain(`d="${path}"`)
    expect(svg, file).toContain(`fill="${tint}"`)
    expect(svg, file).toMatch(/fill-?rule="evenodd"/i)
    expect(svg, file).toContain('aria-hidden="true"')
    expect(source, file).not.toMatch(/src="[^"]*favicon/)
  }
})
