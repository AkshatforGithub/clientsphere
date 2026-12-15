import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { updateRule } from "@/lib/services/automation";
import { body, idParam } from "@/lib/validate";

export const PATCH = handle(async (req, ctx: RouteContext<"/api/automations/[id]">) =>
  updateRule(await currentUser(req), idParam((await ctx.params).id), await body(req)),
);
