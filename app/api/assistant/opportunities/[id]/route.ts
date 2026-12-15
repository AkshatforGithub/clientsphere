import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { startBrief } from "@/lib/services/assistant";
import { idParam } from "@/lib/validate";

/**
 * Streams the deal brief as newline-delimited JSON:
 * {"type":"meta",...} {"type":"proposals",...} {"type":"text","delta":"..."}... {"type":"done",...}
 * Closing the request cancels the model call.
 */
export const POST = handle(async (req, ctx: RouteContext<"/api/assistant/opportunities/[id]">) => {
  const user = await currentUser(req);
  const run = await startBrief(user, idParam((await ctx.params).id), req.signal);
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (o: unknown) => controller.enqueue(enc.encode(JSON.stringify(o) + "\n"));
      send({ type: "meta", ...run.meta });
      send({ type: "proposals", items: run.proposals });
      try {
        for await (const delta of run.text()) send({ type: "text", delta });
      } finally {
        const done = await run.finish();
        try {
          send({ type: "done", ...done });
          controller.close();
        } catch {
          // the client already went away
        }
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
});
