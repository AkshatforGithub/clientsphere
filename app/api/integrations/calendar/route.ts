import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { scheduleMeeting } from "@/lib/services/integrations";
import { body } from "@/lib/validate";

export const POST = handle(async (req) => scheduleMeeting(await currentUser(req), await body(req)));
