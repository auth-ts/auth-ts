import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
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

const assets = readdirSync("dist/client/assets").map((name) => "/assets/" + name)
const stylesheets = assets.filter((path) => path.endsWith(".css"))
const fonts = assets.filter((path) => path.endsWith(".woff2"))
const inter = fonts.filter((path) => path.includes("/inter-latin-wght-normal-"))
assert.equal(inter.length, 1, "The preload and the stylesheet must share one Inter file")

assert(
  stylesheets.some((path) => read(path).includes(inter[0])),
  "The stylesheet doesn't use " + inter[0]
)

const faces = stylesheets.flatMap((path) => read(path).match(/@font-face\s*\{[^}]*\}/g) ?? [])
const subsets = faces.map((face) => /url\(["']?([^"')]+)/.exec(face)?.[1])
assert.equal(faces.length, fonts.length, "Each font file needs exactly one face")
assert.deepEqual(new Set(subsets), new Set(fonts), "A font file has no face")

for (const face of faces) {
  assert.match(face, /font-display:\s*optional/, "A late font would change the text: " + face)
  assert.match(face, /font-weight:\s*100 900/, "Missing weights: " + face)
  assert.match(face, /unicode-range:/, "Missing subset: " + face)
}

const shield = /\bd="([^"]+)"/.exec(read("/favicon.svg"))[1]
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

  const preloads = head.match(/<link\b[^>]*\bas="font"[^>]*>/g) ?? []
  assert.equal(preloads.length, 1, "Expected one font preload on " + url)
  assert(preloads[0].includes('href="' + inter[0] + '"'), "Wrong font preload on " + url)
  assert.match(preloads[0], /crossorigin/i, "The font would download twice on " + url)
  assert(html.includes("<h1"), "Missing heading on " + url)

  // The logo and the theme switch have to be right before any script or image has loaded.
  const brands = html.match(/<span class="brand">.*?<\/span>/g) ?? []
  assert(brands.length > 0, "Missing logo on " + url)
  for (const brand of brands) assert(brand.includes(shield), "The logo isn't inline on " + url)
  assert(!/<img\b[^>]*favicon/.test(html), "The logo is loaded as an image on " + url)
  assert(!/<link\b[^>]*\bas="image"/.test(html), "Unexpected image preload on " + url)

  const [beforeSwitch, themeSwitch] = html.split("data-theme-toggle")
  assert(beforeSwitch.includes("dataset.themeChoice="), "The theme is read too late on " + url)

  for (const label of ["Light", "Dark", "System"]) {
    assert(themeSwitch?.includes('aria-label="' + label + '"'), "Missing " + label + " on " + url)
  }

  if (url !== "/") assert(search.includes('"' + url + '"'), "Missing in search " + url)

  for (const [, link, anchor] of html.matchAll(/href="(\/docs[^"?#]*)(?:#([^"]+))?"/g)) {
    if (!documents.has(link) || (anchor && !documents.get(link).includes('id="' + anchor + '"')))
      broken.push(url + " -> " + link + (anchor ? "#" + anchor : ""))
  }
}

const notFound = read("/404.html")
assert(notFound.includes(shield) && !notFound.includes("<img"), "The 404 page loads its logo")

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

// These names change with their contents, so a browser never has to ask for them again. Cloudflare
// also applies the rules to 404 responses. During a deploy, a rule for /assets/* could make a browser
// remember for a year that a new file is missing. Cloudflare allows 100 rules, too few for the
// scripts.
writeFileSync(
  "dist/client/_headers",
  [...stylesheets, ...fonts]
    .map((path) => path + "\n  Cache-Control: public, max-age=31536000, immutable\n")
    .join("")
)

console.log("Verified " + urls.size + " prerendered pages and their links.")
