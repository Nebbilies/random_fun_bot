import { scoreWeeklyLoss } from "../features/weeklyEvents/weeklyEvents.js";
import { activeEffect, consumeEffect } from "./ownershipEffectStorage.js";
import { reservePaidVaultSession } from "./vaultSessions.js";
import { isOwnershipItemMember } from "./ownershipItemMembers.js";
import {
  enqueueOwnershipAnnouncement,
  retaliationReveal,
  switchAnnouncementId,
} from "./ownershipAnnouncements.js";
import { takeInheritance, grantInheritanceVault } from "./items/inheritance.js";
import {
  hasDeadMansSwitch as switchIsActive,
  triggerDeadMansSwitch as runSwitch,
  deadMansSwitchStages as switchStages,
} from "./items/deadMansSwitch.js";
import { mirrorShieldResult } from "./items/mirrorShield.js";
import { getUsableInventory, isCharacterLocked } from "./itemStorage.js";
import {
  isCharacterBusy,
  invalidateCharacterCrown,
} from "./characterAvailability.js";
import { redirectWithCrown, resolveSoulmateNegation } from "./itemDefense.js";
import { spendAffectionItemChargeInTransaction } from "./affectionItemUse.js";
import { withOwnershipOperationClock } from "./characterOwnershipHistory.js";
import { randomIndex } from "./itemActionConfig.js";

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

/** Caller already validated the original target and owns the action transaction. */
export function applyOwnershipLoss(db, context, target, recipientId = null) {
  const { guildId, now } = context;
  return withOwnershipOperationClock(db, now, () => {
    const original = ownedItemCharacter(db, guildId, target.characterId);
    if (
      !original ||
      original.marriageId !== target.marriageId ||
      original.ownerId !== target.ownerId
    )
      throw new Error("Ownership changed during resolution");
    const inheritance = takeInheritance(db, context, original, {
      activeEffect,
      consumeEffect,
      isOwnershipItemMember,
    });
    const inherited = Boolean(inheritance);
    if (inheritance) recipientId = inheritance.recipientId;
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
    const inheritanceAnnouncementId = inheritance
      ? grantInheritanceVault(db, context, original, inheritance, {
          reservePaidVaultSession,
          enqueueOwnershipAnnouncement,
        })
      : null;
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
  scoreWeeklyLoss(db, guildId, defenderId, counter.sourceKey, now);
  return {
    target,
    inherited,
    recipientId,
    message: inherited
      ? `${target.name} passed to <@${recipientId}> through Inheritance.`
      : `${target.name} was divorced in retaliation.`,
  };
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

export function hasDeadMansSwitch(db, context) {
  return switchIsActive(db, context, activeEffect);
}

export function interceptWithSwitch(db, context, ownerId) {
  if (!hasDeadMansSwitch(db, { ...context, ownerId })) return null;
  return triggerDeadMansSwitch(db, context, ownerId);
}

export function triggerDeadMansSwitch(db, context, ownerId, excluded) {
  return runSwitch(db, context, ownerId, excluded, {
    retaliateOwnershipItem,
    enqueueOwnershipAnnouncement,
    switchAnnouncementId,
    retaliationReveal,
  });
}

export function deadMansSwitchStages(context, ownerId, retaliation) {
  return switchStages(context, ownerId, retaliation, retaliationReveal);
}
