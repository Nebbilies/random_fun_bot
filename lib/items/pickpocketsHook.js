import { mirrorShieldResult } from "./mirrorShield.js";
import {
  applyOwnershipLoss,
  interceptWithSwitch,
} from "../ownershipItemEffects.js";
import { withOwnershipOperationClock } from "../characterOwnershipHistory.js";
import {
  scoreWeeklyGain,
  scoreWeeklyLoss,
} from "../../features/weeklyEvents/weeklyEvents.js";
import {
  getUsableInventory,
  addCharacterLock,
  isCharacterLocked,
} from "../itemStorage.js";

import { randomUUID } from "node:crypto";
import { legacyCrownTarget, resolveSoulmateNegation } from "../itemDefense.js";
import { spendAffectionItemChargeInTransaction } from "../affectionItemUse.js";
import { isCharacterBusy } from "../characterAvailability.js";

import { getItemRules } from "../itemRuntimeConfig.js";

export const pickpocketsHook = {
  id: "pickpockets_hook",
  name: "Pickpocket's Hook",
  tier: "epic",
  description:
    "**Steals** a **random character** from a targeted user in the server.",
  type: "targeted_user",
  maxCharges: 1,

  execute({
    db,
    guildId,
    userId: attackerId,
    args,
    sourceKey = `hook:${randomUUID()}`,
    channelId = undefined,
    random = Math.random,
    now = Date.now(),
  }) {
    const targetMention = args[0];
    const targetUserId = targetMention
      ? targetMention.replace(/[^0-9]/g, "")
      : null;
    if (!targetUserId) {
      return {
        success: false,
        message:
          "Please specify a target user to pickpocket! Example: `!use pickpocket @user`",
      };
    }
    if (attackerId === targetUserId) {
      return {
        success: false,
        message: "You cannot pickpocket from yourself!",
      };
    }

    // Fetch target's married characters
    const marriages = db
      .prepare(
        `
      SELECT m.id AS marriageId, m.character_id, c.name_full
      FROM marriages AS m
      JOIN characters AS c ON c.id = m.character_id
      WHERE m.guild_id = ? AND m.owner_id = ?
    `,
      )
      .all(guildId, targetUserId);

    if (!marriages.length) {
      return {
        success: false,
        message: `<@${targetUserId}> does not own any characters to steal!`,
      };
    }

    // Filter out protected characters
    const eligible = marriages.filter(
      (m) =>
        !isCharacterLocked(db, guildId, m.character_id, now).locked &&
        !isCharacterBusy(db, guildId, m.character_id, now),
    );
    if (!eligible.length) {
      return {
        success: false,
        message: `All of <@${targetUserId}>'s characters are currently protected from theft!`,
      };
    }

    const draw = random();
    if (!Number.isFinite(draw) || draw < 0 || draw >= 1)
      throw new Error("Invalid random value");
    let chosen = eligible[Math.floor(draw * eligible.length)];
    const attack = {
      guildId,
      attackerId,
      channelId,
      sourceKey,
      now,
      random,
      attackName: "Pickpocket's Hook",
    };
    const retaliation = interceptWithSwitch(db, attack, targetUserId);
    if (retaliation)
      return {
        blocked: true,
        blockedBy: "dead_mans_switch",
        retaliation,
        message: "Dead Man’s Switch blocked the theft. " + retaliation.message,
      };
    if (
      resolveSoulmateNegation(db, {
        sourceKey,
        guildId,
        ownerId: targetUserId,
        now,
        random,
      }).triggered
    )
      return {
        blocked: true,
        blockedBy: "negation",
        message:
          "Soulmate Negation blocked the Hook. Ownership and defenses remain unchanged.",
      };
    const mirrorShield = getUsableInventory(
      db,
      guildId,
      targetUserId,
      now,
    ).find((item) => item.item_id === "mirror_shield");
    if (mirrorShield) {
      const payment = withOwnershipOperationClock(db, now, () =>
        spendAffectionItemChargeInTransaction(db, {
          sourceKey,
          guildId,
          userId: targetUserId,
          inventoryId: mirrorShield.id,
          now,
          random,
        }),
      );
      return {
        blocked: true,
        blockedBy: "mirror_shield",
        message: mirrorShieldResult(
          "Pickpocket's Hook",
          targetUserId,
          payment.conserved,
        ),
      };
    }
    chosen = legacyCrownTarget(db, guildId, chosen, targetUserId, now);
    const outcome = applyOwnershipLoss(
      db,
      attack,
      {
        characterId: chosen.character_id,
        marriageId: chosen.marriageId,
        ownerId: targetUserId,
      },
      attackerId,
    );
    scoreWeeklyLoss(db, guildId, attackerId, sourceKey, now);
    scoreWeeklyGain(
      db,
      guildId,
      outcome.recipientId,
      chosen.character_id,
      sourceKey,
      now,
    );

    // Apply 24h theft lock
    addCharacterLock(
      db,
      guildId,
      chosen.character_id,
      "theft_cooldown",
      now + getItemRules(db, guildId, "pickpockets_hook").protectionMs,
    );

    return {
      success: true,
      character: chosen,
      ...outcome,
      message: outcome.inherited
        ? `${chosen.name_full} passed to <@${outcome.recipientId}> through Inheritance.`
        : `🪝 <@${attackerId}> pickpocketed **${chosen.name_full}** from <@${targetUserId}>!`,
    };
  },
};
