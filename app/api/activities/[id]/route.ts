import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { setTaskDone } from "@/lib/services/activities";
import { body, idParam } from "@/lib/validate";

export const PATCH = handle(async (req, ctx: RouteContext<"/api/activities/[id]">) =>
  setTaskDone(await currentUser(req), idParam((await ctx.params).id), await body(req)),
);
