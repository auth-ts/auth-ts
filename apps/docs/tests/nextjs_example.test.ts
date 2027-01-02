import { readFileSync } from "node:fs"
import { expect, test } from "vitest"

const example = "../../examples/nextjs-app-router/"
const read = (path: string) => readFileSync(path, "utf8")

const guides = ["installation", "database", "first-sign-in"]
  .map((page) => read(`content/docs/${page}.mdx`))
  .join("\n")

function getSample(path: string): string {
  const [, code] = guides.split(` title="${path}"\n`, 2)
  return code.slice(0, code.indexOf("```"))
}

test.for([
  "drizzle.config.ts",
  "src/lib/auth-client.ts",
  "src/lib/database.ts",
  "src/lib/field-form.tsx",
  "src/lib/run-action.ts"
])("%s is the same as for TanStack Start", (path) => {
  expect(read(example + path)).toBe(getSample(path))
})

test.for(["sign-up", "sign-in"])("the forms of %s are the same too", (name) => {
  // Only what connects the page to the framework is different.
  const getComponents = (source: string) =>
    source.slice(source.search(/^(export default )?function /m)).replace(/^export default /, "")

  const page = read(`${example}src/app/${name}/page.tsx`)
  expect(page).toMatch(/^"use client"\n/)
  expect(getComponents(page)).toBe(getComponents(getSample(`src/routes/${name}.tsx`)))
})

test("the guide shows every file of the example that has something for Next.js", () => {
  const guide = read("content/docs/nextjs.mdx")

  const included = Array.from(
    guide.matchAll(
      /<include lang="tsx?" meta='title="(.+)"'>\n {2}\.\.\/\.\.\/\.\.\/\.\.\/(.+)\n/g
    ),
    ([, title, path]) => ({ title, path: path.replace("examples/nextjs-app-router/", "") })
  )

  for (const { title, path } of included) expect(path).toBe(title)

  expect(included.map(({ path }) => path)).toEqual([
    "src/lib/auth.ts",
    "src/app/api/auth/[...all]/route.ts",
    "src/lib/session.ts",
    "src/app/sign-up/page.tsx",
    "src/app/sign-in/page.tsx",
    "src/app/account/page.tsx",
    "src/app/account/sign-out-button.tsx",
    "src/app/account/actions.ts"
  ])

  // The versions that the tests use.
  const { dependencies } = JSON.parse(read(example + "package.json"))
  expect(guide).toContain(`Next.js ${dependencies.next} and React ${dependencies.react}`)
})
