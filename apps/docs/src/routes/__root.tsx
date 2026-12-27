import inter from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url"
import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router"
import { RootProvider } from "fumadocs-ui/provider/tanstack"
import { lazy } from "react"
import { ThemeChoice } from "~/components/theme"
import styles from "../styles.css?url"

const SearchDialog = lazy(() => import("~/components/search"))

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "auth.ts | Authentication for TypeScript" }
    ],
    links: [
      // Without this, the browser only finds the font once the stylesheet has loaded, and the text
      // changes font after it's drawn. Fonts are always fetched with CORS, so a preload without
      // `crossOrigin` would download it twice.
      { rel: "preload", href: inter, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: styles },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" }
    ]
  }),
  component: () => (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body className="flex min-h-screen flex-col">
        <RootProvider
          search={{ SearchDialog }}
          theme={{ defaultTheme: "system", enableSystem: true }}
        >
          <ThemeChoice />
          <Outlet />
        </RootProvider>
        <Scripts />
      </body>
    </html>
  )
})
