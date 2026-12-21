import { defineConfig } from "fumadocs-mdx/config"

export default defineConfig({
  mdxOptions: {
    // Keep widget names and props such as "Walkthrough id" out of search snippets.
    remarkStructureOptions: { types: ["heading", "paragraph", "blockquote", "table"] }
  }
})
