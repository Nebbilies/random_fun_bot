export const brokenHourglass = {
  id: "broken_hourglass",
  name: "Broken Hourglass",
  tier: "rare",
  type: "item_action",
  maxCharges: 1,
  description:
    "Spend another player's available normal claim. Extra claim tokens are unaffected.",
  presentResult: brokenHourglassResult,
  confirmation() {
    return { own: false, recipient: "Choose a player" };
  },
  activate(db, action, { attack, otherPlayer, pay, finish, operations }) {
    const { claimCooldownEnd, claimPeriod, recordClaimUsage, fail } =
      operations;
    const { guildId, now } = attack;
    const s = action.selections;
    const target = s.recipientId;
    if (!otherPlayer(target)) fail("Choose another player. No cost.");
    if (claimCooldownEnd(db, guildId, target, now) !== null)
      fail("That player's normal claim is already spent. No cost.");
    recordClaimUsage(db, guildId, target, claimPeriod(db, guildId, now), now);
    pay();
    return finish({
      claimTargetId: target,
      message: `Broken Hourglass spent <@${target}>'s normal claim.`,
    });
  },
};

function brokenHourglassResult({ result }, _characterName) {
  if (!result?.claimTargetId) return null;
  return {
    title: "Broken Hourglass used!",
    message: `<@${result.claimTargetId}>'s normal claim was spent. Extra claim tokens are unaffected.`,
  };
}
