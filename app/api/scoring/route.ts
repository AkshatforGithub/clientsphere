import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { getWeights, updateWeights } from "@/lib/services/leads";
import { body } from "@/lib/validate";

export const GET = handle(async (req) => {
  await currentUser(req);
  return { weights: await getWeights() };
});
export const PUT = handle(async (req) => updateWeights(await currentUser(req), await body(req)));
