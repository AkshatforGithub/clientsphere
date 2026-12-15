import { handle } from "@/lib/errors";
import { forecast } from "@/lib/services/forecast";
import { currentUser } from "@/lib/user";

export const GET = handle(async (req) => forecast(await currentUser(req), new URL(req.url)));
