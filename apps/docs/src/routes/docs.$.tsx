import { pageHead } from "~/lib/metadata"
import { ArrowUpRight } from "@gravity-ui/icons"
import { Walkthrough, ActionList } from "~/components/walkthrough"
import { Configurator } from "~/components/configurator"
import { createFileRoute, notFound } from "@tanstack/react-router"
import { createIsomorphicFn } from "@tanstack/react-start"
import { useFumadocsLoader } from "fumadocs-core/source/client"
import { DocsLayout } from "fumadocs-ui/layouts/notebook"
import { DocsPage, DocsTitle, DocsDescription, DocsBody } from "fumadocs-ui/layouts/notebook/page"
import defaultComponents from "fumadocs-ui/mdx"
import { Fragment, use, type ComponentProps } from "react"
import { Brand, SiteNav, Tools, searchTrigger, repo } from "~/components/header"
import { docsClient } from "~/lib/collections"
import { pageIndex } from "~/lib/source"
let request: Promise<typeof pageIndex> | undefined

const index = createIsomorphicFn()
  .server(() => pageIndex)
  .client(() => {
    request ??= fetch("/pages.json").then((r) => r.json())

    request.catch(() => {
      request = undefined
    })

    return request
  })

export const Route = createFileRoute("/docs/$")({
  // What a walkthrough shows first.
  validateSearch: (search): { path?: string } =>
    typeof search.path === "string" ? { path: search.path } : {},
  loader: async ({ params }) => {
    const { pageTree, pages } = await index()
    const key = params._splat?.split("/").filter(Boolean).join("/") ?? ""
    const data = Object.hasOwn(pages, key) ? pages[key] : undefined
    if (!data) throw notFound()
    await docsClient.getPage(data.path)?.preload()
    return { ...data, pageTree }
  },
  head: async ({ loaderData: data }) => {
    if (!data) return {}
    // A prerendered page doesn't run the loader again, but React waits for this. If the content
    // still had to load, a theme that differs from the system's would make React empty the page.
    await docsClient.getPage(data.path)?.preload()
    return pageHead(data.url, data.title + " | auth.ts", data.description ?? data.title)
  },
  component: Page
})

// Break long names at word boundaries without changing the text copied from the page.
function breakAtUnderscores(text: string) {
  return text.split("_").map((word, i) => (
    <Fragment key={i}>
      {i > 0 && (
        <>
          _<wbr />
        </>
      )}
      {word}
    </Fragment>
  ))
}

function InlineCode({ children, ...props }: ComponentProps<"code">) {
  return (
    <code {...props}>
      {typeof children === "string" && children.includes("_")
        ? breakAtUnderscores(children)
        : children}
    </code>
  )
}

function Page() {
  const data = useFumadocsLoader(Route.useLoaderData())
  const page = docsClient.getPage(data.path)
  if (!page) throw notFound()
  const { body: MDX, toc } = use(page.load())

  const contents =
    data.path === "reference/server.mdx" ? toc.filter((item) => item.depth === 2) : toc

  const guide = !data.path.startsWith("reference/")
  return (
    <DocsLayout
      nav={{ title: <Brand />, mode: "top", children: <SiteNav /> }}
      sidebar={{ defaultOpenLevel: 1, collapsible: false }}
      tree={data.pageTree}
      tabs={false}
      slots={{ themeSwitch: Tools, searchTrigger }}
    >
      <DocsPage key={data.path} toc={contents} full={data.url === "/docs/configurator"}>
        <DocsTitle>{breakAtUnderscores(data.title)}</DocsTitle>
        <DocsDescription>{data.description}</DocsDescription>
        <DocsBody>
          <MDX
            components={{
              ...defaultComponents,
              code: InlineCode,
              Walkthrough,
              ActionList,
              Configurator
            }}
          />
        </DocsBody>
        {guide && (
          <a className="edit-guide" href={repo + "/edit/main/apps/docs/content/docs/" + data.path}>
            Edit on GitHub <ArrowUpRight width={14} height={14} />
          </a>
        )}
      </DocsPage>
    </DocsLayout>
  )
}
