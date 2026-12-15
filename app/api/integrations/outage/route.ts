import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { setEmailOutage } from "@/lib/services/integrations";
import { body } from "@/lib/validate";

export const PUT = handle(async (req) => setEmailOutage(await currentUser(req), await body(req)));
