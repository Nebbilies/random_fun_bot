import { mirrorShieldResult } from "./items/mirrorShield.js";
import {
  addActiveBuff,
  getUsableInventory,
  isCharacterLocked,
} from "./itemStorage.js";
import {
  isCharacterBusy,
  invalidateCharacterCrown,
} from "./characterAvailability.js";
import { redirectWithCrown, resolveSoulmateNegation } from "./itemDefense.js";
import { spendAffectionItemChargeInTransaction } from "./affectionItemUse.js";
import { withOwnershipOperationClock } from "./characterOwnershipHistory.js";
import { reservePaidVaultSession } from "./vaultSessions.js";
import { randomIndex } from "./itemActionConfig.js";
import { isOwnershipItemMember } from "./ownershipItemMembers.js";
import {
  enqueueOwnershipAnnouncement,
  inheritanceCard,
  retaliationReveal,
  switchAnnouncementId,
} from "./ownershipAnnouncements.js";

export function ownedItemCharacter(db, guildId, characterId) {
  return db
    .prepare(
      `SELECT m.id AS marriageId, m.character_id AS characterId,
    m.owner_id AS ownerId, m.married_at AS marriedAt, c.rank, c.name_full AS name
    FROM marriages m JOIN characters c ON c.id=m.character_id
    WHERE m.guild_id=? AND m.character_id=?`,
    )
    .get(guildId, characterId);
}

export function replaceOwnershipEffect(
  db,
  guildId,
  ownerId,
  kind,
  data,
  expiresAt = null,
) {
  db.prepare(
    "DELETE FROM active_user_buffs WHERE guild_id=? AND user_id=? AND buff_id=?",
  ).run(guildId, ownerId, kind);
  addActiveBuff(db, guildId, ownerId, kind, JSON.stringify(data), expiresAt, 1);
}

function activeEffect(db, guildId, userId, kind, now) {
  return db
    .prepare(
      `SELECT id,data_json FROM active_user_buffs
    WHERE guild_id=? AND user_id=? AND buff_id=? AND remaining_rolls>0
    AND (expires_at IS NULL OR expires_at>?) ORDER BY id DESC LIMIT 1`,
    )
    .get(guildId, userId, kind, now);
}

function consumeEffect(db, effect) {
  db.prepare("DELETE FROM active_user_buffs WHERE id=?").run(effect.id);
}

export function takeWeddingCrasher(db, guildId, ownerId, now) {
  const effect = activeEffect(db, guildId, ownerId, "wedding_crasher", now);
  if (effect) consumeEffect(db, effect);
  return Boolean(effect);
}

export function hasDeadMansSwitch(db, { guildId, attackerId, ownerId, now }) {
  if (!attackerId || attackerId === ownerId) return false;
  return Boolean(activeEffect(db, guildId, ownerId, "dead_mans_switch", now));
}

/** Caller already validated the original target and owns the action transaction. */
export function applyOwnershipLoss(db, context, target, recipientId = null) {
  const { guildId, attackerId, now, channelId, sourceKey } = context;
  return withOwnershipOperationClock(db, now, () => {
    const original = ownedItemCharacter(db, guildId, target.characterId);
    if (
      !original ||
      original.marriageId !== target.marriageId ||
      original.ownerId !== target.ownerId
    )
      throw new Error("Ownership changed during resolution");
    const effect = activeEffect(
      db,
      guildId,
      original.ownerId,
      "inheritance",
      now,
    );
    const terms = effect && JSON.parse(effect.data_json);
    let inherited = false;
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
        recipientId = terms.recipientId;
        inherited = true;
      }
    }
    if (context.onlyIfInherited && !inherited) return null;
    const key = [
      guildId,
      original.characterId,
      original.ownerId,
      original.marriageId,
    ];
    const changed = recipientId
      ? db
          .prepare(
            "UPDATE marriages SET owner_id=?,married_at=? WHERE guild_id=? AND character_id=? AND owner_id=? AND id=?",
          )
          .run(recipientId, new Date(now).toISOString(), ...key)
      : db
          .prepare(
            "DELETE FROM marriages WHERE guild_id=? AND character_id=? AND owner_id=? AND id=?",
          )
          .run(...key);
    if (changed.changes !== 1)
      throw new Error("Ownership changed during resolution");
    invalidateCharacterCrown(db, guildId, original.characterId);
    let inheritanceAnnouncementId = null;
    if (inherited) {
      reservePaidVaultSession(db, {
        guildId,
        channelId,
        userId: original.ownerId,
        now,
        paidRollId: null,
        openOnPublication: true,
        commandMessageId: `inheritance:${guildId}:${sourceKey}:${effect.id}`,
      });
      if (!context.retaliation && !context.stageInheritanceWithWager)
        inheritanceAnnouncementId = enqueueOwnershipAnnouncement(
          db,
          `inheritance:${guildId}:${sourceKey}:${effect.id}`,
          context,
          [inheritanceCard(original, recipientId)],
        );
    }
    return { recipientId, inherited, inheritanceAnnouncementId };
  });
}

