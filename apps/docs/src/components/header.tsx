import { docsLink } from "~/lib/links"
import { Link } from "@tanstack/react-router"
import { useSearchContext } from "fumadocs-ui/contexts/search"
import { ThemeSwitch } from "fumadocs-ui/layouts/shared/slots/theme-switch"
import { LogoGithub, Magnifier } from "@gravity-ui/icons"

export const repo = "https://github.com/auth-ts/auth-ts"

function SearchTrigger({ className = "", full = false }: { className?: string; full?: boolean }) {
  const { hotKey, setOpenSearch, open } = useSearchContext()
  return (
    <button
      type="button"
      aria-label="Open Search"
      data-search-full={full ? "" : undefined}
      aria-haspopup="dialog"
      aria-expanded={open}
      className={
        (full
          ? "inline-flex items-center gap-2 rounded-lg border bg-fd-secondary/50 p-1.5 ps-2 text-sm text-fd-muted-foreground hover:bg-fd-accent "
          : "p-2 ") + className
      }
      onClick={() => setOpenSearch(true)}
    >
      <Magnifier aria-hidden="true" />
      {full && (
        <>
          Search
          <span className="ms-auto inline-flex gap-0.5">
            {hotKey.map((key, i) => (
              <kbd className="rounded-md border bg-fd-background px-1.5" key={i}>
                {key.display}
              </kbd>
            ))}
          </span>
        </>
      )}
    </button>
  )
}

function FullSearchTrigger({ className }: { className?: string }) {
  return <SearchTrigger full className={className} />
}

export const searchTrigger = { sm: SearchTrigger, full: FullSearchTrigger }

export function Brand() {
  return (
    <span className="brand">
      <img src="/favicon.svg" alt="" width="34" height="34" />
      auth.ts
    </span>
  )
}

export function Tools() {
  return (
    <div className="tools">
      <a href={repo} aria-label="GitHub">
        <LogoGithub />
      </a>
      <ThemeSwitch mode="light-dark-system" />
    </div>
  )
}

export const navigation = [
  { text: "Docs", slug: "" },
  { text: "Configurator", slug: "configurator" },
  { text: "Reference", slug: "reference/actions" }
]

export function SiteNav() {
  return (
    <nav className="site-nav" aria-label="Main">
      {navigation.map(({ slug, text }) => (
        <Link key={slug} {...docsLink(slug)}>
          {text}
        </Link>
      ))}
    </nav>
  )
}
