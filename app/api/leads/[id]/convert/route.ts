import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { convertLead } from "@/lib/services/leads";
import { body, idParam } from "@/lib/validate";

export const POST = handle(async (req, ctx: RouteContext<"/api/leads/[id]/convert">) =>
  convertLead(await currentUser(req), idParam((await ctx.params).id), await body(req)),
);
