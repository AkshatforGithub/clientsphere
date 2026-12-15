import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { sendEmail } from "@/lib/services/integrations";
import { body } from "@/lib/validate";

export const POST = handle(async (req) => sendEmail(await currentUser(req), await body(req)));
