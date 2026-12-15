import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { createActivity } from "@/lib/services/activities";
import { body } from "@/lib/validate";

export const POST = handle(async (req) => createActivity(await currentUser(req), await body(req)));
