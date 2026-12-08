# Stage 4 design proposal — Roll presentation

Status: self-reviewed and approved by the user for implementation planning on 2026-12-08.

## Problem and options

`lib/characterRollRuntime.js` imports delivery functions from `lib/rollDelivery.js`. Delivery imports `rollCard` back from the runtime. Both callers need the same renderer, and rendering a card requires only the data already supplied by those callers.

Passing the renderer into delivery would remove the import but make callers supply a fixed dependency. Moving the entire runtime under `features/rolls/` would improve navigation but would leave the cycle intact unless rendering moved too. Extracting the shared renderer gives it a clear home and removes the direct cycle with a small change.

## Recommended design

Add `features/rolls/rollPresentation.js` as the home of `rollCard`, its card input types, and its private escape, wishlist, and Cupid’s Misfire text helpers. Keep the same arguments, defaults, and Discord Components V2 payload. Reuse the existing franchise, number, and Mirror Shield formatters. The renderer receives prepared character data and caller-supplied display and ping options. It builds the payload without querying SQLite, reading a clock, or calling Discord.

Runtime and delivery import `rollCard` directly from the presentation module. Keep `rollCard` as a named re-export from `lib/characterRollRuntime.js` so existing callers retain the same import and function. Presentation has no dependency on runtime or delivery. This removes the direct import cycle between those two modules.

Keep wishlist lookup and `wishMark` with the runtime. Keep caller-specific decorations, ping decisions, delivery acknowledgement, retries, and recovery in their current callers. Prank cards, reaction handling, and report handling are outside this stage. The report buttons themselves remain part of the shared card.

## Verification

- Exercise the new import directly and verify that the old named export resolves to the same renderer.
- Reuse existing card tests for Components V2 structure, franchise text and captured character terms, component order, report button IDs, and escape and Misfire variants. Verify recovered cards omit the remaining count when callers lack it.
- Run wishlist, escape recovery, and delivery regressions to verify first-send pings and edit/recovery suppression, including the existing allowed-mentions rules and delivery acknowledgement behavior.
- Inspect imports to confirm delivery no longer imports the runtime directly and the renderer imports neither caller. Run the relevant regressions, the full suite, catalog typechecking, and formatting checks after implementation.

## Self-review

The two existing callers establish a concrete seam. One renderer preserves the card contract and keeps callers responsible for I/O and notification policy. The existing compatibility import remains available. The verification covers the direct dependency cycle and observable payload behavior. Implementation planning follows user approval of this design.
