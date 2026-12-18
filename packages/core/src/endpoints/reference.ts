import { defineEndpoint } from "../http/define-endpoint"
import { joinBasePath } from "../shared/base-path"

const SCALAR =
  "https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.36.2/dist/browser/standalone.min.js"
// Changing the version requires a new hash.
const SCALAR_INTEGRITY =
  "sha384-+ogMiA10J3eSijYXbRgFuAx3DVVwnEdCo7US4+q+x2D1Qal3CHlk4L9D6ETLzSKb"

/** Get the API reference. */
export const getReference = defineEndpoint({
  method: "GET",
  path: "/reference",
  head: true,
  requires: "openapi",
  run: async (internals) => {
    const specURL = joinBasePath(internals.config.basePath, "/openapi.json")

    return {
      data: undefined,
      headers: new Headers({
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": `default-src 'none'; script-src ${SCALAR}; style-src 'unsafe-inline'; font-src https://fonts.scalar.com; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`
      }),
      // Outside `<body>` the viewer finds no body.
      body: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>API reference</title>
</head>
<body>
<script id="api-reference" data-url="${specURL}"></script>
<script src="${SCALAR}" integrity="${SCALAR_INTEGRITY}" crossorigin="anonymous"></script>
</body>
</html>`
    }
  }
})
