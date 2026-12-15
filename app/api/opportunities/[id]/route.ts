import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { getOpportunity, updateOpportunity } from "@/lib/services/opportunities";
import { body, idParam } from "@/lib/validate";

type Ctx = RouteContext<"/api/opportunities/[id]">;
export const GET = handle(async (req, ctx: Ctx) => getOpportunity(await currentUser(req), idParam((await ctx.params).id)));
export const PATCH = handle(async (req, ctx: Ctx) => updateOpportunity(await currentUser(req), idParam((await ctx.params).id), await body(req)));
