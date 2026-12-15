import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { linkCompany, unlinkCompany } from "@/lib/services/contacts";
import { body, idParam } from "@/lib/validate";

type Ctx = RouteContext<"/api/contacts/[id]/companies">;
export const POST = handle(async (req, ctx: Ctx) => linkCompany(await currentUser(req), idParam((await ctx.params).id), await body(req)));
export const DELETE = handle(async (req, ctx: Ctx) =>
  unlinkCompany(await currentUser(req), idParam((await ctx.params).id), Number(new URL(req.url).searchParams.get("company_id"))),
);
