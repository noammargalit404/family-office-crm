import { describe, expect, it } from "vitest";

import { normalizeName } from "./names";

describe("normalizeName", () => {
  it("ignores word order and case", () => {
    expect(normalizeName("Cohen David").exactKey).toBe(normalizeName("david COHEN").exactKey);
  });

  it("splits legal forms out of the key", () => {
    const n = normalizeName("Cohen Holdings Ltd.");
    expect(n.key).toBe("cohen");
    expect(n.legalForm).toBe("holdings+ltd");
  });

  it("keeps a person and their trust apart", () => {
    expect(normalizeName("Cohen Family").exactKey).not.toBe(normalizeName("Cohen Family Trust").exactKey);
  });

  it("handles Hebrew legal form with gershayim", () => {
    expect(normalizeName('כהן בע"מ').legalForm).toBe("בעמ");
  });

  it("keeps Hebrew script in the key", () => {
    expect(normalizeName("דוד כהן").key).toBe("דוד כהן");
  });
});
