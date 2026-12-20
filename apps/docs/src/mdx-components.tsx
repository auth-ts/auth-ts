import * as Twoslash from "fumadocs-twoslash/ui"
import { Accordion, Accordions } from "fumadocs-ui/components/accordion"
import { File, Files, Folder } from "fumadocs-ui/components/files"
import { Step, Steps } from "fumadocs-ui/components/steps"
import { Tab, Tabs } from "fumadocs-ui/components/tabs"
import { TypeTable } from "fumadocs-ui/components/type-table"
import defaultComponents from "fumadocs-ui/mdx"
import type { ComponentProps, ComponentType } from "react"

export type MDXComponents = Record<string, ComponentType<never>>

// Row ids rewrite the hash, which scrolls.
function TypeTableWithoutId({
  id: _,
  ...props
}: ComponentProps<typeof TypeTable>) {
  return <TypeTable {...props} />
}

// Without TypeTable, auto-type-tables render empty.
export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultComponents,
    ...Twoslash,
    Accordion,
    Accordions,
    File,
    Files,
    Folder,
    Step,
    Steps,
    Tab,
    Tabs,
    TypeTable: TypeTableWithoutId,
    ...components
  }
}
