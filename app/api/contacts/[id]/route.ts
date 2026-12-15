import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { deleteContact, getContact, updateContact } from "@/lib/services/contacts";
import { body, idParam } from "@/lib/validate";

type Ctx = RouteContext<"/api/contacts/[id]">;
export const GET = handle(async (req, ctx: Ctx) => getContact(await currentUser(req), idParam((await ctx.params).id)));
export const PATCH = handle(async (req, ctx: Ctx) => updateContact(await currentUser(req), idParam((await ctx.params).id), await body(req)));
export const DELETE = handle(async (req, ctx: Ctx) => deleteContact(await currentUser(req), idParam((await ctx.params).id)));
