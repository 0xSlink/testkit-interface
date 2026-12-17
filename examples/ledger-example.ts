// Runnable example for issue #47: uses exports from src/testkit.ts.
//
// The repo has no ledger code module, so this uses the `ledger` entry in
// `modules` (the closest match) and `buildCommand`. A Rust example is not
// possible here because the repo has no Rust code.
//
// Run with a TypeScript runner such as tsx from the repo root (not verified).

import { buildCommand, moduleCategories, modules, type CommandOptions } from "../src/testkit";

const ledger = modules.find((mod) => mod.name === "ledger");
if (!ledger) {
  throw new Error("The ledger entry is missing from modules");
}

console.log(`${ledger.name}: ${ledger.description} (${ledger.category})`);
console.log(`Category is in moduleCategories: ${moduleCategories.includes(ledger.category)}`);

const options: CommandOptions = {
  command: "audit",
  path: "./src",
  format: "html",
  open: false,
  fn: "",
  ramp: "",
  strict: false,
};

console.log(buildCommand(options));
