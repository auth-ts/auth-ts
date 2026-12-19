import type { Folder, Node } from "fumadocs-core/page-tree"
import { loader } from "fumadocs-core/source"
import { icons } from "lucide-react"
import { createElement } from "react"
import { docs } from "./collections"
import { openapi, routeSegments, tagOrder, tagSlug } from "./openapi"

const BASE_DIR = "reference/http-api"

const TAG_BY_SLUG = new Map(tagOrder.map((tag) => [tagSlug(tag), tag]))

function rankOf(node: Node) {
  const slug =
    node.type === "folder" ? node.$ref?.folder.split("/").pop() : undefined
  const tag = slug ? TAG_BY_SLUG.get(slug) : undefined

  return tag ? tagOrder.indexOf(tag) : Number.MAX_SAFE_INTEGER
}

function leaves(node: Node): Node[] {
  return node.type === "folder" ? node.children.flatMap(leaves) : [node]
}

// Sidebar flattens the URL's per-segment levels.
function openAPIFolder(node: Folder, folderPath: string) {
  if (folderPath === BASE_DIR) {
    const children = [...node.children].sort(
      (left, right) => rankOf(left) - rankOf(right)
    )

    return { ...node, name: "HTTP API", children }
  }

  if (!folderPath.startsWith(`${BASE_DIR}/`)) return node

  const tag = TAG_BY_SLUG.get(folderPath.slice(BASE_DIR.length + 1))
  if (!tag) return node

  return { ...node, name: tag, children: node.children.flatMap(leaves) }
}

export const source = loader({
  baseUrl: "/docs",
  source: {
    docs: docs.toFumadocsSource(),
    openapi: await openapi.staticSource({
      baseDir: BASE_DIR,
      per: "custom",
      // Route as title: summaries read as sentences.
      toPages(builder) {
        for (const operation of builder.extract().operations) {
          const resolved = builder.fromExtractedOperation(operation)
          if (!resolved) continue

          const tag = resolved.operation.tags?.[0] ?? "Untagged"
          const method = operation.method.toLowerCase()
          const segments = [
            tagSlug(tag),
            method,
            ...routeSegments(operation.path)
          ]

          builder.create({
            type: "operation",
            schemaId: builder.id,
            item: operation,
            path: `${segments.join("/")}.mdx`,
            info: {
              title: operation.path,
              description: resolved.operation.summary,
              deprecated: resolved.operation.deprecated
            }
          })
        }
      }
    })
  },
  plugins: [openapi.loaderPlugin()],
  pageTree: {
    transformers: [{ folder: openAPIFolder }]
  },
  icon(icon) {
    if (icon && icon in icons) {
      return createElement(icons[icon as keyof typeof icons])
    }
  }
})

type OpenAPIPageProps = ReturnType<
  Extract<
    (typeof source)["$inferPage"],
    { type: "openapi" }
  >["data"]["getOpenAPIPageProps"]
>

const documents: Record<string, OpenAPIPageProps["payload"]> = {}

const pages = Object.fromEntries(
  source.getPages().map((page) => {
    const shared = {
      title: page.data.title,
      description: page.data.description
    }

    if (page.type !== "openapi") {
      return [
        page.slugs.join("/"),
        { ...shared, type: "docs" as const, path: page.path, url: page.url }
      ]
    }

    const { payload, ...props } = page.data.getOpenAPIPageProps()
    const document = page.data.getSchema().id
    documents[document] = payload

    return [
      page.slugs.join("/"),
      { ...shared, type: "openapi" as const, document, props }
    ]
  })
)

export const pageIndex = {
  pageTree: await source.serializePageTree(source.pageTree),
  documents,
  pages
}

type Page = (typeof source)["$inferPage"]
type Definitions = Record<string, Record<string, unknown>>

function collectDefinitions(
  value: unknown,
  components: Definitions,
  definitions: Definitions
) {
  if (value === null || typeof value !== "object") return

  for (const [key, nested] of Object.entries(value)) {
    const pointers =
      key === "$ref" && typeof nested === "string"
        ? [nested]
        : key === "security" && Array.isArray(nested)
          ? nested.flatMap((requirement: object) =>
              Object.keys(requirement).map(
                (name) => `#/components/securitySchemes/${name}`
              )
            )
          : []
    if (pointers.length === 0) {
      collectDefinitions(nested, components, definitions)
      continue
    }

    for (const pointer of pointers) {
      const [, , section = "", name = ""] = pointer.split("/")
      const definition = components[section]?.[name]
      if (definition === undefined || definitions[section]?.[name]) continue

      definitions[section] = { ...definitions[section], [name]: definition }
      collectDefinitions(definition, components, definitions)
    }
  }
}

function operationDocument(page: Extract<Page, { type: "openapi" }>) {
  const { bundled } = page.data.getSchema()
  const paths: Record<string, Record<string, unknown>> = {}
  for (const { path, method } of page.data.getOpenAPIPageProps().operations ??
    []) {
    paths[path] = { ...paths[path], [method]: bundled.paths?.[path]?.[method] }
  }

  const components: Definitions = {}
  collectDefinitions(
    paths,
    (bundled.components ?? {}) as Definitions,
    components
  )

  return { paths, components }
}

function titled(page: Page, text: string) {
  return `# ${page.data.title} (${page.url})\n\n${text}`
}

// Processed text renders auto-type-tables, drops JSX.
export async function getLLMText(page: Page) {
  return titled(
    page,
    page.type === "openapi"
      ? JSON.stringify(operationDocument(page), null, 2)
      : await page.data.getText("processed")
  )
}

const MAX_FULL_TEXT_BYTES = 1_000_000

// Throws on a repeat, failing the build.
export async function getLLMFullText() {
  const components: Definitions = {}
  const pages = await Promise.all(
    source.getPages().map(async (page) => {
      if (page.type !== "openapi") return getLLMText(page)

      const document = operationDocument(page)
      for (const [section, definitions] of Object.entries(
        document.components
      )) {
        components[section] = { ...components[section], ...definitions }
      }

      return titled(page, JSON.stringify({ paths: document.paths }, null, 2))
    })
  )
  const text = [
    ...pages,
    `# Shared definitions (/openapi.json)\n\n${JSON.stringify({ components }, null, 2)}`
  ].join("\n\n")

  const compact = text.replace(/\s+/g, "")
  const repeated = Object.values(documents)
    .flatMap(({ bundled }) => Object.values(bundled?.components ?? {}))
    .flatMap((section) => Object.entries(section))
    .filter(
      ([name, definition]) =>
        compact.split(
          `${JSON.stringify(name)}:${JSON.stringify(definition).replace(/\s+/g, "")}`
        ).length > 2
    )
    .map(([name]) => name)
  const bytes = new TextEncoder().encode(text).byteLength
  if (repeated.length > 0 || bytes > MAX_FULL_TEXT_BYTES) {
    throw new Error(
      `llms-full.txt is ${bytes} bytes (limit ${MAX_FULL_TEXT_BYTES}) and repeats: ${repeated.join(", ") || "nothing"}`
    )
  }

  return text
}
