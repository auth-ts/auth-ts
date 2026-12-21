import {
  HeadContent,
  Link,
  Outlet,
  Scripts,
  createRootRoute,
  useRouter
} from "@tanstack/react-router"
import { ThemeProvider, useTheme } from "next-themes"
import { type ReactNode, useEffect, useState } from "react"
import baseStylesheet from "../styles/base.css?url"

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "auth.ts example" }
    ],
    links: [{ rel: "stylesheet", href: baseStylesheet }]
  }),
  shellComponent: RootDocument,
  component: RootComponent
})

function RootDocument({ children }: { children: ReactNode }) {
  const router = useRouter()
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          nonce={router.options.ssr?.nonce}
          enableColorScheme={false}
        >
          {children}
        </ThemeProvider>
        <Scripts />
      </body>
    </html>
  )
}

function ThemePicker() {
  const { theme, setTheme } = useTheme()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  return (
    <label className="theme-picker">
      Theme
      <select
        disabled={!mounted}
        value={mounted ? theme : "system"}
        onChange={(event) => setTheme(event.target.value)}
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
  )
}

function RootComponent() {
  return (
    <>
      <header>
        <Link id="home-link" to="/">
          auth.ts example
        </Link>
        <ThemePicker />
      </header>
      <main>
        <Outlet />
      </main>
    </>
  )
}
