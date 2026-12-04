export const rescueContract = {
  id: "rescue_contract",
  name: "Rescue Contract",
  tier: "epic",
  type: "item_action",
  maxCharges: 1,
  description: "Attempt to steal a selected character for another player.",
  presentResult: rescueContractResult,
  confirmation() {
    return { own: false, targets: 1, recipient: "Choose a recipient" };
  },
  activate(db, action, context) {
    const {
      fail,
      owned,
      eligible,
      getItemRules,
      addCharacterLock,
      settleOwnershipAttack,
    } = context.operations;
    const { attack, otherPlayer } = context;
    const { guildId, now } = attack;
    const target = eligible(
      db,
      guildId,
      owned(db, guildId, action.selections.targets?.[0]),
      now,
      true,
    );
    if (!otherPlayer(target.ownerId))
      fail("Choose another player's character. No cost.");
    const recipient = action.selections.recipientId;
    if (!otherPlayer(recipient) || recipient === target.ownerId)
      fail("Choose a distinct third player. No cost.");
    return settleOwnershipAttack(db, action, context, target, recipient, {
      afterTransfer(character) {
        addCharacterLock(
          db,
          guildId,
          character.characterId,
          "theft_cooldown",
          now + getItemRules(db, guildId, "master_key").protectionMs,
        );
      },
    });
  },
};

function rescueContractResult(action, characterName) {
  const { result } = action;
  if (!(
    action.state === "resolved" &&
    result?.target &&
    result.recipientId &&
    !result.blocked &&
    !result.inherited
  ))
    return null;
  return {
    title: "Rescue Contract fulfilled!",
    message: `<@${result.recipientId}> received **${characterName(result.target)}** from <@${result.target.ownerId}>.`,
    cards: [
      {
        character: result.target,
        footer: `Received by <@${result.recipientId}>.`,
      },
    ],
  };
}
