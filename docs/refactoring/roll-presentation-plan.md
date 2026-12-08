# Stage 4 implementation plan — Roll presentation

Date: 2026-12-08. Planning reference: `4a85403` on `main`.
Status: self-reviewed and approved for implementation on 2026-12-08. See the [approved design](roll-presentation-design.md).

## Prepare and establish a baseline

1. Check the worktree and compare local `main` with `origin/main`. Preserve the Stage 4 documentation and unrelated untracked files. If `main` advances, fast-forward only after checking for overlapping changes. Start `refactor/roll-presentation` from updated `main` and carry the Stage 4 docs onto it. Stop on a collision that would overwrite existing work.
2. Use Node v22.23.2 and the existing dependencies. Run the focused suites listed below and the catalog typecheck before editing production code. Report unexpected baseline failures before proceeding.

## Test and extract the renderer

1. Add one test in `test/rollCommands.test.js` that imports `rollCard` from the planned feature path, builds a basic card, and confirms the existing runtime export is the same function. Run that file and confirm the initial failure is the missing module.
2. Move `rollCard`, `EscapeCard`, `WishMark`, and private `misfireText`, `wishText`, and `escapeText` into `features/rolls/rollPresentation.js`. Move or share their existing imports as needed. Reuse the franchise formatter, number formatter, and Mirror Shield message helper. Preserve function parameters, defaults, control IDs, text, component order, flags, accents, and mention allowlist behavior.
3. In `lib/characterRollRuntime.js`, import and re-export `rollCard` from the feature module. Keep `RollClock`, `wishMark`, prank cards, and the callers in the runtime. Remove only imports that become unused. In `lib/rollDelivery.js`, change the `rollCard` import to the feature module. Retain caller decorations, ping decisions, data loading, and transport flow.
4. Run the new test again. Inspect imports to verify delivery has no direct import of the runtime and presentation depends on neither caller. The existing catalog typecheck includes the feature directory and `test/rollCommands.test.js`.

## Verify and record results

- Run `rollCommands`, `characterEscapes`, `characterFranchiseFallback`, `characterLikesProjections`, `cupidsMisfire`, `wishlist`, `rollWishNotifications`, `rollDeliveryPublishedTerms`, `pendingRollRecovery`, `forcedEscapePublishedTerms`, and `escapeRuntimeRecovery` under `test/`. Together they exercise card rendering, published terms, notification behavior, and recovery.
- Run `npm test`, `npm run typecheck:catalog`, `npm run format:check`, and `git diff --check`. Keep fixes within the Stage 4 paths. If the full format check reports unrelated files, preserve them and report the result alongside a formatting check of the changed files.
- Record actual results in `roll-presentation-validation.md` and link it from the refactor index. Review the final diff for scope and compatibility. Implementation approval does not grant permission to commit or publish.

## Self-review

The test covers the new path and the compatibility export through the public renderer. The extraction moves one implementation, removes the direct cycle, and leaves the callers in charge of delivery and notification decisions. Existing integration suites cover those callers. The plan is ready for implementation approval.
