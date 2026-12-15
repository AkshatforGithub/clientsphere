import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { deleteCompany, getCompany, updateCompany } from "@/lib/services/companies";
import { body, idParam } from "@/lib/validate";

type Ctx = RouteContext<"/api/companies/[id]">;
export const GET = handle(async (req, ctx: Ctx) => getCompany(await currentUser(req), idParam((await ctx.params).id)));
export const PATCH = handle(async (req, ctx: Ctx) => updateCompany(await currentUser(req), idParam((await ctx.params).id), await body(req)));
export const DELETE = handle(async (req, ctx: Ctx) => deleteCompany(await currentUser(req), idParam((await ctx.params).id)));
