// The same code runs in two Lovable projects, each with its own database: the real app and a test copy.
// See README.md, "The real app and the test copy".

/** Database of the real app. Any other database is a test copy. */
export const LIVE_PROJECT_ID = "nfkqobcgtbynjedpmpqk";

/** Name shown in the phone's authenticator app; the two apps must be told apart there. */
export const authenticatorName = (projectId: string | undefined): string => (isTestCopy(projectId) ? "Tikly TEST" : "Tikly");

export const isTestCopy = (projectId: string | undefined): boolean => !!projectId && projectId !== LIVE_PROJECT_ID;
