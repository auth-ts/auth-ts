import handler from "@tanstack/react-start/server-entry"

export default {
  async fetch(request: Request) {
    const response = await handler.fetch(request)
    if (new URL(request.url).pathname !== "/404") return response

    // The prerenderer saves only OK responses.
    return new Response(response.body, { headers: response.headers })
  }
}
