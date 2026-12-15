import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { createLead, listLeads } from "@/lib/services/leads";
import { body } from "@/lib/validate";

export const GET = handle(async (req) => listLeads(await currentUser(req), new URL(req.url)));
export const POST = handle(async (req) => createLead(await currentUser(req), await body(req)));
