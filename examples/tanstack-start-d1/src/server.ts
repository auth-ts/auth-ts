import handler from "@tanstack/react-start/server-entry";
import { auth } from "./lib/auth";

export default {
  async fetch(request: Request): Promise<Response> {
    return (await auth.handleRequest(request)) ?? handler.fetch(request);
  },
  async scheduled(): Promise<void> {
    await auth.clearData();
  },
};
