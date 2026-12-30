// The same code runs in two Lovable projects, each with its own database: the real app and a test copy.
// See README.md, "The real app and the test copy".

/** Database of the real app. Any other database is a test copy. */
export const LIVE_PROJECT_ID = "nfkqobcgtbynjedpmpqk";

export const isTestCopy = (projectId: string | undefined): boolean => !!projectId && projectId !== LIVE_PROJECT_ID;
