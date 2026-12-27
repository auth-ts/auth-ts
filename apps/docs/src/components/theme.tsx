import { ScriptOnce } from "@tanstack/react-router"
import { useTheme } from "fumadocs-ui/provider/base"
import { useLayoutEffect } from "react"

// The class on <html> says whether the page is dark, but not whether someone chose that or follows
// their system. This saves the choice next to it before the page is drawn, so the theme switch
// doesn't have to wait for React to show it.
export function ThemeChoice() {
  const { theme } = useTheme()

  useLayoutEffect(() => {
    if (theme) document.documentElement.dataset.themeChoice = theme
  }, [theme])

  return (
    <ScriptOnce>{`var choice="system";try{choice=localStorage.getItem("theme")||choice}catch{}document.documentElement.dataset.themeChoice=choice`}</ScriptOnce>
  )
}
