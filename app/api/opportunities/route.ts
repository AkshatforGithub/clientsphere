import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { createOpportunity, listOpportunities } from "@/lib/services/opportunities";
import { body } from "@/lib/validate";

export const GET = handle(async (req) => listOpportunities(await currentUser(req), new URL(req.url)));
export const POST = handle(async (req) => createOpportunity(await currentUser(req), await body(req)));
