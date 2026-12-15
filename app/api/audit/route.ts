import { handle } from "@/lib/errors";
import { listAudit } from "@/lib/services/audit-log";
import { currentUser } from "@/lib/user";

export const GET = handle(async (req) => listAudit(await currentUser(req), new URL(req.url)));
