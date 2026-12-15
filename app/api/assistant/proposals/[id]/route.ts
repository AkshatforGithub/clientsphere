import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { decideProposal } from "@/lib/services/assistant";
import { body, idParam } from "@/lib/validate";

export const POST = handle(async (req, ctx: RouteContext<"/api/assistant/proposals/[id]">) =>
  decideProposal(await currentUser(req), idParam((await ctx.params).id), await body(req)),
);
