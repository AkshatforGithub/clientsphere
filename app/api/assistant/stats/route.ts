import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { assistantStats } from "@/lib/services/assistant";

export const GET = handle(async (req) => assistantStats(await currentUser(req)));
