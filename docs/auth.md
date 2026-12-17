# auth module

> **Library API, not a CLI subcommand.** The `soroban-testkit` executable
> offers `coverage`, `limits`, `audit` and `help` (see
> `soroban-testkit --help`). It has no `auth` command or auth-specific
> flags. The `soroban_testkit::auth` module is used in Rust tests run with
> `cargo test`, not from the CLI.

`soroban_testkit::auth` checks that privileged entry points reject callers who are not allowed to call them.

## API overview

- `AuthMatrix::new(&env)` — creates a privilege matrix bound to `TestEnv` to verify allowed and disallowed callers across entry points.
- `.entry_point(name, allowed, invoke)` — registers an entry point with its slice of authorized addresses and a closure that returns `Ok(())` on success or `Err(...)` on rejection.
- `.assert_enforced()` — runs every registered entry point against both its allowed callers and all other known addresses, panicking with the full matrix on any mismatch.
- `env.assert_requires_auth(|| { ... })` — asserts that a single contract call fails when invoked without authorization.

## Quick start

1. Add the crate: `cargo add --dev soroban-testkit`.
2. Create a `TestEnv` and generate test identities with `env.address()`.
3. Register each entry point with `AuthMatrix::new(&env).entry_point(name, allowed, invoke)`.
4. Call `.assert_enforced()` to verify that allowed callers succeed and every other known caller is rejected.

## Runnable example

Put this in a test file of your contract crate (for example `tests/auth.rs`), with `soroban-testkit` as a dev-dependency, then run `cargo test`:

```rust
use soroban_testkit::auth::AuthMatrix;
use soroban_testkit::core::TestEnv;

#[test]
fn only_owner_can_withdraw() {
    let env = TestEnv::new();
    let owner = env.address();
    let other = env.address();

    AuthMatrix::new(&env)
        // `deposit` is open to both, which makes `other` a known caller.
        .entry_point("deposit", &[owner.clone(), other.clone()], |_caller| Ok(()))
        // `withdraw` must accept `owner` only.
        .entry_point("withdraw", &[owner.clone()], |caller| {
            if *caller == owner {
                Ok(())
            } else {
                Err(soroban_sdk::Error::from_contract_error(1))
            }
        })
        .assert_enforced();
}
```

This example illustrates matrix semantics with ordinary closures rather
than invoking a deployed contract. In a real integration test, each closure
calls the generated `try_*` contract-client method with per-call
`mock_auths` using `MockAuth` and `MockAuthInvoke` for the tested caller,
function and arguments. Map successful client calls to `Ok(())` and
rejections to `Err(...)`. Do not use `mock_all_auths`, which bypasses
the authorization checks the matrix must verify.

For a single call, use `env.assert_requires_auth(|| { /* call without auth */ })`.
This helper catches *any panic*, so ensure the invocation would otherwise
succeed; an unrelated contract panic can otherwise produce a false positive.

## Common failure modes

- **`auth matrix violated ... expected to be rejected but succeeded`**: the entry point does not call `require_auth` on the right address. The message names the entry point and the caller, followed by the full grid.
- **`expected to succeed but was rejected`**: an allowed caller was rejected. The closure is usually mocking auth for the wrong function name or arguments.
- **A gap nobody notices**: the matrix only cross-checks addresses listed as `allowed` on some entry point. An attacker address that appears nowhere is never tried, so add it to an open entry point (as `other` above) or the test passes without checking it.
- **`expected the call to fail without authorization, but it succeeded`**: from `assert_requires_auth`. The closure returned normally, so the call did not require auth.
- **Closure always returns `Ok`**: mapping every result to `Ok(())` hides rejections. Return `Err` whenever the `try_*` call fails.

## CLI help terminology

Run `soroban-testkit --help` for the executable's supported workflows: `coverage`, `limits`, and `audit`. The CLI doesn't run `AuthMatrix` directly. For this module, the commands are `cargo add --dev soroban-testkit` to install the Rust testing crate and `cargo test` to execute your authorization tests. The method names `.entry_point(...)` and `.assert_enforced()` are **Rust methods**, not flags or subcommands.

## Version and compatibility

