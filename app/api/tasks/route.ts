import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { myTasks } from "@/lib/services/activities";

export const GET = handle(async (req) => myTasks(await currentUser(req), new URL(req.url)));
