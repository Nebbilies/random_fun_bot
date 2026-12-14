import {
  activeEffect,
  consumeEffect,
} from "../../lib/ownershipEffectStorage.js";
import {
  enqueueOwnershipAnnouncement,
  retaliationReveal,
} from "../../lib/ownershipAnnouncements.js";
import {
  applyOwnershipLoss,
  interceptWithSwitch,
  retaliateOwnershipItem,
} from "../../lib/ownershipItemEffects.js";
import { crashWeddingClaim } from "../../lib/items/weddingCrasher.js";
import { transaction } from "../../lib/catalogDb.js";
import { getGameConfig } from "../../lib/gameConfig.js";
import { withOwnershipOperationClock } from "../../lib/characterOwnershipHistory.js";
import {
  hasAffection,
  getAffectionBenefits,
  completeAppearanceInTransaction,
  cancelAppearanceInTransaction,
  earnReclaimInTransaction,
  earnRollerReclaimInTransaction,
} from "../../lib/characterAffection.js";
import { resolveAffectionDecisionInTransaction } from "../../lib/affectionPerks.js";
import { getResolvedItemDefinitions } from "../../lib/itemRoster.js";
import { loadValidatedRollAffection } from "../../lib/affectionRollCapture.js";
import { isCharacterReserved } from "../../lib/characterAvailability.js";
import {
  divorceCharacter,
  getMarriage,
  marryCharacter,
} from "../../lib/characterMarriage.js";
import {
  getActiveBuffs,
  consumeBuffRoll,
  getUsableInventory,
} from "../../lib/itemStorage.js";
import { spendAffectionItemChargeInTransaction } from "../../lib/affectionItemUse.js";
import { flushAffectionRewardsInTransaction } from "../../lib/affectionRewards.js";
import { characterSnapshotFromState } from "../../lib/characterSnapshot.js";
import {
  getMysterySession,
  finishMystery,
} from "../../lib/mysterySessionState.js";
import {
  getClaimAvailability,
  claimPeriod,
  claimCooldownEnd,
  buffRules,
} from "./rollAllowanceService.js";
import { recordClaimUsage } from "./rollAllowanceRepository.js";
import { hasRollDelivery } from "./rollDeliveryCapture.js";
import { findWishMatchers } from "../../lib/characterWishlist.js";
import {
  advanceWeeklyContest,
  weeklyPrize,
  scoreWeekly,
  scoreWeeklyGain,
  scoreWeeklyLoss,
  tryWeeklyClaimReset,
} from "../weeklyEvents/weeklyEvents.js";
import { loadRollCharacterSnapshot } from "./rollSnapshot.js";
import {
  readPendingPublication,
  cancelRollPublication,
  publishPendingRoll,
  readRollSession,
  failActiveRoll,
  readRoll,
  closeEscapeRoll,
  rollCharacterExists,
  readRollSchemaVersion,
  readMysteryClaimState,
  closeCharacterRolls,
  initializeDoubleDateClaims,
  insertClaimNotice,
  readOrdinaryRoller,
  writeEscapeWhistleState,
} from "./rollLifecycleRepository.js";

const REPORT_LIFETIME = 3_600_000;

function validId(id) {
  return typeof id === "string" && /^\d+$/.test(id);
}

function validNow(now) {
  return Number.isSafeInteger(now) && now >= 0;
}

