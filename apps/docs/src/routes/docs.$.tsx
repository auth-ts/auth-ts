import { Walkthrough, ActionList } from "~/components/walkthrough"
import { Configurator } from "~/components/configurator"
import { createFileRoute, notFound } from "@tanstack/react-router"
import { createIsomorphicFn } from "@tanstack/react-start"
import { useFumadocsLoader } from "fumadocs-core/source/client"
import { DocsLayout } from "fumadocs-ui/layouts/notebook"
import { DocsPage, DocsTitle, DocsDescription, DocsBody } from "fumadocs-ui/layouts/notebook/page"
import defaultComponents from "fumadocs-ui/mdx"
import { use } from "react"
import { Brand, SiteNav, Tools, searchTrigger } from "~/components/header"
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
  loader: async ({ params }) => {
    const { pageTree, pages } = await index()
    const key = params._splat?.split("/").filter(Boolean).join("/") ?? ""
    const data = Object.hasOwn(pages, key) ? pages[key] : undefined
    if (!data) throw notFound()
    await docsClient.getPage(data.path)?.preload()
    return { ...data, pageTree }
  },
  head: ({ loaderData: d }) =>
    d
      ? {
          meta: [
            { title: d.title + " | auth.ts" },
            { name: "description", content: d.description }
          ],
          links: [{ rel: "canonical", href: "https://authts.dev" + d.url }]
        }
      : {},
  component: Page
})

function Page() {
  const data = useFumadocsLoader(Route.useLoaderData())
  const page = docsClient.getPage(data.path)
  if (!page) throw notFound()
  const { body: MDX, toc } = use(page.load())
  return (
    <DocsLayout
      nav={{ title: <Brand />, mode: "top", children: <SiteNav /> }}
      sidebar={{ defaultOpenLevel: 1, collapsible: false }}
      tree={data.pageTree}
      tabs={false}
      slots={{ themeSwitch: Tools, searchTrigger }}
    >
      <DocsPage key={data.path} toc={toc} full={data.url === "/docs/configurator"}>
        <DocsTitle>
          {data.title.split("_").map((word, i) => (
            <span key={i}>
              {i > 0 && (
                <>
                  _<wbr />
                </>
              )}
              {word}
            </span>
          ))}
        </DocsTitle>
        <DocsDescription>{data.description}</DocsDescription>
        <DocsBody>
          <MDX components={{ ...defaultComponents, Walkthrough, ActionList, Configurator }} />
        </DocsBody>
      </DocsPage>
    </DocsLayout>
  )
}
