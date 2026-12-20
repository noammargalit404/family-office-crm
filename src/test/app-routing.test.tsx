import { QueryClient } from "@tanstack/react-query";
import { createRouter, rootRouteId } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { routeTree } from "@/routeTree.gen";

// Match routes without running loaders or rendering: loaders may need a server or
// network the test run lacks, and jsdom never loads the stylesheets React waits on.
describe("App routing", () => {
  const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

  it.each(["/", "/login", "/inbox", "/review", "/clients", "/clients/00000000-0000-0000-0000-000000000000", "/reports", "/reports/00000000-0000-0000-0000-000000000000", "/corrections", "/settings"])(
    "matches a page for %s instead of falling back to not found",
    (path) => {
      const matches = router.matchRoutes(path);
      expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
    },
  );

  it("puts the app pages behind the signed-in layout", () => {
    const ids = router.matchRoutes("/inbox").map((m) => m.routeId);
    expect(ids).toContain("/_app");
  });
});
