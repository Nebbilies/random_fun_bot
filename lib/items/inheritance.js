import { escapeMarkdown } from "discord.js";
export const inheritance = {
  id: "inheritance",
  name: "Inheritance",
  tier: "epic",
  type: "item_action",
  maxCharges: 1,
  description:
    "Name a player for one of your characters. If that character loses ownership by an item, they will be inherited by the chosen player.",
  confirmation() {
    return { recipient: "Choose a recipient", replacesEffect: true };
  },
  activate(db, action, context) {
    const {
      hasVaultSessions,
      fail,
      owned,
      ownedItemCharacter,
      armOwnershipEffect,
    } = context.operations;
    const { attack, otherPlayer } = context;
    const { guildId, attackerId: actorId } = attack;
    const { own, recipientId } = action.selections;
    if (!hasVaultSessions(db))
      fail("Inheritance requires durable vault support. No cost.");
    const target = owned(db, guildId, own);
    if (target.ownerId !== actorId || !otherPlayer(recipientId))
      fail("Choose your character and a different player. No cost.");
    return armOwnershipEffect(db, inheritance, context, {
      ...ownedItemCharacter(db, guildId, target.characterId),
      recipientId,
    });
  },
};

export function takeInheritance(
  db,
  context,
  original,
  { activeEffect, consumeEffect, isOwnershipItemMember },
) {
  const { guildId, attackerId, channelId, now } = context;
  const effect = activeEffect(
    db,
    guildId,
    original.ownerId,
    "inheritance",
    now,
  );
  const terms = effect && JSON.parse(effect.data_json);
  if (terms?.characterId === original.characterId) {
    consumeEffect(db, effect);
    if (
      attackerId &&
      attackerId !== original.ownerId &&
      channelId &&
      terms.marriageId === original.marriageId &&
      terms.marriedAt === original.marriedAt &&
      terms.recipientId !== original.ownerId &&
      (context.isMember?.(terms.recipientId) ??
        isOwnershipItemMember(db, guildId, terms.recipientId))
    ) {
      return { effectId: effect.id, recipientId: terms.recipientId };
    }
  }
  return null;
}

export function grantInheritanceVault(
  db,
  context,
  original,
  { effectId, recipientId },
  { reservePaidVaultSession, enqueueOwnershipAnnouncement },
) {
  const { guildId, channelId, sourceKey, now } = context;
  let inheritanceAnnouncementId = null;
  reservePaidVaultSession(db, {
    guildId,
    channelId,
    userId: original.ownerId,
    now,
    paidRollId: null,
    openOnPublication: true,
    commandMessageId: `inheritance:${guildId}:${sourceKey}:${effectId}`,
  });
  if (!context.retaliation && !context.stageInheritanceWithWager)
    inheritanceAnnouncementId = enqueueOwnershipAnnouncement(
      db,
      `inheritance:${guildId}:${sourceKey}:${effectId}`,
      context,
      [inheritanceCard(original, recipientId)],
    );
  return inheritanceAnnouncementId;
}

export function inheritanceCard(character, recipientId) {
  return {
    title: "Inheritance fulfilled!",
    message: `**${escapeMarkdown(character.name)}** passed to <@${recipientId}>. <@${character.ownerId}> earned a vault.`,
    cards: [{ character, footer: `Inherited by <@${recipientId}>.` }],
  };
}
