import { escapeMarkdown } from "discord.js";

export const weddingCrasher = {
  id: "wedding_crasher",
  name: "Wedding Crasher",
  tier: "epic",
  type: "item_action",
  maxCharges: 1,
  description:
    "Use to arm this item. The next player to claim one of your rolls loses their claim and a random character in their harem.",
  confirmation() {
    return { own: false, replacesEffect: true };
  },
  activate(db, _action, context) {
    const { armOwnershipEffect } = context.operations;
    return armOwnershipEffect(db, weddingCrasher, context, {});
  },
};

function takeWeddingCrasher(
  db,
  guildId,
  ownerId,
  now,
  { activeEffect, consumeEffect },
) {
  const effect = activeEffect(db, guildId, ownerId, "wedding_crasher", now);
  if (effect) consumeEffect(db, effect);
  return Boolean(effect);
}

export function crashWeddingClaim(
  db,
  roll,
  terms,
  { guildId, channelId, userId, now, random, isMember, readRoller, spendClaim },
  operations,
) {
  const {
    enqueueOwnershipAnnouncement,
    retaliationReveal,
    retaliateOwnershipItem,
  } = operations;
  if (roll.mysterySessionId || roll.escapeMarriageId || terms.ownAppearance)
    return null;
  const rollerId = terms.ordinaryRollerId ?? readRoller();
  if (
    !rollerId ||
    rollerId === userId ||
    !takeWeddingCrasher(db, guildId, rollerId, now, operations)
  )
    return null;
  spendClaim(false);
  const retaliation = retaliateOwnershipItem(
    db,
    {
      guildId,
      channelId,
      attackerId: userId,
      sourceKey: `wedding:${roll.id}:${userId}`,
      now,
      random,
      isMember,
    },
    rollerId,
  );
  return {
    status: "wedding_crashed",
    rollId: roll.id,
    retaliation,
    announcementId: enqueueOwnershipAnnouncement(
      db,
      `wedding:${roll.id}:${userId}`,
      { guildId, channelId, sourceKey: roll.id, actorId: userId, now },
      [
        {
          title: "Wedding Crasher struck!",
          message: `<@${userId}>'s claim was spent. **${escapeMarkdown(roll.characterName ?? "The character")}** is still available. The reception isn't over yet…`,
        },
        retaliationReveal(retaliation),
      ],
    ),
  };
}