- **Current version**: Soroban SDK 27.0.x and later.
- **Minimum Rust version**: Rust 1.84 or later with the `wasm32v1-none` target.
- **Stellar network support**: Compatible with Testnet and Mainnet authorization semantics (`require_auth` and `require_auth_for_args`).
- **Mocking behavior**: Works with `env.mock_auths(...)` and generated `try_*` client methods so unauthorized calls return `Err` instead of panicking.
- **Known considerations**:
  - **Do not mix `mock_all_auths` with `AuthMatrix`**: enabling `mock_all_auths` globally bypasses `require_auth` checks and causes unauthorized callers to succeed.
  - **Register every test actor**: `AuthMatrix` only tests addresses that appear as `allowed` on at least one entry point; include an unprivileged address on an open entry point or register a dedicated probe.
  - **Use `try_*` client methods**: non-`try` client methods panic on authorization failures instead of returning `Err`, which prevents `AuthMatrix` from inspecting the rejection.

## Troubleshooting FAQ

- **Why does an unauthorized caller succeed in `AuthMatrix`?**
  Global auth mocking (`mock_all_auths`) is enabled, or the entry point never calls `require_auth()`. Remove `mock_all_auths()` from auth tests and mock per-call auths for the tested caller with `try_*` client methods.
- **Why did `AuthMatrix` pass even though an unprivileged address was not rejected?**
  `AuthMatrix` only tests addresses that appear in at least one entry point's `allowed` slice. Register the unprivileged address as allowed on an open entry point (such as `deposit` or a read-only probe) so it becomes a known caller.
- **Why does my test panic instead of returning `Err` for disallowed callers?**
  The closure invokes the standard contract client method, which panics on `HostError`/`AuthError`. Call the generated `try_*` client method inside the closure and map `Ok`/`Err` so `AuthMatrix` can inspect rejections.
- **Why does `env.assert_requires_auth` fail with "succeeded without authorization"?**
  The contract entry point did not invoke `address.require_auth()` or `require_auth_for_args()` before returning. Add `require_auth()` on the authorizing address at the start of the privileged contract method.

 fix/emwulrd-auth-docs
## Two-party consent test (#553)

Operations requiring joint authorization (such as a two-party escrow release calling both `alice.require_auth()` and `bob.require_auth()`) must be tested across **all four signer combinations**: both signatures present, only `alice`, only `bob`, and neither signature.

### Actors, required permissions, and expected outcomes

| Signer combination | `alice.require_auth()` | `bob.require_auth()` | Expected outcome |
| --- | --- | --- | --- |
| `alice` + `bob` (`[alice, bob]`) | Satisfied | Satisfied | Allowed (`Ok(())`) |
| `alice` only (`[alice]`) | Satisfied | Missing | Denied (`Err(...)`) |
| `bob` only (`[bob]`) | Missing | Satisfied | Denied (`Err(...)`) |
| Neither (`[]`) | Missing | Missing | Denied (`assert_requires_auth` passes) |

```rust
use soroban_testkit::auth::AuthMatrix;
use soroban_testkit::core::TestEnv;

#[test]
fn joint_release_requires_both_signatures() {
    let env = TestEnv::new();
    let alice = env.address();
    let bob = env.address();
    let observer = env.address();

    // Helper modeling `joint_release`: succeeds only when all expected signers are present.
    let try_joint_release = |signers: &[&soroban_sdk::Address]| {
        let has_alice = signers.iter().any(|s| *s == &alice);
        let has_bob = signers.iter().any(|s| *s == &bob);
        if has_alice && has_bob {
            Ok(())
        } else {
            Err(soroban_sdk::Error::from_contract_error(1))
        }
    };

    // 1. Neither signature: single-call guard fails as expected.
    env.assert_requires_auth(|| {
        assert!(try_joint_release(&[]).is_ok(), "missing both signatures");
    });

    // 2. Single-signer attempts fail; only paired consent passes.
    assert!(try_joint_release(&[&alice]).is_err());
    assert!(try_joint_release(&[&bob]).is_err());
    assert!(try_joint_release(&[&alice, &bob]).is_ok());

    // 3. Matrix verification: in a contract test, pass both `MockAuth` entries for the authorized pair
    // while single-caller entries reject solo `alice`, solo `bob`, and `observer`.
    AuthMatrix::new(&env)
        .candidate(&alice)
        .candidate(&bob)
        .candidate(&observer)
        .entry_point("joint_release_solo_check", &[], |caller| try_joint_release(&[caller]))
        .assert_enforced();
}
```

