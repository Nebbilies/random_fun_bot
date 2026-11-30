# Ownership and interaction items

Status: Approved. Updated during implementation to reflect the confirmed Switch duration behavior.

## Scope

Add nine one-charge items and move Counterfeit Crown from Rare to Epic for new acquisitions. Existing Crown copies retain their original expiry deadlines. Its armed effect and defense rules carry forward.

| Rarity    | New items                                                                   |
| --------- | --------------------------------------------------------------------------- |
| Rare      | Rival’s Wager, Soulmate’s Sacrifice, Broken Hourglass                       |
| Epic      | Bounty Board, Public Auction, Rescue Contract, Inheritance, Wedding Crasher |
| Legendary | Dead Man’s Switch                                                           |

## Design choice

Use the existing item actions for confirmation, character eligibility, and reservations. Resolve ownership changes, claim spending, and defensive triggers through the existing gameplay flows. This keeps item interactions visible to ownership history and avoids separate rules for how an action changes a character’s owner. A standalone flow for each item would be easier to sketch, but would duplicate eligibility checks and risk conflicting outcomes when two actions target the same character. Reserve characters only where an open offer needs a guaranteed stake.

## Ownership and exchange

- **Rival’s Wager.** Select one character you own and one eligible character owned by another player. Only the challenger confirms. Flip a fair coin and transfer the losing player’s stake to the winner, who keeps their own character. Validate the original stakes again at confirmation. The target’s rank number must be at least the challenger’s rank multiplied by the configurable minimum, rounded up. Default minimum: 0.4×. A configurable maximum is unset by default. If the challenger loses, their stake is a voluntary cost. If the opponent loses, apply eligible defenses. A block spends the Wager and prevents the wager transfer. A valid Counterfeit Crown decoy can receive the transfer regardless of rank.
- **Bounty Board.** Name a character owned by another player and reserve one of your own characters as the reward. Publish the board in the configured announcement channel and open the bounty for 48 hours by default. If posting fails, release the reward and keep the item. The target remains available for normal play. Anyone other than the sponsor and the owner at posting who acquires the target after posting can deliver them voluntarily. Exchange both characters together. Allow one open bounty per sponsor and per target within the server. Cancellation or expiry releases the reward without refunding the posting charge.
- **Public Auction.** Reserve and publicly list one character. Eligible players can join freely and submit one visible bid each, offering one character. Bidders can replace or withdraw their bid during the default 10-minute bidding window. The seller then has 5 minutes to choose a valid bid or reject all bids. Bidders’ characters stay available for gameplay and invalid bids drop out. Accepting a bid swaps the two characters together. Rejection or expiry releases the listing. Successful posting spends the item.
- **Rescue Contract.** Select a character and a distinct third player to receive them, then confirm. The recipient does not need to accept. Apply Master Key’s target eligibility, theft defenses, and post-theft protection. If Crown redirects the effect, the recipient gets the decoy. If the recipient leaves before resolution, spend nothing.

## Protection, claims, and retaliation

