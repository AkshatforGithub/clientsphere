import { handle } from "@/lib/errors";
import { listUsers } from "@/lib/services/activities";

export const GET = handle(async () => listUsers());