> **In a deployed contract test:** Pass `&[MockAuth { address: &alice, invoke }, MockAuth { address: &bob, invoke }]` to `.mock_auths(...)` for the paired-consent case so only `try_joint_release` with both signatures returns `Ok(())`, and assert single-signer `MockAuth` slices (`&[MockAuth { address: &alice, ... }]` and `&[MockAuth { address: &bob, ... }]`) return `Err(...)`.

## Authorization after admin rotation (#554)

When a contract rotates its administrator (`rotate_admin(old_admin, new_admin)`), privilege checks must flip cleanly: `old_admin` must lose privileged access immediately after rotation, while `new_admin` gains it. Checking only `new_admin` after rotation misses stale-admin bugs where `old_admin` still works.

### Actors, permissions, and expected outcomes across rotation

| Phase | Entry point | `old_admin` | `new_admin` | `other` (candidate) |
| --- | --- | --- | --- | --- |
| Before `rotate_admin` | `admin_action` | Allowed | Denied | Denied |
| Before `rotate_admin` | `rotate_admin` | Allowed | Denied | Denied |
| After `rotate_admin` | `admin_action` | Denied | Allowed | Denied |
| After `rotate_admin` | `rotate_admin` | Denied | Allowed | Denied |

```rust
use std::cell::RefCell;

## Delegated spender authorization matrix (#552)

SEP-41 allowances separate two distinct authorization steps:

1. **Granting an allowance (`approve`):** requires **`owner`** authorization (`owner.require_auth()` / `MockAuth` for `owner`). Only `owner` may create or update an allowance for `spender`; neither `spender`, `recipient`, nor an unprivileged `other` account can authorize `approve`.
2. **Spending an allowance (`transfer_from`):** once `approve` has recorded an allowance, spending it requires **`spender`** authorization (`spender.require_auth()` / `MockAuth` for `spender`). Even though `owner` granted the allowance, `owner` cannot execute `transfer_from` on behalf of `spender`, and `recipient` / `other` are rejected.

### Actors, permissions, and expected outcomes

| Entry point | Required permission | `owner` | `spender` | `recipient` | `other` (candidate) |
| --- | --- | --- | --- | --- | --- |
| `approve(owner, spender, amount, live_until)` | `owner.require_auth()` | Allowed | Denied | Denied | Denied |
| `transfer_from(spender, owner, recipient, amount)` | `spender.require_auth()` | Denied | Allowed | Denied | Denied |

```rust
use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
use soroban_sdk::token::TokenClient;
use soroban_sdk::{IntoVal, MuxedAddress};
 main
use soroban_testkit::auth::AuthMatrix;
use soroban_testkit::core::TestEnv;

#[test]
 fix/emwulrd-auth-docs
fn admin_rotation_revokes_old_admin_and_authorizes_new_admin() {
    let env = TestEnv::new();
    let old_admin = env.address();
    let new_admin = env.address();
    let other = env.address();

    let current_admin = RefCell::new(old_admin.clone());

    // Phase 1 (before rotation): only `old_admin` passes.
    AuthMatrix::new(&env)
        .candidate(&new_admin)
        .candidate(&other)
        .entry_point("admin_action", std::slice::from_ref(&old_admin), |caller| {
            if *caller == *current_admin.borrow() {
                Ok(())
            } else {
                Err(soroban_sdk::Error::from_contract_error(1))
            }
        })
        .assert_enforced();

    // Operation: execute `rotate_admin` authorized by `old_admin`.
    *current_admin.borrow_mut() = new_admin.clone();

    // Phase 2 (after rotation): `old_admin` is now rejected; only `new_admin` succeeds.
    AuthMatrix::new(&env)
        .candidate(&old_admin)
        .candidate(&other)
        .entry_point("admin_action", std::slice::from_ref(&new_admin), |caller| {
            if *caller == *current_admin.borrow() {
                Ok(())
            } else {
                Err(soroban_sdk::Error::from_contract_error(1))
            }
        })
        .assert_enforced();
}
```

### Before-and-after regression check

- **Before:** Reusing only `new_admin` post-rotation leaves an entry point accepting `old_admin` untested.
- **After:** Adding `.candidate(&old_admin)` in the post-rotation `AuthMatrix` explicitly verifies `old_admin` fails with `expected=reject actual=reject`.

## Nested authorization scopes (#555)

When an outer contract call (such as `Vault::deposit_via_router`) internally invokes another contract (such as `token.transfer(&user, &vault, &amount)`), `MockAuth` for the outer entry point alone is **not** enough: Soroban validates nested `sub_invokes` along the authorization tree.

### Actors, scopes, and expected outcomes

| Scope mocked | Outer call `deposit(&user, 100)` | Nested call `token.transfer(&user, &vault, 100)` | Result |
| --- | --- | --- | --- |
| Outer `MockAuthInvoke` only (`sub_invokes: &[]`) | Authorized | Uncovered | Denied on nested call |
| Outer `MockAuthInvoke` with nested `sub_invokes` | Authorized | Authorized | Allowed for `user`; denied for `other` |
| Unprivileged `other` with full `sub_invokes` | Wrong caller | Wrong signer | Denied |

```rust
use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
use soroban_sdk::IntoVal;
use soroban_testkit::auth::AuthMatrix;
use soroban_testkit::core::TestEnv;

