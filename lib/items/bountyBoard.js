import { formatDuration } from "../itemDuration.js";
export const bountyBoard = {
  id: "bounty_board",
  name: "Bounty Board",
  tier: "epic",
  type: "item_action",
  maxCharges: 1,
  description:
    "Choose one bounty character and offer another character as a reward to whoever acquires and delivers your bounty.",
  describeOwnership(rules) {
    return `${this.description} The bounty lasts **${formatDuration(rules.bountyDurationMs)}** after posting.`;
  },
  confirmation() {
    return { targets: 1 };
  },
  activate(db, action, { attack, otherPlayer, operations }) {
    const {
      fail,
      owned,
      eligible,
      prepareOwnershipOffer,
      ownedItemCharacter,
      currentSeasonRows,
    } = operations;
    const { guildId, attackerId: actorId, now } = attack;
    const own = eligible(
      db,
      guildId,
      owned(db, guildId, action.selections.own),
      now,
    );
    const target = owned(db, guildId, action.selections.targets?.[0]);
    if (own.ownerId !== actorId || !otherPlayer(target.ownerId))
      fail(
        "Choose an eligible reward and a target owned by another player. No cost.",
      );
    const channelId =
      action.selections._ownershipRules.bountyAnnouncementChannel;
    if (!channelId)
      fail("Set a Bounty Board announcement channel first. No cost.");
    if (
      db
        .prepare(
          `SELECT 1 FROM ${currentSeasonRows(db, "item_actions")}
      WHERE guild_id=? AND kind='bounty_board'
      AND (state='offer_posting' OR (state='bounty_open' AND deadline_at>?))
      AND (actor_id=? OR json_extract(selections_json,'$._offer.target.characterId')=?)`,
        )
        .get(guildId, now, actorId, target.characterId)
    )
      fail("This sponsor or target already has an open bounty. No cost.");
    return prepareOwnershipOffer(
      db,
      action,
      ownedItemCharacter(db, guildId, own.characterId),
      target,
      channelId,
      now,
    );
  },

  postingTerms(rules) {
    return { state: "bounty_open", durationMs: rules.bountyDurationMs };
  },
  actOnOffer(
    db,
    action,
    { offer, own, seller, guildId, userId, verb, now, isMember },
    operations,
  ) {
    const { ownedItemCharacter, eligibleStake, swap, finishOffer, invalid } =
      operations;
    if (
      action.state === "bounty_open" &&
      verb === "deliver" &&
      !seller &&
      userId !== offer.target.ownerId
    ) {
      const target = ownedItemCharacter(db, guildId, offer.target.characterId);
      if (
        isMember(userId) === false ||
        isMember(action.actor_id) === false ||
        target?.ownerId !== userId ||
        Date.parse(target.marriedAt) <= offer.postedAt ||
        !eligibleStake(db, guildId, target, now)
      )
        return invalid(
          "You must acquire the eligible target after the bounty was posted.",
        );
      swap(db, guildId, own, target, now);
      return finishOffer(
        db,
        action,
        "resolved",
        `<@${userId}> delivered **${target.name}** and received **${own.name}**.`,
        { recipientId: userId, delivered: target },
      );
    }
    return invalid();
  },

  presentBoard(action, { boundedName, posting }) {
    const { state, result, actor_id: actorId } = action;
    const { own, target } = action.selections._offer;
    const listed = `**${boundedName(own.name)}**`;
    const terminal = state === "expired" || state === "canceled";
    const title =
      state === "resolved"
        ? "Bounty fulfilled!"
        : terminal
          ? `Bounty ${state}`
          : posting
            ? this.name
            : "Bounty posted!";
    const body =
      state === "resolved" && result?.recipientId
        ? `<@${result.recipientId}> delivered **${boundedName(result.delivered.name)}** to <@${actorId}>.
### Reward claimed
<@${result.recipientId}> received ${listed}.`
        : result?.message ||
          `**Wanted:** ${boundedName(target.name)} (#${target.rank})
**Reward:** ${listed} (#${own.rank}), offered by <@${actorId}>.`;
    return {
      title,
      body,
      deadlineLabel: "Deadline",
      footer: "Bounty reward",
      bidList: "",
      buttons:
        state === "bounty_open"
          ? [
              { verb: "deliver", label: "Deliver target" },
              { verb: "cancel", label: "Cancel bounty" },
            ]
          : [],
    };
  },
};
