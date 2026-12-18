import { describe, expect, it } from "vitest";
import {
  exportPresetBundle,
  importPresetBundle,
  restorePreset,
  summarizeInstallationVerification,
  installationStepId,
  loadInstallationProgress,
  preferredPresetForWorkflow,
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

describe("installation progress and deep links", () => {
  it("creates stable step ids and ignores malformed or unknown progress", () => {
    const id = installationStepId("Install the Testkit CLI");
    expect(id).toBe("install-install-the-testkit-cli");
    expect(loadInstallationProgress(JSON.stringify({ [id]: true, unknown: true }), [id])).toEqual({ [id]: true });
    expect(loadInstallationProgress("not json", [id])).toEqual({});
  });
});

describe("preferred workflow presets", () => {
  it("finds the preset assigned to a workflow", () => {
    const presets = [
      { name: "coverage", savedAt: "now", options: {}, preferredWorkflow: "coverage" as const },
      { name: "audit", savedAt: "now", options: {}, preferredWorkflow: "audit" as const },
    ];
    expect(preferredPresetForWorkflow(presets, "audit")?.name).toBe("audit");
    expect(preferredPresetForWorkflow(presets, "limits")).toBeUndefined();
  });
});
