import { escapeMarkdown } from "discord.js";

export const rivalsWager = {
  id: "rivals_wager",
  name: "Rival's Wager",
  tier: "rare",
  type: "item_action",
  maxCharges: 1,
  description:
    "Stake one character against another owner's character. A coin flip transfers the losing stake to the winner.",
  describeOwnership(rules) {
    return `${this.description} The original target's rank must be at least **${rules.wagerMinRankMultiplier}×** your stake's rank${rules.wagerMaxRankMultiplier ? ` and no more than **${rules.wagerMaxRankMultiplier}×**` : ", with no upper limit"}.`;
  },
  confirmation() {
    return { targets: 1 };
  },
  activate(db, action, context) {
    const {
      deadMansSwitchStages,
      randomIndex,
      eligible,
      fail,
      owned,
      transfer,
      enqueueOwnershipAnnouncement,
      inheritanceCard,
      settleOwnershipAttack,
    } = context.operations;
    const { attack, otherPlayer, rules, pay, finish } = context;
    const { guildId, attackerId: actorId, now, random } = attack;
    const s = action.selections;
    const target = eligible(
      db,
      guildId,
      owned(db, guildId, action.selections.targets?.[0]),
      now,
      true,
    );
    if (!otherPlayer(target.ownerId))
      fail("Choose another player's character. No cost.");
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
    const complete = (outcome, winnerId = actorId) => {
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
    return settleOwnershipAttack(db, action, context, target, actorId, {
      complete,
      attack: { ...attack, stageSwitchWithWager: true },
      lossContext: { ...attack, stageInheritanceWithWager: true },
    });
  },
};
