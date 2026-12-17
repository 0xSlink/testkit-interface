import { describe, expect, it } from "vitest";
import {
  exportPresetBundle,
  importPresetBundle,
  restorePreset,
  summarizeInstallationVerification,
} from "../src/testkit";

describe("preset bundles", () => {
  const preset = { name: "workspace", savedAt: "2026-01-01T00:00:00.000Z", options: { path: "./contracts", command: "coverage" as const } };

  it("restores saved option values and round-trips bundles", () => {
    expect(restorePreset(preset)).toEqual(preset.options);
    expect(importPresetBundle(exportPresetBundle([preset]))[0]).toEqual(preset);
  });

  it("renames imported presets when names collide", () => {
    const imported = importPresetBundle(exportPresetBundle([preset, preset]), ["workspace"]);
    expect(imported.map((item) => item.name)).toEqual(["workspace (2)", "workspace (3)"]);
  });
});

describe("installation verification summary", () => {
  it("reports missing checks and readiness", () => {
    expect(summarizeInstallationVerification([
      { label: "Rust", checked: true },
      { label: "CLI", checked: false },
    ])).toEqual({ verified: 1, total: 2, ready: false, missing: ["CLI"] });
  });
});