- **Inheritance.** Pick one of your characters and a distinct recipient. The recipient does not need to accept. When another player’s qualifying item would steal or divorce that character, transfer them to the recipient instead and award you one vault. For effects that remove multiple characters, redirect only the designated character. If the recipient is ineligible, resolve the original effect and award no vault. An escape attempt alone does not trigger it. One effect can be armed per player. Arming another explicitly replaces it. The effect has no timer and ends when it triggers, when the designated character otherwise leaves your ownership, or at season rollover. Kaimetsu bypasses it.
- **Soulmate’s Sacrifice.** Divorce a different, eligible non-soulbound character you own to protect your current soulmate with a temporary soulbind. Use the sacrificed character’s current gameplay rank. Defaults: #1–100 grants 72 hours, #101–500 grants 48 hours, #501–2,000 grants 24 hours, and #2,001+ grants 12 hours. Configure the rank bands and durations, capped at 72 hours. Preview the resulting expiry before confirmation. If the resulting expiry would leave protection unchanged, spend neither the item nor the sacrifice.
- **Broken Hourglass.** Immediately spend the target’s available normal claim. It returns on the usual schedule. Extra claim tokens and harem defenses are unaffected. If the normal claim is already spent, keep the item.
- **Dead Man’s Switch.** Arm one defense for your whole harem for a configurable duration of 3 days by default. Once a hostile item has a valid steal, forced divorce, or forced escape against your harem, the Switch checks before other defenses. It blocks the harm to your harem and attempts to divorce one random non-soulbound, unreserved character owned by the attacker. Activation spends the item. The armed Switch blocks every eligible attack until its duration ends, including when retaliation has no eligible victim or is blocked. Apply the attacker’s applicable defenses to the retaliatory divorce. If their Switch blocks it, end the exchange without a second retaliation. Both armed Switches remain active. Kaimetsu bypasses Switch.
- **Grand Masquerade against Switch.** For a valid Grand Masquerade, each triggered Switch protects its owner’s character and removes that character from the swap. With one Switch, rotate the remaining three characters so nobody gets their own. With two, exchange the remaining two. If fewer than two characters remain, no exchange is possible. Spend Grand Masquerade. All triggered Switches remain active. After resolving the swap, each triggered Switch attempts one retaliatory divorce against the activator under the usual Switch defense rules. Characters involved in the swap are excluded from retaliation.
- **Wedding Crasher.** Arm the item for the next eligible claim by another player on one of your ordinary roll cards showing an unowned character. Spend the exact resource the claim would have used, including an extra claim token or an early claim enabled by Engagement Ring. Claim Conservation does not apply. Keep the character unowned and the roll card open to other eligible players. Attempt to divorce one random non-soulbound, unreserved character already owned by the claimant. Apply the same retaliation defense rule as Switch. The claim is spent even if no divorce occurs. One effect can be armed per player, with explicit replacement. The effect has no timer and ends on trigger or season rollover.

## Shared rules

- Scope characters, offers, and armed effects to their server. Recheck ownership, eligibility, and reservations before committing. Complete each ownership exchange together, with one result per accepted action.
- Keep tunable rank bounds, duration bands, timers, and the bounty announcement channel in the existing configuration hub.
- Apply the agreed Kaimetsu rule: it bypasses other item effects, while Aegis of Fidelity still protects through soulbind.

## Rollout

Set the Bounty Board announcement channel in the server's Ownership Items settings. The bot needs to be able to read message history and post in that channel so it can recover an interrupted publication.

## Checklist for future item changes

- Separate opening an action from committing its outcome. Recheck eligibility and defenses that can change while a prompt is open. Hostage Gamble checks Switch again only when its draw would cause a divorce, including on timeout. Preserve defenses already settled at opening unless the item explicitly calls for another check.
- For each hostile path, test original eligibility, defense priority, redirection, and ownership loss. Switch stays armed through its duration and may block retaliation without starting another counterattack. Keep Kaimetsu's bypass separate and preserve active soulbinds.
- Keep ownership changes, the selected claim or inventory debit, and any earned reward in one transaction. Persist the result before publishing so retries and recovery cannot reroll, pay twice, or repeat retaliation.
- Reserve only characters that must be guaranteed. Revalidate other characters at settlement. Release holds on cancellation, expiry, failed publication, and season rollover. Test existing items against new reservations, including Kaimetsu's ability to cancel offers when it takes their stake.
- Preserve saved rules and reward offers across releases. Apply rarity and lifetime changes to new acquisitions. Test old snapshots and existing inventory deadlines before adding a setting to a shared payload.
- Test new items against each other and against the existing effects that share their paths. Include a blocked outcome, an effect armed after opening, a retry after commitment, and a season or expiry boundary where applicable.

## Author review

Checked the proposal against the interview decisions. The rank range applies to the Wager’s original stakes, and a valid Crown decoy is exempt from that range. Rival’s Wager, Rescue Contract, and Inheritance require no consent from the chosen player. The outcome-specific defense rules keep the Switch first against the original attack and preserve applicable defenses against retaliation. Bounty and Auction reserve the offered character on opposite sides of the transaction: the sponsor’s reward and the seller’s listing, respectively. The proposal is ready for user review before implementation planning.
