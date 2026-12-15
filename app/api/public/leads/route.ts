import { handle } from "@/lib/errors";
import { captureLead } from "@/lib/services/integrations";
import { body } from "@/lib/validate";

/** Public website form endpoint: no demo user needed. */
export const POST = handle(async (req) => captureLead(await body(req)));
