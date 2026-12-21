import { docsLink } from "~/lib/links"
import { Link } from "@tanstack/react-router"
import { useSearchContext } from "fumadocs-ui/contexts/search"
import { useTheme } from "fumadocs-ui/provider/base"
import { Moon, Sun, LogoGithub, Magnifier } from "@gravity-ui/icons"
import { Logo } from "./logo"

export const repo = "https://github.com/auth-ts/auth-ts"

function SearchTrigger({ className = "", full = false }: { className?: string; full?: boolean }) {
  const { hotKey, setOpenSearch, open } = useSearchContext()
  return (
    <button
      type="button"
      aria-label="Open Search"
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
      <Logo />
      auth.ts
    </span>
  )
}

export function Tools() {
  const { setTheme, resolvedTheme } = useTheme()
  return (
    <div className="tools">
      <a href={repo} aria-label="GitHub">
        <LogoGithub />
      </a>
      <button
        type="button"
        aria-label="Toggle theme"
        onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
      >
        <Sun className="sun" />
        <Moon className="moon" />
      </button>
    </div>
  )
}

export function SiteNav() {
  return (
    <nav className="site-nav" aria-label="Main">
      <Link {...docsLink()}>Docs</Link>
      <Link {...docsLink("configurator")}>Configurator</Link>
      <Link {...docsLink("reference/actions")}>Reference</Link>
    </nav>
  )
}

export function SiteHeader() {
  return (
    <header className="site-header">
      <div className="frame">
        <Link to="/">
          <Brand />
        </Link>
        <SiteNav />
        <FullSearchTrigger className="ms-auto my-auto w-52 max-md:hidden" />
        <SearchTrigger className="ms-auto md:hidden" />
        <Tools />
      </div>
    </header>
  )
}
