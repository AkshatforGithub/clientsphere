import { handle } from "@/lib/errors";
import { leadInsights } from "@/lib/services/forecast";
import { currentUser } from "@/lib/user";

export const GET = handle(async (req) => leadInsights(await currentUser(req)));
