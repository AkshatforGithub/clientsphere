import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { listRuns } from "@/lib/services/automation";

export const GET = handle(async (req) => listRuns(await currentUser(req), new URL(req.url)));
