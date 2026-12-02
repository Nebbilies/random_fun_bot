import {
  claimCooldownEnd,
  claimPeriod,
} from "../features/rolls/rollAllowanceService.js";
import { recordClaimUsage } from "../features/rolls/rollAllowanceRepository.js";
import {
  scoreWeeklyGain,
  scoreWeeklyLoss,
} from "../features/weeklyEvents/weeklyEvents.js";
import { getSoulmateState } from "./characterAffection.js";
import { hasVaultSessions } from "./vaultSessions.js";
import { getItemDefinition } from "./itemRoster.js";
import { getItemRules } from "./itemRuntimeConfig.js";
import { randomIndex } from "./itemActionConfig.js";
import { addCharacterLock, isCharacterLocked } from "./itemStorage.js";
import { isOwnershipOffer, prepareOwnershipOffer } from "./ownershipOffers.js";
import { ownershipInteractionItems } from "./items/ownershipInteractions.js";
import {
  enqueueOwnershipAnnouncement,
  inheritanceCard,
} from "./ownershipAnnouncements.js";
import { escapeMarkdown } from "discord.js";
import {
  busy,
  divorce,
  eligible,
  fail,
  owned,
  transfer,
} from "./itemActionOwnership.js";
import {
  applyOwnershipLoss,
  deadMansSwitchStages,
  interceptWithSwitch,
  ownedItemCharacter,
  replaceOwnershipEffect,
  resolveTransferDefense,
} from "./ownershipItemEffects.js";

export const ownershipInteractionKinds = new Set(
  ownershipInteractionItems.map(({ id }) => id),
);

