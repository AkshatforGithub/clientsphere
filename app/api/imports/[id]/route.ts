import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { getImport } from "@/lib/services/imports";
import { idParam } from "@/lib/validate";

export const GET = handle(async (req, ctx: RouteContext<"/api/imports/[id]">) => getImport(await currentUser(req), idParam((await ctx.params).id)));
