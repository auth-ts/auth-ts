import { useStaticSearch } from "fumadocs-core/search/client"
import {
  SearchDialog,
  SearchDialogClose,
  SearchDialogContent,
  SearchDialogFooter,
  SearchDialogHeader,
  SearchDialogIcon,
  SearchDialogInput,
  SearchDialogList,
  SearchDialogOverlay,
  type SharedProps
} from "fumadocs-ui/components/dialog/search"
import { SEARCH_INDEX_URL } from "~/lib/search-index"

/**
 * Search over an index downloaded by the browser, rather than over a search
 * endpoint.
 *
 * The site is prerendered to static files, so there is no server left at
 * request time to answer queries — the index is built once during the build and
 * shipped as a file. Fumadocs' default dialog queries an API route instead,
 * which is why this one exists.
 */
export default function StaticSearchDialog(props: SharedProps) {
  const search = useStaticSearch({ from: SEARCH_INDEX_URL })

  return (
    <SearchDialog {...search} {...props}>
      <SearchDialogOverlay />
      <SearchDialogContent>
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput />
          <SearchDialogClose />
        </SearchDialogHeader>
        <SearchDialogList />
      </SearchDialogContent>
      <SearchDialogFooter />
    </SearchDialog>
  )
}
