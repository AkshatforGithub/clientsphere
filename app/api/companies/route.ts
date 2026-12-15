import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { createCompany, listCompanies } from "@/lib/services/companies";
import { body } from "@/lib/validate";

export const GET = handle(async (req) => listCompanies(await currentUser(req), new URL(req.url)));
export const POST = handle(async (req) => createCompany(await currentUser(req), await body(req)));
