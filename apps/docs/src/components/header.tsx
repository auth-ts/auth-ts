import { Link } from "@tanstack/react-router"
import { FullSearchTrigger, SearchTrigger } from "fumadocs-ui/layouts/shared/slots/search-trigger"
import { useTheme } from "fumadocs-ui/provider/base"
import { Moon, Sun } from "lucide-react"
import { GitHubIcon } from "./github-icon"
import { Logo } from "./logo"

export const repo = "https://github.com/auth-ts/auth-ts"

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
        <GitHubIcon />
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
      <a href="/docs">Docs</a>
      <a href="/docs/configurator">Configurator</a>
      <a href="/docs/reference/actions">Reference</a>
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
