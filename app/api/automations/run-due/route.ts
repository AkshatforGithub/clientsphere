import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { runDue } from "@/lib/services/automation";

/** Processes due automation runs; the app calls this on page load (there is no background worker). */
export const POST = handle(async (req) => {
  await currentUser(req);
  return runDue();
});
