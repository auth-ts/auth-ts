## Coding Rules

- Default to writing exactly ZERO comments.
- Never add "what" comments or restate obvious code logic.
- Do not reference the chat history, fixes, or prior iterations in the code.
- Only document "why" a non-obvious workaround or platform constraint exists.
- Short sentences. RFC 2119 keywords for obligations. Commit = imperative
  subject; body only for a fact the diff cannot show. Comments only where code
  needs clarification — never narration.
- Any comment block added to this code MUST be strictly 7 words or fewer.
  Doc comments on public API are exempt; they feed the docs site.

# Package manager

**pnpm.** Never `npm`, `yarn`, or `bun` for work in this repo. User-facing docs
show `npm install` and `npx`, since that is what readers run in their own apps.

# Comments

Write fewer. Most code here has none, and that is the intended state.

- **Never restate the code.** If the comment and the line say the same thing,
  delete the comment.
- **One line, not a paragraph.** A comment that needs three lines is usually
  arguing with a reader who has not objected.
- **No JSDoc on internal helpers.** Reserve doc blocks for exported API that
  someone reads without opening the file.
- **Comment the constraint, not the intent.** The only comment worth keeping is
  one stating something the code cannot: why an obvious simplification does not
  compile, which of two orderings is load bearing, what a cast is standing in
  for. Say the consequence, so the next person does not have to discover it.
- **Do not explain a decision the diff already makes.** That belongs in the
  commit message.

The same restraint applies to code: prefer one function over two, and do not
introduce a helper that only wraps a single call.

# Tooling

Prettier formats (`pnpm format`). ESLint lints (`pnpm lint`). A pull request
that changes a published package MUST add a changeset (`pnpm changeset`).
