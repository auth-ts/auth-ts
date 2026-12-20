import { HomeLayout } from "fumadocs-ui/layouts/home"
import { DefaultNotFound } from "fumadocs-ui/layouts/home/not-found"
import { SiteHeader } from "~/components/site-header"

export function NotFound() {
  return (
    <HomeLayout
      slots={{ header: SiteHeader }}
      className="[--fd-layout-width:97rem]"
    >
      <DefaultNotFound />
    </HomeLayout>
  )
}