/** One retaliation only. A defending Switch can block, but cannot counter again. */
export function retaliateOwnershipItem(
  db,
  context,
  defenderId,
  excluded = new Set(),
) {
  const { guildId, attackerId, now, random, sourceKey } = context;
  const allowed = (id) => {
    if (excluded.has(id) || isCharacterBusy(db, guildId, id, now)) return false;
    const lock = isCharacterLocked(db, guildId, id, now);
    return !lock.permanent && lock.lockType !== "soulbind";
  };
  const pool = db
    .prepare(
      `SELECT m.id AS marriageId,m.character_id AS characterId,
    m.owner_id AS ownerId,c.name_full AS name,c.rank FROM marriages m JOIN characters c ON c.id=m.character_id
    WHERE m.guild_id=? AND m.owner_id=? ORDER BY m.id`,
    )
    .all(guildId, attackerId)
    .filter(({ characterId }) => allowed(characterId));
  if (!pool.length)
    return {
      message: "No eligible character could be divorced in retaliation.",
    };
  const counter = {
    ...context,
    sourceKey: `${sourceKey}:retaliation:${defenderId}`,
    attackerId: defenderId,
    ownerId: attackerId,
    retaliation: true,
  };
  const original = pool[randomIndex(pool.length, random)];
  if (hasDeadMansSwitch(db, counter))
    return { message: "Dead Man’s Switch blocked the retaliation." };
  const { blockedBy, shieldMessage, target } = resolveTransferDefense(
    db,
    counter,
    original,
    allowed,
  );
  if (blockedBy)
    return {
      message: shieldMessage ?? `${blockedBy} blocked the retaliation.`,
    };
  const { inherited, recipientId } = applyOwnershipLoss(db, counter, target);
  return {
    target,
    inherited,
    recipientId,
    message: inherited
      ? `${target.name} passed to <@${recipientId}> through Inheritance.`
      : `${target.name} was divorced in retaliation.`,
  };
}

export function interceptWithSwitch(db, context, ownerId) {
  if (!hasDeadMansSwitch(db, { ...context, ownerId })) return null;
  return triggerDeadMansSwitch(db, context, ownerId);
}

export function triggerDeadMansSwitch(db, context, ownerId, excluded) {
  const retaliation = retaliateOwnershipItem(db, context, ownerId, excluded);
  const stages = deadMansSwitchStages(context, ownerId, retaliation);
  if (context.stageSwitchWithWager) return retaliation;
  const announcementId = enqueueOwnershipAnnouncement(
    db,
    switchAnnouncementId(context.guildId, context.sourceKey, ownerId),
    context,
    stages,
  );
  return { ...retaliation, announcementId };
}

export function deadMansSwitchStages(context, ownerId, retaliation) {
  return [
    {
      title: "Dead Man's Switch triggered!",
      message: `<@${context.attackerId}>'s ${context.attackName ?? "attack"} backfired against <@${ownerId}>…`,
    },
    retaliationReveal(retaliation),
  ];
}

export function resolveTransferDefense(db, context, original, allowsRedirect) {
  const { guildId, sourceKey, now, random } = context;
  const ownerId = original.ownerId;
  if (
    resolveSoulmateNegation(db, { sourceKey, guildId, ownerId, now, random })
      .triggered
  )
    return { blockedBy: "Soulmate Negation" };
  const shield = getUsableInventory(db, guildId, ownerId, now).find(
    ({ item_id }) => item_id === "mirror_shield",
  );
  if (shield) {
    const payment = spendAffectionItemChargeInTransaction(db, {
      sourceKey,
      guildId,
      userId: ownerId,
      inventoryId: shield.id,
      now,
      random,
    });
    return {
      blockedBy: "Mirror Shield",
      shieldMessage: mirrorShieldResult(
        context.retaliation
          ? "Dead Man’s Switch retaliation"
          : (context.attackName ?? "the attack"),
        ownerId,
        payment.conserved,
      ),
    };
  }
  return redirectWithCrown(db, guildId, original, now, allowsRedirect);
}
