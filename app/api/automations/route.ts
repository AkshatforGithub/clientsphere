import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { createRule, listRules } from "@/lib/services/automation";
import { body } from "@/lib/validate";

export const GET = handle(async (req) => listRules(await currentUser(req)));
export const POST = handle(async (req) => createRule(await currentUser(req), await body(req)));
