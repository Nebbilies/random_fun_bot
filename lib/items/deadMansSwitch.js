import { formatDuration } from "../itemDuration.js";
export const deadMansSwitch = {
  id: "dead_mans_switch",
  name: "Dead Man's Switch",
  tier: "legendary",
  type: "item_action",
  maxCharges: 1,
  description:
    "Block eligible harmful items against your harem throughout the effect. Each block attempts to divorce a random character owned by the attacker.",
  describeOwnership(rules) {
    return `${this.description} Lasts **${formatDuration(rules.switchDurationMs)}** after activation.`;
  },
  confirmation() {
    return { own: false, replacesEffect: true, private: true };
  },
  activate(db, _action, context) {
    const { armOwnershipEffect } = context.operations;
    const durationMs = context.rules.switchDurationMs;
    return armOwnershipEffect(
      db,
      deadMansSwitch,
      context,
      { durationMs },
      context.attack.now + durationMs,
    );
  },
};

export function hasDeadMansSwitch(
  db,
  { guildId, attackerId, ownerId, now },
  activeEffect,
) {
  if (!attackerId || attackerId === ownerId) return false;
  return Boolean(activeEffect(db, guildId, ownerId, "dead_mans_switch", now));
}

export function triggerDeadMansSwitch(
  db,
  context,
  ownerId,
  excluded,
  {
    retaliateOwnershipItem,
    enqueueOwnershipAnnouncement,
    switchAnnouncementId,
    retaliationReveal,
  },
) {
  const retaliation = retaliateOwnershipItem(db, context, ownerId, excluded);
  const stages = deadMansSwitchStages(
    context,
    ownerId,
    retaliation,
    retaliationReveal,
  );
  if (context.stageSwitchWithWager) return retaliation;
  const announcementId = enqueueOwnershipAnnouncement(
    db,
    switchAnnouncementId(context.guildId, context.sourceKey, ownerId),
    context,
    stages,
  );
  return { ...retaliation, announcementId };
}

export function deadMansSwitchStages(
  context,
  ownerId,
  retaliation,
  retaliationReveal,
) {
  return [
    {
      title: "Dead Man's Switch triggered!",
      message: `<@${context.attackerId}>'s ${context.attackName ?? "attack"} backfired against <@${ownerId}>…`,
    },
    retaliationReveal(retaliation),
  ];
}

export function switchArmedText(expiresAt) {
  return `### Dead Man's Switch armed\nYour harem is protected from eligible item attacks. Each block attempts a retaliatory divorce. Expires <t:${Math.floor(expiresAt / 1000)}:R>.`;
}
