import { createFileRoute, notFound } from "@tanstack/react-router"
import { createIsomorphicFn } from "@tanstack/react-start"
import { useFumadocsLoader } from "fumadocs-core/source/client"
import { DocsLayout as NotebookLayout } from "fumadocs-ui/layouts/notebook"
// The notebook layout ships its own page module; the generic `fumadocs-ui/page`
// is the docs layout's, and the two lay their table of contents out differently.
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  ViewOptionsPopover
} from "fumadocs-ui/layouts/notebook/page"
import { Header } from "fumadocs-ui/layouts/notebook/slots/header"
import { type ComponentProps, use } from "react"
import { OpenAPIPage } from "~/components/api-page"
import { SectionTabs } from "~/components/section-tabs"
import { HeaderActions } from "~/components/site-header"
import { docsClient } from "~/lib/collections"
import { navTitle, REPO_URL } from "~/lib/layout.shared"
import { pageIndex } from "~/lib/source"
import { getMDXComponents } from "~/mdx-components"

let pageIndexRequest: Promise<typeof pageIndex> | undefined

const loadPageIndex = createIsomorphicFn()
  .server(() => pageIndex)
  .client(() => {
    pageIndexRequest ??= fetch("/api/pages.json").then((response) =>
      response.json()
    )
    pageIndexRequest.catch(() => {
      pageIndexRequest = undefined
    })

    return pageIndexRequest
  })

export const Route = createFileRoute("/docs/$")({
  component: DocumentationPage,
  loader: async ({ params }) => {
    const { pageTree, documents, pages } = await loadPageIndex()
    const slugs = params._splat?.split("/").filter(Boolean) ?? []
    const page = pages[slugs.join("/")]
    if (!page) throw notFound()

    if (page.type === "docs") {
      await docsClient.getPage(page.path)?.preload()

      return { ...page, pageTree }
    }

    const payload = documents[page.document]
    if (!payload) throw notFound()

    return { ...page, pageTree, props: { ...page.props, payload } }
  },
  head: ({ loaderData }) => ({
    meta: loaderData
      ? [
          { title: `${loaderData.title} | auth.ts` },
          { name: "description", content: loaderData.description }
        ]
      : []
  })
})

interface PageSource {
  path: string
  url: string
  title?: string
  description?: string
}

function MDXContent({ path, url, title, description }: PageSource) {
  const page = docsClient.getPage(path)
  if (!page) throw new Error(`No content for ${path}`)

  const { body: MDX, toc } = use(page.load())
  const markdownUrl = `/llms.mdx${url}.md`

  return (
    <DocsPage
      toc={toc}
      tableOfContent={{ style: "clerk", container: { className: "pt-6" } }}
      className="md:pt-6 xl:pt-6"
    >
      <DocsTitle>{title}</DocsTitle>
      <DocsDescription>{description}</DocsDescription>
      <div className="border-fd-border -mt-2 flex items-center gap-2 border-b pb-6">
        <MarkdownCopyButton markdownUrl={markdownUrl} />
        <ViewOptionsPopover
          markdownUrl={markdownUrl}
          githubUrl={`${REPO_URL}/blob/main/apps/docs/content/docs/${path}`}
        />
      </div>
      <DocsBody>
        <MDX components={getMDXComponents()} />
      </DocsBody>
    </DocsPage>
  )
}

// Full width; contained so gutters don't squeeze the page.
function FullWidthHeader(props: ComponentProps<"header">) {
  return (
    <Header
      {...props}
      style={{ gridColumn: "1 / -1" }}
      className="border-b [contain:inline-size] md:[&>[data-header-body]>div]:flex-none md:[&>[data-header-body]>div:first-child]:pe-4 md:[&>[data-header-body]>div:last-child]:ps-4 [&>[data-header-body]>button]:mx-auto *:data-header-body:mx-auto *:data-header-body:w-full *:data-header-body:max-w-[var(--fd-layout-width,97rem)] *:data-header-body:border-b-0"
    />
  )
}

function SidebarBanner({ children }: ComponentProps<"div">) {
  return (
    <div className="flex flex-col gap-3 p-4 pb-2 md:hidden">
      {children}
      <SectionTabs className="border-b px-2" />
    </div>
  )
}

function DocumentationPage() {
  const data = useFumadocsLoader(Route.useLoaderData())

  return (
    <NotebookLayout
      nav={{
        title: navTitle,
        mode: "top",
        children: <SectionTabs className="ms-6 self-stretch max-md:hidden" />
      }}
      sidebar={{
        banner: SidebarBanner,
        collapsible: false,
        className: "md:[&_[data-id$='-viewport']]:pt-6"
      }}
      tabs={false}
      slots={{ header: FullWidthHeader, themeSwitch: HeaderActions }}
      tree={data.pageTree}
    >
      {data.type === "openapi" ? (
        <DocsPage full className="md:pt-6 xl:pt-6">
          <DocsTitle>{data.title}</DocsTitle>
          <DocsDescription>{data.description}</DocsDescription>
          <DocsBody>
            <OpenAPIPage {...data.props} />
          </DocsBody>
        </DocsPage>
      ) : (
        <MDXContent
          path={data.path}
          url={data.url}
          title={data.title}
          description={data.description}
        />
      )}
    </NotebookLayout>
  )
}
