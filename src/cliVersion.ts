/** Parsed output from `soroban-testkit --version`. */
export interface CliVersion {
  name: string;
  version: string;
}

/**
 * Interprets local CLI version output without executing a process in the
 * browser. Accepts the normal clap output (`name 1.2.3`) and a prefixed
 * `soroban-testkit v1.2.3` form.
 */
export function interpretCliVersion(output: string): CliVersion | null {
  const match = output.trim().match(/^(soroban-testkit)\s+v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)$/i);
  return match ? { name: match[1], version: match[2] } : null;
}