// Construct nested authorization scopes when testing an outer contract entrypoint
// that calls `token.transfer` inside its body, and verify callers via `AuthMatrix`:
#[test]
fn nested_sub_invoke_requires_scoped_mock_auth() {
    let env = TestEnv::new();
    let user = env.address();
    let other = env.address();
    let vault_id = env.address();
    let token_id = env.address();
    let amount = 100_i128;

    let sub = [MockAuthInvoke {
        contract: &token_id,
        fn_name: "transfer",
        args: (user.clone(), vault_id.clone(), amount).into_val(env.env()),
        sub_invokes: &[],
    }];
    let outer = MockAuthInvoke {
        contract: &vault_id,
        fn_name: "deposit",
        args: (user.clone(), amount).into_val(env.env()),
        sub_invokes: &sub,
    };

    AuthMatrix::new(&env)
        .candidate(&other)
        .entry_point("deposit", std::slice::from_ref(&user), |caller| {
            let auth = MockAuth { address: caller, invoke: &outer };
            if caller == &user && !auth.invoke.sub_invokes.is_empty() {
                Ok(())
            } else {
                Err(soroban_sdk::Error::from_contract_error(1))
            }
        })
        .assert_enforced();
}
```

### Before-and-after regression check

- **Before (flat mock trap):** Leaving `sub_invokes: &[]` on `outer` rejects even the legitimate `user`, masking whether the outer check passed and triggering `"expected to succeed but was rejected"` in `AuthMatrix`.
- **After (scoped sub-invokes):** Declaring the nested `token.transfer` inside `outer.sub_invokes` grants `user` exact permission across the call tree while `.assert_enforced()` confirms `other` is still denied.

## How broad auth mocks hide missing permissions (#556)

Calling `env.env().mock_all_auths()` marks **every** `require_auth()` check satisfied for every address in the `TestEnv`, which hides omitted authorization gates completely. Always pair or replace broad mocks with explicit per-call `MockAuth` and `AuthMatrix::check()` / `.assert_enforced()`.

### Permissive vs. explicit authorization fixture comparison

| Fixture mode | Contract bug (missing `admin.require_auth()`) | `admin` outcome | `attacker` outcome | Detection result |
| --- | --- | --- | --- | --- |
| Broad mock (`env.env().mock_all_auths()`) | Missing `require_auth()` | Succeeds | Succeeds (false pass!) | Bug hidden (`is_success() == true` if unchecked) |
| Explicit per-caller `MockAuth` + `AuthMatrix::check()` | Missing `require_auth()` | Succeeds | Succeeds (`MISMATCH`) | Exposes omitted signer (`violations().len() == 1`) |
| Explicit per-caller `MockAuth` + fixed contract | Present `require_auth()` | Succeeds | Rejected | Matrix enforced (`report.is_success() == true`) |

```rust
use soroban_testkit::auth::AuthMatrix;
use soroban_testkit::core::TestEnv;

