import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { createContact, listContacts } from "@/lib/services/contacts";
import { body } from "@/lib/validate";

export const GET = handle(async (req) => listContacts(await currentUser(req), new URL(req.url)));
export const POST = handle(async (req) => createContact(await currentUser(req), await body(req)));
