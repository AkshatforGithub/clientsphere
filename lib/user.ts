import { query } from "./db";
import { AppError, forbidden, unauthorized } from "./errors";

export type Role = "rep" | "manager" | "marketing" | "support" | "admin";
export type User = { id: string; name: string; email: string; role: Role; team_id: string | null };

export async function currentUser(req: Request): Promise<User> {
  const id = req.headers.get("x-demo-user");
  if (!id) throw unauthorized();
  const [user] = await query<User>("SELECT id, name, email, role, team_id FROM users WHERE id = $1", [id]);
  if (!user) throw new AppError(401, "UNKNOWN_USER", "Unknown user");
  return user;
}

export function requireRole(user: User, ...roles: Role[]) {
  if (!roles.includes(user.role)) throw forbidden(`This needs one of these roles: ${roles.join(", ")}`);
}

/** Roles that work deals. */
export const SALES: Role[] = ["rep", "manager", "admin"];
/** Roles that work the lead queue. */
export const LEAD_ROLES: Role[] = ["rep", "manager", "marketing", "admin"];
