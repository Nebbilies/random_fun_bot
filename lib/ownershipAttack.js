import {
  scoreWeeklyGain,
  scoreWeeklyLoss,
} from "../features/weeklyEvents/weeklyEvents.js";
import {
  applyOwnershipLoss,
  resolveTransferDefense,
} from "./ownershipItemEffects.js";
import { interceptWithSwitch } from "./ownershipItemEffects.js";

export function settleOwnershipAttack(
  db,
  action,
  context,
  target,
  recipient,
  {
    complete = context.finish,
    attack = context.attack,
    lossContext = context.attack,
    afterTransfer = undefined,
  },
) {
  const { pay, finish } = context;
  const { guildId, attackerId: actorId, now } = attack;
  const retaliation = interceptWithSwitch(db, attack, target.ownerId);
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
  const result = applyOwnershipLoss(db, lossContext, defense.target, recipient);
  afterTransfer?.(defense.target);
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