export function publishRoll(
  db,
  rollId,
  messageId,
  now = Date.now(),
  random = Math.random,
  finalizedAt = now,
) {
  if (!Number.isSafeInteger(rollId) || !validId(messageId) || !validNow(now))
    throw new Error("Invalid roll publication");
  return transaction(db, () => {
    const roll = readPendingPublication(db, rollId);
    if (!roll) return false;
    loadRollCharacterSnapshot(db, rollId);
    const capturedAffection = loadValidatedRollAffection(db, rollId);
    const windows = roll.rulesJson
      ? JSON.parse(roll.rulesJson)
      : getGameConfig(db, roll.guildId).windows;
    if (
      isCharacterReserved(db, roll.guildId, roll.characterId) ||
      (roll.escapeMarriageId && !originalMarriageExists(db, roll))
    ) {
      cancelRollPublication(db, rollId, messageId, now);
      if (windows.affectionSourceKey && hasAffection(db))
        cancelAppearanceInTransaction(db, windows.affectionSourceKey, now);
      return false;
    }
    const published = publishPendingRoll(
      db,
      rollId,
      messageId,
      windows.ownAppearance ? "closed" : "open",
      now,
      roll.escapeMarriageId ? now + windows.escapeProtectionMs : null,
      now +
        (roll.escapeMarriageId
          ? windows.escapeProtectionMs + windows.escapeClaimMs
          : windows.claimMs),
    );
    if (published && roll.escapeMarriageId)
      writeEscapeWhistleState(db, rollId, "pending");
    if (published && capturedAffection)
      completeAppearanceInTransaction(db, {
        sourceKey: capturedAffection.sourceKey,
        now,
        rewardRoster: getResolvedItemDefinitions(db, roll.guildId),
      });
    if (
      published &&
      advanceWeeklyContest(db, roll.guildId, finalizedAt)?.theme === "wishes" &&
      findWishMatchers(db, roll).length
    ) {
      const roller = db
        .prepare("SELECT roller_id FROM roll_delivery WHERE roll_id=?")
        .get(rollId);
      if (roller)
        scoreWeekly(db, {
          guildId: roll.guildId,
          userId: roller.roller_id,
          theme: "wishes",
          key: `roll:${rollId}`,
          now: finalizedAt,
        });
    }
    if (published && roll.escapeOwnerId) {
      const prize = weeklyPrize(
        db,
        roll.guildId,
        roll.escapeOwnerId,
        "reclaims",
        finalizedAt,
      );
      if (prize && random() < prize.reclaimChance) {
        const outcome = claimRollInTransaction(db, {
          guildId: roll.guildId,
          channelId: roll.channelId,
          messageId,
          userId: roll.escapeOwnerId,
          now: finalizedAt,
          random,
        });
        if (outcome.status === "reclaimed")
          db.prepare(
            "UPDATE character_rolls SET rules_json=json_set(rules_json,'$.weeklyReclaimPending',1) WHERE id=?",
          ).run(rollId);
      }
    }
    return published;
  });
}

export function failRoll(db, rollId) {
  if (!Number.isSafeInteger(rollId)) throw new Error("Invalid roll");
  return transaction(db, () => {
    const roll = readRollSession(db, rollId);
    const failed = failActiveRoll(db, rollId, Date.now());
    if (failed && roll?.sessionId)
      finishMystery(db, roll.sessionId, "failed", Date.now());
    return failed;
  });
}

export function getRoll(db, guildId, channelId, messageId) {
  if (![guildId, channelId, messageId].every(validId)) return null;
  return readRoll(db, guildId, channelId, messageId);
}

function originalMarriageExists(db, roll) {
  const marriage = getMarriage(db, roll.guildId, roll.characterId);
  return (
    marriage?.id === roll.escapeMarriageId &&
    marriage?.ownerId === roll.escapeOwnerId
  );
}

function closeEscape(db, roll, outcome, now, winnerId = null) {
  closeEscapeRoll(db, roll.id, outcome, now, winnerId);
}

function reclaimEscapeInTransaction(db, roll, now, random = Math.random) {
  const { guildId, channelId, escapeOwnerId: userId } = roll;
  const captured = hasAffection(db)
    ? loadValidatedRollAffection(db, roll.id)
    : null;
  if (
    captured?.terms.soulmateReclaimVersion === 1 &&
    (captured.context.state !== "completed" ||
      captured.request.user_id === userId ||
      captured.outcome.ownAppearance !== false)
  ) {
    throw new Error("Invalid completed roller reclaim origin");
  }
  closeEscape(db, roll, "reclaimed", now, userId);
  scoreWeekly(db, {
    guildId,
    userId,
    theme: "reclaims",
    key: `escape:${roll.id}`,
    now,
  });
  closeCharacterRolls(db, guildId, roll.characterId);
  const affection = hasAffection(db)
    ? earnReclaimInTransaction(db, {
        sourceKey: `reclaim:${guildId}:${roll.commandMessageId ?? roll.id}`,
        guildId,
        channelId,
        userId,
        characterId: roll.characterId,
        now,
        random,
        rewardRoster: getResolvedItemDefinitions(db, guildId),
      })
    : null;
  if (affection && captured?.terms.soulmateReclaimVersion === 1)
    affection.awards.push(
      ...earnRollerReclaimInTransaction(db, {
        sourceKey: `reclaim:${guildId}:${roll.commandMessageId}`,
        guildId,
        channelId,
        userId: captured.request.user_id,
        now,
        random,
        rewardRoster: getResolvedItemDefinitions(db, guildId),
      }).awards,
    );
  return {
    status: "reclaimed",
    characterName: roll.characterName,
    characterId: roll.characterId,
    affection,
  };
}

