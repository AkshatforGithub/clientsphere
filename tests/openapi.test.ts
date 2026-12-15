import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? routeFiles(p) : f === "route.ts" ? [p] : [];
  });
}

describe("OpenAPI spec", () => {
  const spec = JSON.parse(readFileSync("public/openapi.json", "utf8"));

  it("documents every route and method in app/api", () => {
    for (const file of routeFiles("app/api")) {
      const route = "/" + path.dirname(file).replace(/\\/g, "/").replace(/^app\//, "").replace(/\[(\w+)\]/g, "{$1}");
      expect(spec.paths[route], `${route} missing from openapi.json`).toBeDefined();
      const methods = [...readFileSync(file, "utf8").matchAll(/export const (GET|POST|PATCH|PUT|DELETE)\b/g)].map((m) => m[1].toLowerCase());
      for (const m of methods) expect(spec.paths[route][m], `${m.toUpperCase()} ${route} not documented`).toBeDefined();
    }
  });

  it("every operation lists a 2xx response", () => {
    for (const [p, item] of Object.entries<Record<string, { responses?: Record<string, unknown> }>>(spec.paths)) {
      for (const [m, opDef] of Object.entries(item)) {
        if (m === "parameters") continue;
        expect(Object.keys(opDef.responses ?? {}).some((c) => c.startsWith("2")), `${m} ${p}`).toBe(true);
      }
    }
  });
});