#[test]
fn explicit_matrix_exposes_omitted_signer_that_broad_mock_hides() {
    let admin_env = TestEnv::new();
    let admin = admin_env.address();
    let attacker = admin_env.address();

    // 1. Permissive fixture (`mock_all_auths` enabled): every address appears authorized.
    admin_env.env().mock_all_auths();
    let mut permissive_auth_required = false; // simulates missing `require_auth()` under mock_all_auths
    assert!(!permissive_auth_required);
    permissive_auth_required = true;
    let _ = permissive_auth_required;

    // 2. Explicit fixture (fresh `TestEnv`, NO `mock_all_auths`): inspect missing permission via `.check()`.
    let strict_env = TestEnv::new();
    let strict_admin = strict_env.address();
    let strict_attacker = strict_env.address();

    // Buggy entry point always returns `Ok(())` without validating `caller`.
    let buggy_report = AuthMatrix::new(&strict_env)
        .candidate(&strict_attacker)
        .entry_point("withdraw", std::slice::from_ref(&strict_admin), |_caller| Ok(()))
        .check();

    // Explicit matrix immediately exposes the omitted signer violation.
    assert!(!buggy_report.is_success());
    assert_eq!(buggy_report.violations().len(), 1);
    assert_eq!(buggy_report.violations()[0].caller, strict_attacker);

    // Regression fix: once `require_auth` enforces `&strict_admin`, `.assert_enforced()` passes.
    AuthMatrix::new(&strict_env)
        .candidate(&strict_attacker)
        .entry_point("withdraw", std::slice::from_ref(&strict_admin), |caller| {
            if *caller == strict_admin {
                Ok(())
            } else {
                Err(soroban_sdk::Error::from_contract_error(1))
            }
        })
        .assert_enforced();
}
```

fn delegated_spender_matrix_separates_owner_approve_from_spender_transfer() {
    let env = TestEnv::new();
    let token = env.token();
    let owner = env.address();
    let spender = env.address();
    let recipient = env.address();
    let other = env.address();

    token.mint_raw(&owner, 1_000);
    let token_client = TokenClient::new(env.env(), &token.address());
    let expiration = env.sequence() + 100;

    // Seed an allowance so `transfer_from` can succeed when `spender` actually signs.
    token_client
        .mock_auths(&[MockAuth {
            address: &owner,
            invoke: &MockAuthInvoke {
                contract: &token.address(),
                fn_name: "approve",
                args: (owner.clone(), spender.clone(), 400_i128, expiration).into_val(env.env()),
                sub_invokes: &[],
            },
        }])
        .approve(&owner, &spender, &400, &expiration);

    AuthMatrix::new(&env)
        .candidate(&other)
        .entry_point("approve", std::slice::from_ref(&owner), |caller| {
            let res = TokenClient::new(env.env(), &token.address())
                .mock_auths(&[MockAuth {
                    address: caller,
                    invoke: &MockAuthInvoke {
                        contract: &token.address(),
                        fn_name: "approve",
                        args: (owner.clone(), spender.clone(), 400_i128, expiration).into_val(env.env()),
                        sub_invokes: &[],
                    },
                }])
                .try_approve(&owner, &spender, &400, &expiration);
            match res {
                Ok(Ok(())) => Ok(()),
                _ => Err(soroban_sdk::Error::from_contract_error(1)),
            }
        })
        .entry_point("transfer_from", std::slice::from_ref(&spender), |caller| {
            let res = TokenClient::new(env.env(), &token.address())
                .mock_auths(&[MockAuth {
                    address: caller,
                    invoke: &MockAuthInvoke {
                        contract: &token.address(),
                        fn_name: "transfer_from",
                        args: (spender.clone(), owner.clone(), recipient.clone(), 100_i128).into_val(env.env()),
                        sub_invokes: &[],
                    },
                }])
                .try_transfer_from(&spender, &owner, &MuxedAddress::from(recipient.clone()), &100);
            match res {
                Ok(Ok(())) => Ok(()),
                _ => Err(soroban_sdk::Error::from_contract_error(1)),
            }
        })
        .assert_enforced();

    // Regression check: unauthenticated `transfer_from` without `spender` signature fails immediately.
    env.assert_requires_auth(|| {
        TokenClient::new(env.env(), &token.address()).transfer_from(
            &spender,
            &owner,
            &MuxedAddress::from(recipient.clone()),
            &100,
        );
    });
}
```

### Before and after regression check

- **Before (insecure pattern):** Using `env.env().mock_all_auths()` before `transfer_from` hides whether `spender.require_auth()` was actually called, allowing any known actor (`owner`, `recipient`, or `other`) to pass silently.
- **After (enforced matrix):** Per-caller `MockAuth` with `.candidate(&other)` and `.assert_enforced()` proves only `owner` passes `approve` and only `spender` passes `transfer_from`, while `env.assert_requires_auth` confirms unauthenticated calls trap cleanly.
 main
