import { describe, expect, it } from "vitest";
import { interpretCliVersion } from "../src/cliVersion";

describe("interpretCliVersion", () => {
  it("parses standard and v-prefixed local CLI output", () => {
    expect(interpretCliVersion("soroban-testkit 0.2.0")).toEqual({ name: "soroban-testkit", version: "0.2.0" });
    expect(interpretCliVersion("soroban-testkit v0.2.0-beta.1")).toEqual({ name: "soroban-testkit", version: "0.2.0-beta.1" });
  });

  it("rejects unrelated or incomplete output", () => {
    expect(interpretCliVersion("cargo 1.84.0")).toBeNull();
    expect(interpretCliVersion("soroban-testkit unknown")).toBeNull();
  });
});
