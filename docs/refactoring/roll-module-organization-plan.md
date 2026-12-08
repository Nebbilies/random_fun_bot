# Roll module organization implementation plan

Status: self-reviewed and approved for implementation on 2026-12-08.
Related: [approved domain design](lib-organization-design.md).

## Baseline

- Use the current working tree on `refactor/roll-presentation`, including the uncommitted Stage 4 changes. Record HEAD, status, and the existing Stage 4 diff before editing. Preserve the current branch, no-upstream state, and unrelated untracked files.
- Check that the three destination paths are unused. Run the focused tests below and catalog typechecking before production edits. Use the available Node runtime and record its exact version. Track the outstanding Stage 4 pinned-Node decision separately. Report unexpected baseline failures before changing production code.

## Test and relocate

1. Add one test to `test/rollCommands.test.js` for the new module paths. Import the three new modules dynamically, compare each module's public runtime exports with its existing `lib/` path, and verify matching values and function identities. Run the test and confirm it fails on the first missing destination. The existing prank command test verifies that both actual GIF attachments resolve through the runtime.
2. Move `characterRollRuntime.js`, `rollDelivery.js`, and `rollCandidatePools.js` from `lib/` into `features/rolls/`, preserving basenames. Use sibling imports for modules already in `features/rolls/`, including the presentation, delivery capture, lifecycle, snapshot, and allowance modules. Point imports of remaining shared modules to `../../lib/`. Keep `characterRolls.js` in `lib/` and update its candidate-pool import and `GetRollCandidatePool` JSDoc reference.
3. Adjust the relocated runtime's attachment URL from `../assets` to `../../assets`, relative to `import.meta.url`. Keep Discord payloads, acknowledgement and retry behavior, shared state, SQL, and game decisions as they are.
4. At each old path, explicitly re-export the named exports from the corresponding new module. Preserve the runtime's `rollCard` export, delivery's `ROLL_DELIVERY_DDL`, `hasRollDelivery`, and `captureRollDelivery` exports, and both candidate-pool exports. Avoid wrapper functions. Relocated modules and product callers should import the owning module directly.
5. Update production consumers in bootstrap and the event adapters, `w` and `h`, catalog cache and recovery, and item activation. Leave existing test imports on the compatibility paths except for the new direct-import test. Keep the typecheck glob for `features/rolls/` and the existing check of the runtime shim. Audit remaining references for JSDoc, scripts, test subprocesses, and source paths that need deliberate updates.

## Verify and report

- Run the red test again and then the focused suites for roll commands, candidate selection, catalog cache, delivery, published terms, forced and open escape recovery, catalog restart, bootstrap, and recovery bootstrap integration.
- Run the full test suite, catalog typecheck, formatting for all changed files with `--end-of-line auto`, and `git diff --check`. Report any remaining repository-wide formatting findings separately. Review the moved bodies against the pre-change working tree and verify the intended changes are limited to module and asset references. Inspect imports for references from the owning modules back through the shims or from presentation into delivery or runtime.
- Record results in `roll-module-organization-validation.md` and add the batch to the refactor index. Leave the combined branch changes local and uncommitted. Scope ends with the three modules, their imports, compatibility exports, tests, and docs.

## Self-review

The plan accounts for all three existing export surfaces, the JSDoc import from `characterRolls.js`, and the runtime's file-relative GIF paths. One new test covers compatibility and shares existing card, delivery, candidate-pool, and runtime tests for behavior. The Stage 4 working tree is the comparison point, so code introduced by that stage is preserved during the move.
