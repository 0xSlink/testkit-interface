import { describe, it, expect } from "vitest";
import {
  DEFAULT_SHELL,
  SUPPORTED_SHELLS,
  exportConfigAsJson,
  importConfigFromJson,
  previewAuditCommand,
  toRepoRelativePath,
  validateConfiguration,
  type CommandOptions,
} from "./testkit";

const validControlOptions: CommandOptions = {
  command: "audit",
  path: "./contracts/escrow/src",
  format: "html",
  open: true,
  fn: "batch_payout",
  ramp: "recipients",
  strict: true,
  shell: "zsh",
};

describe("testkit-interface assigned issues (#475, #478, #479, #482)", () => {
  describe("#478: Guard imported paths against embedded NUL bytes", () => {
    it("rejects paths containing an embedded NUL byte and blocks application", () => {
      const payload = JSON.stringify({
        version: "1.0",
        options: {
          ...validControlOptions,
          path: "/contracts/escrow\0/src",
        },
      });

      const result = importConfigFromJson(payload);
      expect(result.options).toBeNull();
      expect(result.validation).toEqual({
        valid: false,
        errors: [
          "path contains an embedded NUL byte and is unrepresentable in a process argument",
        ],
        warnings: [],
      });

      // Valid exported configuration as a control
      const control = importConfigFromJson(exportConfigAsJson(validControlOptions));
      expect(control.validation.valid).toBe(true);
      expect(control.options).toEqual(validControlOptions);
    });
  });

  describe("#479: Guard imported shell names against unsupported values", () => {
    it("explains supported shell choices when an unknown shell is requested", () => {
      const payload = JSON.stringify({
        version: "1.0",
        options: {
          ...validControlOptions,
          shell: "powershell",
        },
      });

      const result = importConfigFromJson(payload);
      expect(result.options).toBeNull();
      expect(result.validation).toEqual({
        valid: false,
        errors: [`shell must be one of: ${SUPPORTED_SHELLS.join(", ")}`],
        warnings: [],
      });

      // Valid exported configuration as a control
      const control = importConfigFromJson(exportConfigAsJson(validControlOptions));
      expect(control.validation.valid).toBe(true);
      expect(control.options?.shell).toBe("zsh");
    });
  });

  describe("#482: Handle missing shell metadata in older exports", () => {
    it("defaults shell to DEFAULT_SHELL while preserving all explicitly supplied settings", () => {
      const olderExport = {
        version: "1.0",
        exportedAt: "2025-01-01T00:00:00.000Z",
        options: {
          command: "coverage",
          path: "./contracts/token",
          format: "lcov",
          open: false,
          fn: "transfer",
          ramp: "amount",
          strict: false,
        },
      };

      const validation = validateConfiguration(olderExport);
      expect(validation).toEqual({ valid: true, errors: [], warnings: [] });

      const imported = importConfigFromJson(JSON.stringify(olderExport));
      expect(imported.validation).toEqual({ valid: true, errors: [], warnings: [] });
      expect(imported.options).toEqual({
        ...olderExport.options,
        shell: DEFAULT_SHELL,
      });

      // Valid exported configuration with explicit shell as a control
      const control = importConfigFromJson(exportConfigAsJson(validControlOptions));
      expect(control.validation.valid).toBe(true);
      expect(control.options).toEqual(validControlOptions);
    });
  });

  describe("#475: Preview Audit paths relative to repository root", () => {
    it("converts nested absolute source paths under repoRoot in both standard and strict output", () => {
      expect(
        toRepoRelativePath("/workspace/my-repo/contracts/escrow/src", "/workspace/my-repo"),
      ).toBe("./contracts/escrow/src");
      expect(toRepoRelativePath("/workspace/my-repo", "/workspace/my-repo")).toBe(".");
      expect(toRepoRelativePath("/other/path/src", "/workspace/my-repo")).toBe(
        "/other/path/src",
      );

      const standard = previewAuditCommand(
        { ...validControlOptions, path: "/workspace/my-repo/contracts/escrow/src", strict: false },
        "/workspace/my-repo",
      );
      expect(standard).toBe("soroban-testkit audit ./contracts/escrow/src");

      const strict = previewAuditCommand(
        { ...validControlOptions, path: "/workspace/my-repo/contracts/escrow/src", strict: true },
        "/workspace/my-repo",
      );
      expect(strict).toBe("soroban-testkit audit ./contracts/escrow/src --strict");
    });
  });
});
