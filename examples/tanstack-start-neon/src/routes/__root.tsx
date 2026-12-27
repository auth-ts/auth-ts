import { Display, Moon, Sun } from "@gravity-ui/icons"
import {
  HeadContent,
  Link,
  Outlet,
  ScriptOnce,
  Scripts,
  createRootRoute,
  useRouter
} from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { ThemeProvider, useTheme } from "next-themes"
import { type ReactNode, useEffect, useLayoutEffect, useState } from "react"
import { AccountSwitcher } from "../lib/account-switcher"
import { auth } from "../lib/auth"
import { setShownSessionId } from "../lib/auth-client"
import baseStylesheet from "../styles/base.css?url"

const loadAccounts = createServerFn().handler(() => auth.getDeviceSessions(getRequest()))

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "auth.ts demo" }
    ],
    links: [
      { rel: "stylesheet", href: baseStylesheet },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" }
    ]
  }),
  // The accounts always belong with the page, so load both on every navigation.
  loader: { handler: () => loadAccounts(), staleReloadMode: "blocking" },
  shouldReload: true,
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

const themes = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Display }
]

function ThemePicker() {
  const { theme, setTheme } = useTheme()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])

  useLayoutEffect(() => {
    if (theme) document.documentElement.dataset.themeChoice = theme
  }, [theme])

  return (
    <div className="theme-picker" role="group" aria-label="Theme">
      {/* Shows the saved theme before React runs. */}
      <ScriptOnce>{`var choice="system";try{choice=localStorage.getItem("theme")||choice}catch{}document.documentElement.dataset.themeChoice=choice`}</ScriptOnce>
      {themes.map(({ value, label, icon: Icon }) => (
        <button
          type="button"
          key={value}
          title={label}
          aria-label={label}
          aria-pressed={mounted && theme === value}
          onClick={() => setTheme(value)}
        >
          <Icon aria-hidden="true" />
        </button>
      ))}
    </div>
  )
}

function RootComponent() {
  const accounts = Route.useLoaderData()
  const shownSessionId = accounts.find((account) => account.current)?.id
  useEffect(() => setShownSessionId(shownSessionId), [shownSessionId])

  return (
    <>
      <header>
        <Link id="home-link" to="/">
          <svg width="20" height="20" viewBox="0 0 64 64" fill="#6366f1" aria-hidden="true">
            <path
              fillRule="evenodd"
              d="M32 3 57 12v14c0 16-9 27-25 35C16 53 7 42 7 26V12Zm0 10v37c10-6 15-13 15-24v-7Z"
            />
          </svg>
          auth.ts demo
        </Link>
        <div id="header-controls">
          <AccountSwitcher accounts={accounts} />
          <ThemePicker />
        </div>
      </header>
      <main>
        <Outlet />
      </main>
    </>
  )
}
