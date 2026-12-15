import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { retryRun } from "@/lib/services/automation";
import { idParam } from "@/lib/validate";

export const POST = handle(async (req, ctx: RouteContext<"/api/automations/runs/[id]/retry">) =>
  retryRun(await currentUser(req), idParam((await ctx.params).id)),
);
