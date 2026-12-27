import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { describe, expect, test } from "vitest"

const demos = ["d1", "mongodb", "neon"].map((name) => {
  const app = `../../examples/tanstack-start-${name}/src`
  return { name, component: app + "/routes/__root.tsx", styles: app + "/styles/base.css" }
})

const apps = [
  { name: "docs", component: "src/components/theme.tsx", styles: "src/styles.css" },
  ...demos
]

describe.each(apps)("the theme switch of $name", ({ component, styles }) => {
  const script = /<ScriptOnce>\{`([^`]+)`\}<\/ScriptOnce>/.exec(
    readFileSync(component, "utf8")
  )?.[1]

  function choiceBeforeReact(getItem: (key: string) => string | null) {
    const dataset: { themeChoice?: string } = {}

    runInNewContext(script!, {
      localStorage: { getItem },
      document: { documentElement: { dataset } }
    })

    return dataset.themeChoice
  }

  test.each(["light", "dark", "system"])("shows a saved %s before React runs", (saved) => {
    expect(choiceBeforeReact((key) => (key === "theme" ? saved : null))).toBe(saved)
  })

  test("shows system without a saved theme, or when storage is blocked", () => {
    expect(choiceBeforeReact(() => null)).toBe("system")

    expect(
      choiceBeforeReact(() => {
        throw new Error("blocked")
      })
    ).toBe("system")
  })

  test.each(["Light", "Dark", "System"])("has a style for %s that needs no React", (label) => {
    expect(readFileSync(styles, "utf8")).toMatch(
      new RegExp(
        `\\[data-theme-choice="${label.toLowerCase()}"\\] [^,{]*\\[aria-label="${label}"\\]`
      )
    )
  })
})
