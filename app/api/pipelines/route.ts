import { handle } from "@/lib/errors";
import { getPipelines } from "@/lib/services/opportunities";

export const GET = handle(async () => getPipelines());
