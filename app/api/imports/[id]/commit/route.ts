import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { commitImport } from "@/lib/services/imports";
import { idParam } from "@/lib/validate";

export const POST = handle(async (req, ctx: RouteContext<"/api/imports/[id]/commit">) =>
  commitImport(await currentUser(req), idParam((await ctx.params).id)),
);
