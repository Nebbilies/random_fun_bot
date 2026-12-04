import { formatDuration } from "../itemDuration.js";
import { escapeMarkdown } from "discord.js";
export const publicAuction = {
  id: "public_auction",
  name: "Public Auction",
  tier: "epic",
  type: "item_action",
  maxCharges: 1,
  description:
    "List a character and invite the server to bid with characters of their own.",
  describeOwnership(rules) {
    return `${this.description} Players have **${formatDuration(rules.auctionBiddingMs)}** to bid. You then have **${formatDuration(rules.auctionSelectionMs)}** to choose.`;
  },
  activate(db, action, { attack, operations }) {
    const { fail, owned, eligible, prepareOwnershipOffer, ownedItemCharacter } =
      operations;
    const { guildId, attackerId: actorId, now } = attack;
    const own = eligible(
      db,
      guildId,
      owned(db, guildId, action.selections.own),
      now,
    );
    if (own.ownerId !== actorId)
      fail(
        "Choose an eligible reward and a target owned by another player. No cost.",
      );
    if (!action.channel_id)
      fail("Set a Bounty Board announcement channel first. No cost.");
    return prepareOwnershipOffer(
      db,
      action,
      ownedItemCharacter(db, guildId, own.characterId),
      null,
      action.channel_id,
      now,
    );
  },

  postingTerms(rules) {
    return { state: "auction_bidding", durationMs: rules.auctionBiddingMs };
  },
  selectionTerms(action) {
    if (action.state !== "auction_bidding") return null;
    return {
      state: "auction_selecting",
      deadline:
        action.deadline_at +
        action.selections._ownershipRules.auctionSelectionMs,
    };
  },
  actOnOffer(
    db,
    action,
    {
      offer,
      own,
      seller,
      guildId,
      userId,
      verb,
      value,
      interactionId,
      now,
      isMember,
    },
    operations,
  ) {
    const {
      ownedItemCharacter,
      eligibleStake,
      swap,
      finishOffer,
      invalid,
      saveOffer,
      sameStake,
      enqueueOwnershipAnnouncement,
    } = operations;
    if (action.state === "auction_bidding" && !seller) {
      const interactions = offer.bidInteractions ?? {};
      const currentInteraction = /^\d+$/.test(interactionId ?? "")
        ? BigInt(interactionId)
        : null;
      if (
        currentInteraction !== null &&
        currentInteraction <= BigInt(interactions[userId] ?? 0)
      )
        return {
          status: action.state,
          message: "This bid action was already processed.",
        };
      const previous = offer.bids.find((bid) => bid.ownerId === userId);
      const bids = offer.bids.filter((bid) => bid.ownerId !== userId);
      let announcementId = null;
      if (verb === "bid") {
        const rank = /^#?(\d+)$/.exec(value ?? "")?.[1];
        const id =
          rank &&
          db.prepare("SELECT id FROM characters WHERE rank=?").get(Number(rank))
            ?.id;
        const bid = id && ownedItemCharacter(db, guildId, id);
        if (
          !bid ||
          bid.ownerId !== userId ||
          !isMember(userId) ||
          !eligibleStake(db, guildId, bid, now)
        )
          return invalid("Enter the rank of an eligible character you own.");
        bids.push(bid);
        if (currentInteraction !== null) {
          const listedName = escapeMarkdown(offer.own.name.slice(0, 85));
          announcementId = enqueueOwnershipAnnouncement(
            db,
            `bid:${interactionId}`,
            {
              guildId,
              channelId: offer.channelId,
              sourceKey: interactionId,
              actorId: userId,
              now,
            },
            [
              {
                title: previous
                  ? `Bid updated for ${listedName}!`
                  : `New bid for ${listedName}!`,
                message: `<@${userId}> offered **${escapeMarkdown(bid.name.slice(0, 85))}** for **${listedName}**.\n[View auction](https://discord.com/channels/${guildId}/${offer.channelId}/${offer.messageId})`,
                cards: [{ character: bid, footer: `Offered by <@${userId}>.` }],
              },
            ],
          );
        }
      } else if (verb !== "withdraw") return invalid();
      saveOffer(
        db,
        action,
        action.state,
        {
          ...offer,
          bids,
          ...(currentInteraction !== null
            ? { bidInteractions: { ...interactions, [userId]: interactionId } }
            : {}),
        },
        action.deadline_at,
      );
      return { status: action.state, announcementId };
    }
    if (action.state === "auction_selecting" && seller && verb === "accept") {
      const bid = offer.bids.find(({ ownerId }) => ownerId === value);
      if (!bid) return invalid("There is no bid from that player.");
      const current = ownedItemCharacter(db, guildId, bid.characterId);
      if (
        !sameStake(current, bid) ||
        !isMember(bid.ownerId) ||
        !eligibleStake(db, guildId, current, now)
      ) {
        saveOffer(
          db,
          action,
          action.state,
          { ...offer, bids: offer.bids.filter((entry) => entry !== bid) },
          action.deadline_at,
        );
        return invalid("That bid is no longer valid. You can choose another.");
      }
      swap(db, guildId, own, current, now);
      return finishOffer(
        db,
        action,
        "resolved",
        `**${own.name}** and **${current.name}** swapped owners.`,
        { recipientId: bid.ownerId, winningBid: current },
      );
    }
    return invalid();
  },

  presentBoard(action, { boundedName, posting, open, bids }) {
    const { state, result, actor_id: actorId } = action;
    const offer = action.selections._offer;
    const listed = `**${boundedName(offer.own.name)}**`;
    const choosing = state === "auction_selecting";
    const terminal = state === "expired" || state === "canceled";
    const title =
      state === "resolved"
        ? "🔨 Sold!"
        : terminal
          ? "Auction closed without a sale"
          : posting
            ? this.name
            : choosing
              ? "Bidding closed"
              : "🔨 Public Auction is open!";
    let body = result?.message;
    if (state === "resolved" && result?.recipientId) {
      const offered = `**${boundedName(result.winningBid.name)}**`;
      body = `<@${result.recipientId}> won ${listed} with a bid of ${offered}.
### New owners
${listed} → <@${result.recipientId}>
${offered} → <@${actorId}>`;
    } else if (!body) {
      body = choosing
        ? `<@${actorId}>, choose a winning bid for ${listed}.`
        : `<@${actorId}> put ${listed} (#${offer.own.rank}) up for auction.${posting ? "" : " Offer one of your characters to bid."}`;
    }
    let bidList = "";
    if (open)
      bidList = offer.bids.length
        ? "\n\n" +
          bids
            .map(
              (bid) =>
                `<@${bid.ownerId}> offered **${boundedName(bid.name)}** (#${bid.rank}).`,
            )
            .join("\n")
        : "\nNo bids yet.";
    return {
      title,
      body,
      bidList,
      deadlineLabel: choosing ? "Selection closes" : "Bidding closes",
      footer: "Auction listing",
      buttons: choosing
        ? [
            { verb: "accept", label: "Choose winner" },
            { verb: "cancel", label: "Reject all bids" },
          ]
        : state === "auction_bidding"
          ? [
              { verb: "bid", label: "Place or replace bid" },
              { verb: "withdraw", label: "Withdraw my bid" },
            ]
          : [],
    };
  },
};

export function auctionModalCopy(verb) {
  return verb === "bid"
    ? { title: "Place bid", label: "Your character's rank" }
    : { title: "Choose winning bid", label: "Bidder's Discord ID or mention" };
}

export function auctionBidReply(verb) {
  return verb === "withdraw" ? "Bid withdrawn." : "Bid recorded.";
}
