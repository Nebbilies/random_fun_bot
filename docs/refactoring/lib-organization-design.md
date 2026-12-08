# Organize `lib/` by domain

Status: brainstorm and design self-reviewed. User approved the design and the rolls batch for implementation planning on 2026-12-08.

## Brainstorm

`lib/` has 151 JavaScript files at its root. Several related workflows already span both `lib/` and `features/`. Roll presentation is the latest example of the split. Its renderer, lifecycle, and allowance logic live in `features/rolls/`, while runtime, delivery, and candidate-pool code still live in `lib/`.

Directory moves can change behavior through module-relative paths even when function bodies stay intact. The roll runtime resolves prank attachments with `import.meta.url`. Mystery and vault runtimes do the same for their assets. The test and typecheck configurations also refer to concrete paths. Jobs, scripts, and recovery code may reach modules through paths outside the command handlers. Compatibility exports must preserve the same implementation and any shared module state.

## Options

| Option                                             | Benefit                                                          | Cost                                                                                 |
| -------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Sort the entire flat directory in one pass         | Immediate cleanup across domains                                 | Largest import rewrite and review surface, including catalog migrations and recovery |
| Move one group at a time under a shared domain map | Each group remains reviewable and can be validated independently | Temporary coexistence of old and new paths                                           |
| Group by technical role                            | Predictable names for storage, presentation, and runtime folders | A single gameplay change still sends maintainers across several directories          |

Recommend moving one group at a time. Put cohesive gameplay features in `features/` and shared game infrastructure under named `lib/` domains. Use directory names that match how the code changes, such as rolls, mystery, vault, catalog, and ownership. Keep command entry points and app startup in their established directories. Keep cross-domain modules where callers can find them until there is a clear owner. Avoid adding an index file for every folder.

## First batch: Roll adapters and candidate pools

Move the implementations of `characterRollRuntime.js`, `rollDelivery.js`, and `rollCandidatePools.js` into `features/rolls/`. These modules already have distinct jobs and complement the renderer, allowance, and lifecycle modules there. Keep their current basenames for a smaller relocation. Point internal imports to the owning modules and keep explicit named re-exports at the old paths for this batch. The new modules must never import those shims, and the relocated renderer remains independent of the runtime and delivery adapters.

Keep `lib/characterRolls.js` in place for now. It still combines reservation, mystery transitions, recovery, and cleanup. Moving it wholesale under rolls would give those mixed responsibilities a new address without clarifying ownership. Leave behavioral splitting, schema changes, and moving other domains to separately reviewed batches.

For later batches, mystery is a candidate for `features/mystery/`, including the existing event modules where their dependencies allow it. Vault and items are separate candidates with more links to ownership and recovery. Shared catalog and ownership modules are candidates for named subfolders inside `lib/` after mapping their script and migration callers. This is a direction for review, not approval to move those files.

## Verification and staging

Use the current uncommitted Stage 4 branch as the starting point and preserve its changes. Record the base state before making new edits. Verify actual exports and the existing roll card compatibility path through focused tests. Verify the prank asset still resolves after relocation, and exercise delivery recovery, forced escapes, candidate selection, bootstrap, typechecking, and the full suite. Inspect path references in imports, JSDoc, configuration, tests, scripts, and module-relative assets. Report the actual Node version and any remaining validation gaps. No commits are authorized by this design.

## Self-review

The first batch gives three roll-specific implementations one home and avoids relocating the mixed roll module. It addresses known asset and import risks and gives the reviewer an observable compatibility check. The remaining domain map is intentionally provisional. The implementation plan follows approval of this design and first batch.
