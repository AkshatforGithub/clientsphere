import { handle } from "@/lib/errors";
import { currentUser } from "@/lib/user";
import { listImports, previewImport } from "@/lib/services/imports";
import { body } from "@/lib/validate";

export const GET = handle(async (req) => listImports(await currentUser(req)));
export const POST = handle(async (req) => previewImport(await currentUser(req), await body(req)));