export function flushReclaimRewardsInTransaction(
  db,
  { guildId, ownerId, affection, now },
) {
  const recipients = new Set([
    ownerId,
    ...(affection?.awards ?? []).map((award) => award.userId),
  ]);
  return [...recipients].flatMap((userId) =>
    flushAffectionRewardsInTransaction(db, { guildId, userId, now }),
  );
}

function applyWhistleInTransaction(db, roll, now, latestAcquisition) {
  const { guildId, escapeOwnerId: ownerId } = roll;
  if (isCharacterReserved(db, guildId, roll.characterId)) return null;
  const whistle = getUsableInventory(db, guildId, ownerId, now).find(
    (item) =>
      item.item_id === "golden_whistle" &&
      Date.parse(item.acquired_at) <= latestAcquisition,
  );
  if (!whistle) return null;
  const chance = hasAffection(db)
    ? getAffectionBenefits(db, guildId, ownerId).perks.item_conservation
    : 0;
  const result = reclaimEscapeInTransaction(db, roll, now);
  const paid = spendAffectionItemChargeInTransaction(db, {
    sourceKey: `whistle:${guildId}:${roll.commandMessageId ?? roll.id}`,
    guildId,
    userId: ownerId,
    inventoryId: whistle.id,
    chance,
    now,
  });
  const rewards = flushReclaimRewardsInTransaction(db, {
    guildId,
    ownerId,
    affection: result.affection,
    now,
  });
  return {
    left: paid.remainingCharges,
    conserved: paid.conserved,
    rewards: rewards.map(({ vaultId, channelId }) => ({ vaultId, channelId })),
  };
}

// Previously published escapes retain the original recovery-time Whistle check.
export function recoverLegacyEscapeWhistle(
  db,
  guildId,
  channelId,
  messageId,
  now,
) {
  return transaction(db, () => {
    const roll = getRoll(db, guildId, channelId, messageId);
    if (
      !roll?.escapeOwnerId ||
      roll.state !== "open" ||
      JSON.parse(roll.rulesJson)?.goldenWhistle !== undefined
    )
      return;
    settleEscape(db, roll, now);
    if (getRoll(db, guildId, channelId, messageId).state !== "open") return;
    const notice = applyWhistleInTransaction(db, roll, now, Infinity);
    if (notice) writeEscapeWhistleState(db, roll.id, "checked", notice);
  });
}

function settleEscape(db, roll, now) {
  if (!roll?.escapeMarriageId || roll.state !== "open") return;
  if (
    !originalMarriageExists(db, roll) ||
    !rollCharacterExists(db, roll.characterId)
  ) {
    closeEscape(db, roll, "canceled", now);
  } else if (now >= roll.expiresAt) {
    closeEscape(db, roll, "expired", now);
  } else if (
    now >= roll.protectedUntil &&
    JSON.parse(roll.rulesJson)?.goldenWhistle === "pending"
  ) {
    const notice = applyWhistleInTransaction(
      db,
      roll,
      now,
      roll.protectedUntil,
    );
    writeEscapeWhistleState(db, roll.id, "checked", notice);
  }
}

export function refreshEscapeRoll(
  db,
  guildId,
  channelId,
  messageId,
  now = Date.now(),
) {
  if (!validNow(now)) throw new Error("Invalid escape time");
  return transaction(db, () => {
    const roll = getRoll(db, guildId, channelId, messageId);
    if (roll) loadRollCharacterSnapshot(db, roll.id);
    settleEscape(db, roll, now);
    return getRoll(db, guildId, channelId, messageId);
  });
}

export function claimRoll(db, request) {
  return transaction(db, () => claimRollInTransaction(db, request));
}

