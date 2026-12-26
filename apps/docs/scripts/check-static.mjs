import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { strict as assert } from "node:assert"
const read = (path) => readFileSync("dist/client" + path, "utf8")
const { pages } = JSON.parse(read("/pages.json"))
const search = read("/search.json")
JSON.parse(search)
const entries = Object.values(pages)
const urls = new Set(["/", ...entries.map((p) => p.url)])

assert.equal(
  new Set(entries.map((p) => p.title)).size,
  entries.length,
  "Docs titles must be distinct in tabs and search"
)

const image = readFileSync("dist/client/social.png")
assert.equal(image.readUInt32BE(16), 1200)
assert.equal(image.readUInt32BE(20), 630)

for (const name of Object.keys(JSON.parse(readFileSync("src/generated/actions.json", "utf8")))) {
  assert(urls.has("/docs/reference/action/" + name), name)
}

const broken = []

const documents = new Map(
  Array.from(urls, (url) => [url, read(url === "/" ? "/index.html" : url + "/index.html")])
)

for (const [url, html] of documents) {
  const head = html.split("</head>")[0]

  for (const tag of [
    "og:title",
    "og:url",
    "og:image",
    "og:description",
    "twitter:card",
    "twitter:image"
  ]) {
    assert(head.includes('"' + tag + '"'), "Missing " + tag + " on " + url)
  }

  assert(html.includes("<h1"), "Missing heading on " + url)
  if (url !== "/") assert(search.includes('"' + url + '"'), "Missing in search " + url)

  for (const [, link, anchor] of html.matchAll(/href="(\/docs[^"?#]*)(?:#([^"]+))?"/g)) {
    if (!documents.has(link) || (anchor && !documents.get(link).includes('id="' + anchor + '"')))
      broken.push(url + " -> " + link + (anchor ? "#" + anchor : ""))
  }
}

// GitHub and npm show these files, so the build of this site has to check their links to it.
for (const file of ["README.md", "SECURITY.md", "PILCROW_DIFFERENCES.md", "CONTRIBUTING.md"]) {
  const source = readFileSync("../../" + file, "utf8")

  for (const [link, path, anchor] of source.matchAll(
    /https:\/\/authts\.dev(\/[^\s)"'#]*)?(?:#([^\s)"']+))?/g
  )) {
    const page = documents.get(path ?? "/")
    if (!page && !anchor && statSync("dist/client" + path, { throwIfNoEntry: false })?.isFile())
      continue
    if (!page || (anchor && !page.includes('id="' + anchor + '"')))
      broken.push(file + " -> " + link)
  }

  for (const [link, path] of source.matchAll(
    /https:\/\/github\.com\/auth-ts\/auth-ts\/(?:blob|tree)\/main\/([^\s)#]+)/g
  )) {
    if (!existsSync("../../" + path)) broken.push(file + " -> " + link)
  }
}

// Relative links and links to a heading don't work the same on GitHub and npm.
for (const [, link] of readFileSync("../../README.md", "utf8").matchAll(/\]\(([^)]+)\)/g)) {
  if (!link.startsWith("https://")) broken.push("README.md -> " + link)
}

assert.deepEqual(broken, [])

// Check the code visitors actually receive, including content pulled in via MDX includes.
function samples(url) {
  return Array.from(documents.get(url).matchAll(/<pre\b[^>]*>([\s\S]*?)<\/pre>/g), ([, html]) =>
    html.replace(/<[^>]*>/g, "").replaceAll("&quot;", '"')
  )
}

for (const url of ["/docs/sign-up/passkey", "/docs/account/add-passkey"]) {
  const sample = samples(url).find((code) => code.includes("navigator.credentials.create("))

  assert.match(
    sample ?? "",
    /rp:\s*\{\s*name:\s*"My app"/,
    "Missing placeholder for the app name on " + url
  )
}

const firstSignIn = samples("/docs/first-sign-in")

for (const path of ["/sign-up", "/sign-in", "/account"]) {
  assert(
    firstSignIn.some((code) => code.includes('createFileRoute("' + path + '")')),
    "Missing route in the first sign-in guide: " + path
  )
}

const origin = "https://authts.dev"

writeFileSync(
  "dist/client/sitemap.xml",
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    Array.from(urls, (url) => "<url><loc>" + origin + url + "</loc></url>").join("\n") +
    "</urlset>\n"
)

writeFileSync(
  "dist/client/robots.txt",
  "User-agent: *\nAllow: /\nSitemap: " + origin + "/sitemap.xml\n"
)

console.log("Verified " + urls.size + " prerendered pages and their links.")
