# Ledger API overview

This is the closest match to a "ledger module" in this repo. The repo is a React/Vite TypeScript app, and it has no ledger code module. The material below comes from the ledger entry in `src/testkit.ts`, the ledger-count terms in [docs/ttl.md](ttl.md), and the ledger text in `src/App.tsx`. The functions named in `docs/ttl.md` are Rust test helpers from the `soroban-testkit` crate. They are not defined in this repo.

## Where ledger appears

- **`modules` (`src/testkit.ts`)**: the entry `{ name: "ledger", description: "Time, sequence, and clock control", category: "Environment" }`.
- **`cliCompatibility` (`src/testkit.ts`)**: the `v0.1.0` notes list "ledger timestamp/sequence warping".

## Ledger-related symbols

| Symbol | Where | Summary |
| --- | --- | --- |
| `modules` | `src/testkit.ts` | Module list. The `ledger` entry gives the name, description and `Environment` category. |
| `moduleCategories` | `src/testkit.ts` | Category names. `Environment` is the category the ledger entry uses. |
| `cliCompatibility` | `src/testkit.ts` | CLI version rows. The `v0.1.0` notes mention ledger timestamp and sequence warping. |
| `env.advance_ledgers(n)` | `docs/ttl.md` (Rust) | Advances the ledger by `n` ledgers. |
| `env.ttl_status(&id, kind, key)` | `docs/ttl.md` (Rust) | Returns `EntryTtlStatus`, either `Active(n)` or `Missing`. |
| `env.ttl_of(&id, kind, key)` | `docs/ttl.md` (Rust) | Returns the TTL in ledgers. `0` is the last live ledger. |
| `env.ledger()` | `src/App.tsx` text | Accesses the mock ledger state, per the ledger card's compatibility notes. |

## Notes

- TTL and time values are ledger counts, not seconds. See [docs/ttl.md](ttl.md).
- The ledger card in `src/App.tsx` says to advance ledger sequences and timestamps forward. Warping backward can break TTL or time-lock assumptions.
- Ledger changes run in memory and make no network calls, according to the ledger card in `src/App.tsx`.
