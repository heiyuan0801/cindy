import { beforeEach, expect, it, vi } from "vitest";
import { supportsAutoUnlock } from "../autoUnlockSupport";

const fixture = vi.hoisted(() => ({
  openMo: false,
  platform: "android",
  native: null as Record<string, unknown> | null,
}));
vi.mock("@/config/openmo", () => ({ get openMo() { return fixture.openMo ? {} : undefined; } }));
vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return fixture.platform;
    },
  },
}));
vi.mock("../../../modules/cindy-remote-credentials/src", () => ({
  get remoteCredentials() {
    return fixture.native;
  },
}));

const current = { localUnlockIdentity: true, beginUnlock: () => {} };

it("keeps password setup unavailable without an OpenMo desktop unlock identity", () => {
  fixture.openMo = true;
  try {
    for (const platform of ["ios", "android"]) {
      fixture.platform = platform;
      expect(supportsAutoUnlock("darwin")).toBe(false);
      expect(supportsAutoUnlock("linux")).toBe(false);
    }
  } finally { fixture.openMo = false; }
});
beforeEach(() => {
  fixture.platform = "android";
  fixture.native = current;
});

it.each([
  ["android", current, "darwin", true],
  ["android", current, "linux", true],
  ["android", current, "win32", false],
  ["android", current, undefined, false],
  ["android", { beginUnlock: () => {} }, "darwin", false],
  ["android", { localUnlockIdentity: true }, "darwin", false],
  ["android", null, "darwin", false],
  ["ios", { beginUnlock: () => {} }, "darwin", true],
  ["web", current, "darwin", false],
])(
  "phone %s with native %j and host %s supports automatic unlock: %s",
  (platform, native, host, expected) => {
    fixture.platform = platform as string;
    fixture.native = native as Record<string, unknown> | null;
    expect(supportsAutoUnlock(host as string | undefined)).toBe(expected);
  },
);
