import { readFileSync, writeFileSync } from "node:fs"
import { strict as assert } from "node:assert"
const read = (path) => readFileSync("dist/client" + path, "utf8")
const { pages } = JSON.parse(read("/pages.json"))
const search = read("/search.json")
JSON.parse(search)
const urls = new Set(["/", ...Object.values(pages).map((p) => p.url)])

for (const name of Object.keys(JSON.parse(readFileSync("src/generated/actions.json", "utf8")))) {
  assert(urls.has("/docs/reference/action/" + name), name)
}

const broken = []

for (const url of urls) {
  const html = read(url === "/" ? "/index.html" : url + "/index.html")
  assert(html.includes("<h1"), "Missing heading on " + url)
  if (url !== "/") assert(search.includes('"' + url + '"'), "Missing in search " + url)

  for (const [, link] of html.matchAll(/href="(\/[^"?#]*)/g)) {
    if (link.startsWith("/docs") && !urls.has(link)) broken.push(url + " -> " + link)
  }
}

assert.deepEqual(broken, [])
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
