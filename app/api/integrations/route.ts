import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { integrationStatus } from "@/lib/services/integrations";

export const GET = handle(async (req) => integrationStatus(await currentUser(req)));
