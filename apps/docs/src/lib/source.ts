import { loader } from "fumadocs-core/source"
import { docs } from "./collections"
export const source = loader({
  baseUrl: "/docs",
  source: docs.toFumadocsSource(),
  pageTree: {
    transformers: [
      {
        file(node) {
          const match = /^\/docs\/sign-(?:in|up)\/(password|passkey)$/.exec(node.url)
          if (!match) return node
          return { ...node, name: match[1] === "password" ? "Password" : "Passkey" }
        }
      }
    ]
  }
})
export const pageIndex = {
  pageTree: await source.serializePageTree(source.pageTree),
  pages: Object.fromEntries(
    source
      .getPages()
      .map(({ path, url, slugs, data }) => [
        slugs.join("/"),
        { path, url, title: data.title, description: data.description }
      ])
  )
}
