import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { addMember, removeMember } from "@/lib/services/opportunities";
import { body, idParam } from "@/lib/validate";

type Ctx = RouteContext<"/api/opportunities/[id]/members">;
export const POST = handle(async (req, ctx: Ctx) => addMember(await currentUser(req), idParam((await ctx.params).id), await body(req)));
export const DELETE = handle(async (req, ctx: Ctx) =>
  removeMember(await currentUser(req), idParam((await ctx.params).id), new URL(req.url).searchParams.get("user_id") ?? ""),
);