/** Called by itemActions with the source hold and action transaction already open. */
export function activateOwnershipInteraction(
  db,
  action,
  { attack, rules, pay, finish },
) {
  const { guildId, attackerId: actorId, now, random, isMember } = attack;
  const s = action.selections;
  const otherPlayer = (id) =>
    /^\d+$/.test(id ?? "") && id !== actorId && isMember(id);
  if (isOwnershipOffer(action.kind)) {
    const own = eligible(db, guildId, owned(db, guildId, s.own), now);
    const target =
      action.kind === "bounty_board"
        ? owned(db, guildId, s.targets?.[0])
        : null;
    if (own.ownerId !== actorId || (target && !otherPlayer(target.ownerId)))
      fail(
        "Choose an eligible reward and a target owned by another player. No cost.",
      );
    const refusal = prepareOwnershipOffer(
      db,
      action,
      ownedItemCharacter(db, guildId, own.characterId),
      target,
      now,
    );
    if (refusal) fail(refusal);
    return { status: "offer_posting" };
  }
  if (
    ["inheritance", "wedding_crasher", "dead_mans_switch"].includes(action.kind)
  ) {
    let effect = {};
    let expiresAt = null;
    if (action.kind === "inheritance") {
      if (!hasVaultSessions(db))
        fail("Inheritance requires durable vault support. No cost.");
      const target = owned(db, guildId, s.own);
      if (target.ownerId !== actorId || !otherPlayer(s.recipientId))
        fail("Choose your character and a different player. No cost.");
      effect = {
        ...ownedItemCharacter(db, guildId, target.characterId),
        recipientId: s.recipientId,
      };
    } else if (action.kind === "dead_mans_switch") {
      effect = { durationMs: rules.switchDurationMs };
      expiresAt = now + effect.durationMs;
    }
    replaceOwnershipEffect(
      db,
      guildId,
      actorId,
      action.kind,
      effect,
      expiresAt,
    );
    pay();
    return finish({
      expiresAt,
      message: `${getItemDefinition(action.kind).name} is armed.${expiresAt ? ` Expires <t:${Math.floor(expiresAt / 1000)}:R>.` : ""}`,
    });
  }
  if (action.kind === "soulmates_sacrifice") {
    const own = eligible(db, guildId, owned(db, guildId, s.own), now);
    const soulmate = ownedItemCharacter(
      db,
      guildId,
      getSoulmateState(db, guildId, actorId).characterId ?? "",
    );
    if (
      own.ownerId !== actorId ||
      soulmate?.ownerId !== actorId ||
      own.characterId === soulmate.characterId ||
      busy(db, guildId, soulmate.characterId, now)
    )
      fail(
        "Choose a different eligible character and an available current soulmate. No cost.",
      );
    const { durationMs } = rules.sacrificeSoulbindBands.find(
      ({ throughRank }) => throughRank === null || own.rank <= throughRank,
    );
    const lock = isCharacterLocked(db, guildId, soulmate.characterId, now);
    const expiresAt = now + durationMs;
    if (
      lock.permanent ||
      (lock.lockType === "soulbind" && lock.expiresAt >= expiresAt)
    )
      fail("This would not extend your soulmate's protection. No cost.");
    if (
      s.sacrificePreview &&
      (s.sacrificePreview.soulmateId !== soulmate.characterId ||
        s.sacrificePreview.durationMs !== durationMs)
    )
      fail("The soulmate or expected duration changed. No cost.");
    divorce(db, guildId, own);
    addCharacterLock(db, guildId, soulmate.characterId, "soulbind", expiresAt);
    pay();
    return finish({
      expiresAt,
      message: `**${own.name}** was sacrificed. **${soulmate.name}** is soulbound until <t:${Math.floor(expiresAt / 1000)}:F>.`,
    });
  }
  if (["rivals_wager", "rescue_contract"].includes(action.kind)) {
    const wager = action.kind === "rivals_wager";
    const target = eligible(
      db,
      guildId,
      owned(db, guildId, s.targets?.[0]),
      now,
      true,
    );
    if (!otherPlayer(target.ownerId))
      fail("Choose another player's character. No cost.");
    let recipient = actorId;
    let complete = finish;
    if (wager) {
      const own = eligible(db, guildId, owned(db, guildId, s.own), now);
      if (
        own.ownerId !== actorId ||
        target.rank < Math.ceil(own.rank * rules.wagerMinRankMultiplier) ||
        (rules.wagerMaxRankMultiplier &&
          target.rank > Math.floor(own.rank * rules.wagerMaxRankMultiplier))
      )
        fail(
          "The original stakes are outside the permitted rank range. No cost.",
        );
      complete = (outcome, winnerId = actorId) => {
        const reveal = outcome.retaliation
          ? deadMansSwitchStages(attack, target.ownerId, outcome.retaliation)
          : [
              outcome.blocked
                ? { title: "Wager blocked!", message: outcome.message }
                : { title: `<@${winnerId}> wins the wager!` },
              ...(outcome.inherited
                ? [inheritanceCard(outcome.target, outcome.recipientId)]
                : []),
            ];
        const announcementId = enqueueOwnershipAnnouncement(
          db,
          `wager:${action.id}`,
          attack,
          [
            {
              title: "Rival's Wager!",
              message: `<@${actorId}> challenged <@${target.ownerId}>. The coin is in the air…`,
              cards: [
                {
                  character: own,
                  footer: `<@${actorId}> wagered **${escapeMarkdown(own.name)}**!`,
                },
                {
                  character: target,
                  footer: `**${escapeMarkdown(target.name)}** is on the line for <@${target.ownerId}>!`,
                },
              ],
            },
            ...reveal,
          ],
        );
        return finish({ ...outcome, announcementId });
      };
      if (randomIndex(2, random) === 1) {
        transfer(db, guildId, own, target.ownerId, now, action.id);
        pay();
        return complete(
          {
            target: own,
            recipientId: target.ownerId,
            message: `<@${target.ownerId}> won the wager and received **${own.name}**.`,
          },
          target.ownerId,
        );
      }
    } else {
      recipient = s.recipientId;
      if (!otherPlayer(recipient) || recipient === target.ownerId)
        fail("Choose a distinct third player. No cost.");
    }
    const retaliation = interceptWithSwitch(
      db,
      { ...attack, stageSwitchWithWager: wager },
      target.ownerId,
    );
    if (retaliation) {
      pay();
      return complete({
        blocked: true,
        blockedBy: "dead_mans_switch",
        retaliation,
        announcementId: retaliation.announcementId,
        message: `Dead Man’s Switch blocked the action. ${retaliation.message}`,
      });
    }
    const defense = resolveTransferDefense(db, attack, target);
    pay();
    if (defense.shieldMessage)
      return finish({
        blocked: true,
        blockedBy: "mirror_shield",
        message: defense.shieldMessage,
      });
    if (defense.blockedBy)
      return complete({
        blocked: true,
        message: `${defense.blockedBy} blocked the action.`,
      });
    const result = applyOwnershipLoss(
      db,
      { ...attack, stageInheritanceWithWager: wager },
      defense.target,
      recipient,
    );
    if (!wager)
      addCharacterLock(
        db,
        guildId,
        defense.target.characterId,
        "theft_cooldown",
        now + getItemRules(db, guildId, "master_key").protectionMs,
      );
    scoreWeeklyLoss(db, guildId, actorId, action.id, now);
    scoreWeeklyGain(
      db,
      guildId,
      result.recipientId,
      defense.target.characterId,
      action.id,
      now,
    );
    return complete({
      ...result,
      target: defense.target,
      message: `**${defense.target.name}** went to <@${result.recipientId}>${result.inherited ? " through Inheritance" : ""}.`,
    });
  }
  if (action.kind === "broken_hourglass") {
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
  }
  throw new Error("Unknown ownership interaction item");
}
