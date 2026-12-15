import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { getLead, updateLead } from "@/lib/services/leads";
import { body, idParam } from "@/lib/validate";

type Ctx = RouteContext<"/api/leads/[id]">;
export const GET = handle(async (req, ctx: Ctx) => getLead(await currentUser(req), idParam((await ctx.params).id)));
export const PATCH = handle(async (req, ctx: Ctx) => updateLead(await currentUser(req), idParam((await ctx.params).id), await body(req)));
