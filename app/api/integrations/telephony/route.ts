import { handle } from "@/lib/errors";
import { telephonyWebhook } from "@/lib/services/integrations";
import { body } from "@/lib/validate";

/** Webhook called by the (sandbox) phone system after each call. */
export const POST = handle(async (req) => telephonyWebhook(await body(req)));
