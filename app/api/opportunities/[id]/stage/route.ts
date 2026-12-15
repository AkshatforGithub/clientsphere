import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { moveStage } from "@/lib/services/opportunities";
import { body, idParam } from "@/lib/validate";

export const POST = handle(async (req, ctx: RouteContext<"/api/opportunities/[id]/stage">) =>
  moveStage(await currentUser(req), idParam((await ctx.params).id), await body(req)),
);