// Caller must already hold the write transaction (passive publication effects).
export function claimRollInTransaction(
  db,
  {
    guildId,
    channelId,
    messageId,
    userId,
    now = Date.now(),
    random = Math.random,
    isMember = undefined,
  },
) {
  if (![guildId, channelId, messageId, userId].every(validId) || !validNow(now))
    throw new Error("Invalid claim");
  return (() => {
    const roll = getRoll(db, guildId, channelId, messageId);
    if (!roll) return { status: "unknown" };
    if (roll.state !== "open") return { status: "closed" };
    loadRollCharacterSnapshot(db, roll.id);
    if (
      readRollSchemaVersion(db) === 12 &&
      (!Number.isSafeInteger(roll.publishedAt) ||
        !Number.isSafeInteger(roll.expiresAt) ||
        roll.expiresAt <= roll.publishedAt)
    )
      throw new Error("Invalid durable claim deadline");
    if (isCharacterReserved(db, guildId, roll.characterId))
      return { status: "closed" };
    if (roll.escapeMarriageId) {
      settleEscape(db, roll, now);
      if (getRoll(db, guildId, channelId, messageId).state !== "open") {
        return { status: now >= roll.expiresAt ? "expired" : "closed" };
      }
      if (userId === roll.escapeOwnerId) {
        return reclaimEscapeInTransaction(db, roll, now, random);
      }
      if (now < roll.protectedUntil) return { status: "protected" };
    }
    if (now >= roll.expiresAt) return { status: "expired" };
    if (roll.mysterySessionId) {
      const session = readMysteryClaimState(db, roll.mysterySessionId, guildId);
      if (session?.state !== "claim_open") return { status: "closed" };
      const mystery = getMysterySession(db, roll.mysterySessionId);
      characterSnapshotFromState(
        JSON.parse(mystery.stateJson || "null"),
        mystery.characterId,
        mystery.rankSnapshot,
      );
      if (mystery.characterId !== roll.characterId)
        throw new Error("Mystery origin roll identity mismatch");
      if (!roll.exclusiveUserId || roll.exclusiveUserId !== userId)
        return { status: "protected" };
    }
    if (!roll.escapeMarriageId && getMarriage(db, guildId, roll.characterId)) {
      closeCharacterRolls(db, guildId, roll.characterId);
      if (roll.mysterySessionId)
        finishMystery(db, roll.mysterySessionId, "unavailable", now);
      return { status: "closed" };
    }
    const terms = JSON.parse(roll.rulesJson ?? "{}");
    const receipt = terms.weddingCrasher?.[userId];
    if (receipt) return { ...receipt, replayed: true };
    const period = claimPeriod(db, guildId, now);
    const claimBuffs = getActiveBuffs(db, guildId, userId, now);
    const crownBuff = claimBuffs.find(
      (b) => b.buff_id === "crown_of_the_sovereign",
    );
    const doubleDateBuff = claimBuffs.find((b) => b.buff_id === "double_date");
    const tokenBuff = claimBuffs.find(
      (b) => b.buff_id === "pinata_claim_token",
    );
    const ringBuff = claimBuffs.find((b) => b.buff_id === "engagement_ring");
    const cooldownEnd = claimCooldownEnd(db, guildId, userId, now, ringBuff);
    if (!getClaimAvailability(db, guildId, userId, now).canClaim)
      return { status: "exhausted", resetAt: cooldownEnd, rollId: roll.id };
    const normalSelected = !doubleDateBuff && cooldownEnd === null;
    const ringNeeded =
      normalSelected &&
      Boolean(ringBuff) &&
      claimCooldownEnd(db, guildId, userId, now, false) !== null;
    const spendClaim = (weeklyReset) => {
      if (doubleDateBuff) {
        // Pre-hotfix timed buffs had no counter. Give a retained legacy buff its
        // bounded entitlement on the first successful claim, never on inspection.
        if (doubleDateBuff.remaining_rolls === null) {
          initializeDoubleDateClaims(
            db,
            doubleDateBuff.id,
            buffRules(doubleDateBuff).freeClaims ?? 2,
          );
        }
        consumeBuffRoll(db, doubleDateBuff.id);
      } else if (normalSelected) {
        recordClaimUsage(db, guildId, userId, period, now);
        if (
          weeklyReset &&
          tryWeeklyClaimReset(db, guildId, userId, period, now, random)
        ) {
          db.prepare(
            "DELETE FROM claim_allowances WHERE guild_id=? AND user_id=? AND period=?",
          ).run(guildId, userId, period);
          db.prepare(
            "DELETE FROM claim_events WHERE guild_id=? AND user_id=?",
          ).run(guildId, userId);
        }
        // The ring only pays for a claim it actually shortened.
        if (ringNeeded) consumeBuffRoll(db, ringBuff.id);
      } else if (crownBuff) {
        consumeBuffRoll(db, crownBuff.id);
      } else if (tokenBuff) {
        consumeBuffRoll(db, tokenBuff.id);
      }
    };
    const outcome = crashWeddingClaim(
      db,
      roll,
      terms,
      {
        guildId,
        channelId,
        userId,
        now,
        random,
        isMember,
        spendClaim,
        readRoller: () =>
          hasRollDelivery(db) ? readOrdinaryRoller(db, roll.id) : null,
      },
      {
        activeEffect,
        consumeEffect,
        enqueueOwnershipAnnouncement,
        retaliationReveal,
        retaliateOwnershipItem,
      },
    );
    if (outcome) {
      terms.weddingCrasher = { ...terms.weddingCrasher, [userId]: outcome };
      db.prepare("UPDATE character_rolls SET rules_json=? WHERE id=?").run(
        JSON.stringify(terms),
        roll.id,
      );
      return outcome;
    }
    const forcedAttack =
      roll.escapeMarriageId && terms.forcedEscapeAttackerId
        ? {
            guildId,
            channelId,
            attackerId: terms.forcedEscapeAttackerId,
            attackName: "Siren's Call",
            sourceKey: `escape:${roll.id}`,
            now,
            random,
            isMember,
          }
        : null;
    if (forcedAttack) {
      const retaliation = interceptWithSwitch(
        db,
        forcedAttack,
        roll.escapeOwnerId,
      );
      if (retaliation) {
        closeEscape(db, roll, "canceled", now);
        return {
          status: "escape_blocked",
          announcementId: retaliation.announcementId,
        };
      }
    }
    const claimConserved =
      hasAffection(db) &&
      resolveAffectionDecisionInTransaction(db, {
        sourceKey: `marriage:${guildId}:${roll.commandMessageId ?? roll.id}`,
        guildId,
        userId,
        effect: "claim_conservation",
        chance: getAffectionBenefits(db, guildId, userId).perks
          .claim_conservation,
        now,
        random,
      }).triggered;
    let inheritedEscape = null;
    if (forcedAttack) {
      inheritedEscape = applyOwnershipLoss(
        db,
        {
          ...forcedAttack,
          onlyIfInherited: true,
        },
        {
          characterId: roll.characterId,
          marriageId: roll.escapeMarriageId,
          ownerId: roll.escapeOwnerId,
        },
        userId,
      );
    }
    let result;
    if (inheritedEscape) result = { status: "married" };
    else {
      if (
        roll.escapeMarriageId &&
        !withOwnershipOperationClock(db, now, () =>
          divorceCharacter(
            db,
            guildId,
            roll.characterId,
            roll.escapeOwnerId,
            roll.escapeMarriageId,
            now,
          ),
        )
      )
        throw new Error("Escape marriage changed during transfer");
      result = marryCharacter(db, guildId, roll.characterId, userId);
    }
    if (result.status !== "married") {
      if (roll.escapeMarriageId)
        throw new Error("Escape marriage transfer failed");
      if (
        result.status === "already_owned" ||
        result.status === "already_yours"
      ) {
        closeCharacterRolls(db, guildId, roll.characterId);
        if (roll.mysterySessionId)
          finishMystery(db, roll.mysterySessionId, "unavailable", now);
      }
      return { status: "closed" };
    }
    scoreWeeklyGain(
      db,
      guildId,
      inheritedEscape?.recipientId ?? userId,
      roll.characterId,
      `roll:${roll.id}`,
      now,
    );
    if (roll.escapeMarriageId)
      scoreWeeklyLoss(db, guildId, userId, `escape:${roll.id}`, now);
    if (!claimConserved) spendClaim(true);
    if (roll.escapeMarriageId)
      closeEscape(
        db,
        roll,
        "married",
        now,
        inheritedEscape?.recipientId ?? userId,
      );
    closeCharacterRolls(db, guildId, roll.characterId);
    if (roll.mysterySessionId)
      finishMystery(db, roll.mysterySessionId, "claimed", now);
    return {
      status: "married",
      characterName: roll.characterName,
      characterId: roll.characterId,
      ...(inheritedEscape?.inherited
        ? { inherited: true, recipientId: inheritedEscape.recipientId }
        : {}),
      ...(claimConserved ? { claimConserved: true } : {}),
    };
  })();
}

export function markClaimNotice(db, rollId, userId) {
  if (!Number.isSafeInteger(rollId) || !validId(userId))
    throw new Error("Invalid claim notice");
  return insertClaimNotice(db, rollId, userId);
}

export function getReportableRoll(
  db,
  guildId,
  channelId,
  messageId,
  now = Date.now(),
) {
  const roll = getRoll(db, guildId, channelId, messageId);
  const lifetime = roll?.rulesJson
    ? (JSON.parse(roll.rulesJson).reportMs ?? REPORT_LIFETIME)
    : REPORT_LIFETIME;
  return roll?.publishedAt != null && now < roll.publishedAt + lifetime
    ? roll
    : null;
}
