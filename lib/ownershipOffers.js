import { getOwnershipInteractionItem } from "./items/ownershipInteractions.js";
import { transaction } from "./catalogDb.js";
import { withOwnershipOperationClock } from "./characterOwnershipHistory.js";
import {
  isCharacterBusy,
  clearCharacterInheritance,
  invalidateCharacterCrown,
} from "./characterAvailability.js";
import { isCharacterLocked } from "./itemStorage.js";
import {
  getItemAction,
  consumeItemActionSource,
  releaseItemActionSource,
} from "./itemActionStorage.js";
import { ownedItemCharacter } from "./ownershipItemEffects.js";
import { itemConservationChance } from "./affectionItemUse.js";
import { currentSeasonRows } from "./seasonSchema.js";
import { enqueueOwnershipAnnouncement } from "./ownershipAnnouncements.js";

export function ownershipOfferItem(kind) {
  const item = getOwnershipInteractionItem(kind);
  return item && "postingTerms" in item ? item : null;
}

export const isOwnershipOffer = (kind) => ownershipOfferItem(kind) !== null;

/** Called from the item action's activation transaction. */
export function prepareOwnershipOffer(db, action, own, target, channelId, now) {
  const { guild_id: guildId, selections } = action;
  db.prepare("INSERT INTO item_character_reservations VALUES(?,?,?,?,?)").run(
    guildId,
    own.characterId,
    action.id,
    own.ownerId,
    own.marriageId,
  );
  const offer = {
    channelId,
    own,
    target,
    bids: [],
    ...(action.message_id ? { confirmationPending: true } : {}),
    postingUntil: now + selections._rules.confirmationMs,
  };
  db.prepare(
    `UPDATE item_actions SET state='offer_posting',selections_json=?,
    deadline_at=?,delivery_pending=1 WHERE id=?`,
  ).run(
    JSON.stringify({ ...selections, _offer: offer }),
    offer.postingUntil,
    action.id,
  );
  return { status: "offer_posting" };
}

function saveOffer(db, action, state, offer, deadline, pending = true) {
  db.prepare(
    `UPDATE item_actions SET state=?,selections_json=?,deadline_at=?,
    delivery_pending=? WHERE id=?`,
  ).run(
    state,
    JSON.stringify({ ...action.selections, _offer: offer }),
    deadline,
    Number(pending),
    action.id,
  );
}

function finishOffer(db, action, state, message, terms = {}) {
  releaseItemActionSource(db, action.id);
  db.prepare("DELETE FROM item_character_reservations WHERE action_id=?").run(
    action.id,
  );
  db.prepare(
    `UPDATE item_actions SET state=?, result_json=?, deadline_at=NULL,
    delivery_pending=1 WHERE id=?`,
  ).run(state, JSON.stringify({ status: state, message, ...terms }), action.id);
  return { status: state, message };
}

export function settleOfferPublication(
  db,
  actionId,
  { messageId, now = Date.now(), random = Math.random } = {},
) {
  return transaction(db, () => {
    const action = getItemAction(db, actionId);
    if (action?.state !== "offer_posting") {
      const offer = action?.selections._offer;
      if (
        action?.state === "canceled" &&
        offer &&
        messageId &&
        !offer.messageId
      ) {
        saveOffer(
          db,
          action,
          action.state,
          { ...offer, cleanupMessageId: messageId },
          action.deadline_at,
        );
        return getItemAction(db, actionId);
      }
      return action;
    }
    if (action.message_id && !action.selections._offer.confirmationPending) {
      action.selections._offer.confirmationPending = true;
      db.prepare("UPDATE item_actions SET selections_json=? WHERE id=?").run(
        JSON.stringify(action.selections),
        action.id,
      );
    }
    if (!messageId) {
      finishOffer(
        db,
        action,
        "canceled",
        "The offer could not be published. No item was spent.",
      );
    } else {
      const rules = action.selections._ownershipRules;
      const payment = consumeItemActionSource(db, action, {
        chance: itemConservationChance(db, action.guild_id, action.actor_id),
        now,
        random,
      });
      const offer = {
        ...action.selections._offer,
        messageId,
        postedAt: now,
        payment,
      };
      delete offer.reconciliationRequired;
      const { state, durationMs } = ownershipOfferItem(
        action.kind,
      ).postingTerms(rules);
      saveOffer(db, action, state, offer, now + durationMs);
    }
    return getItemAction(db, actionId);
  });
}

/** A board already delivered is paid. Losing it cancels the offer and releases its stake. */
export function cancelMissingOwnershipBoard(db, id, messageId) {
  return transaction(db, () => {
    const action = getItemAction(db, id);
    const offer = action?.selections._offer;
    if (
      !["bounty_open", "auction_bidding", "auction_selecting"].includes(
        action?.state,
      ) ||
      !offer ||
      offer.messageId !== messageId
    )
      return false;
    const message =
      "The offer board is unavailable. The reserved character was released.";
    finishOffer(db, action, "canceled", message);
    const { messageId: missing, ...remaining } = offer;
    saveOffer(
      db,
      action,
      "canceled",
      {
        ...remaining,
        ...(action.message_id ? { confirmationPending: true } : {}),
      },
      null,
      false,
    );
    return true;
  });
}

export function cancelDeletedOwnershipBoards(
  db,
  guildId,
  channelId,
  messageIds,
) {
  if (!guildId || !channelId || !messageIds.length) return;
  const matches = db
    .prepare(
      `
      SELECT id,json_extract(selections_json,'$._offer.messageId') AS messageId
      FROM ${currentSeasonRows(db, "item_actions")}
      WHERE guild_id=? AND state IN ('bounty_open','auction_bidding','auction_selecting')
      AND json_extract(selections_json,'$._offer.channelId')=?
      AND json_extract(selections_json,'$._offer.messageId') IN (SELECT value FROM json_each(?))
    `,
    )
    .all(guildId, channelId, JSON.stringify(messageIds));
  for (const { id, messageId } of matches)
    cancelMissingOwnershipBoard(db, id, messageId);
}

function advanceOffer(db, action, now) {
  if (!action || !action.deadline_at || now < action.deadline_at) return action;
  const next = ownershipOfferItem(action.kind)?.selectionTerms?.(action);
  if (next) {
    saveOffer(db, action, next.state, action.selections._offer, next.deadline);
    action = getItemAction(db, action.id);
  }
  if (
    ["auction_selecting", "bounty_open"].includes(action.state) &&
    now >= action.deadline_at
  ) {
    finishOffer(
      db,
      action,
      "expired",
      "The offer expired. The reserved character was released.",
    );
    return getItemAction(db, action.id);
  }
  return action;
}

export function expireOwnershipOffers(db, now, limit = 100) {
  return transaction(db, () => {
    const due = db
      .prepare(
        `SELECT id FROM ${currentSeasonRows(db, "item_actions")}
      WHERE state IN ('auction_bidding','auction_selecting','bounty_open') AND deadline_at<=?
      ORDER BY deadline_at LIMIT ?`,
      )
      .all(now, limit);
    for (const { id } of due) advanceOffer(db, getItemAction(db, id), now);
    return due.length;
  });
}

function eligibleStake(db, guildId, stake, now, except = null) {
  const lock = isCharacterLocked(db, guildId, stake.characterId, now);
  return (
    !(lock.permanent || lock.lockType === "soulbind") &&
    !isCharacterBusy(db, guildId, stake.characterId, now, except)
  );
}

function sameStake(current, stake) {
  return (
    current &&
    current.ownerId === stake.ownerId &&
    current.marriageId === stake.marriageId &&
    (!stake.marriedAt || current.marriedAt === stake.marriedAt)
  );
}

function swap(db, guildId, first, second, now) {
  const update = db.prepare(`UPDATE marriages SET owner_id=?, married_at=?
    WHERE guild_id=? AND character_id=? AND owner_id=? AND id=?`);
  const time = new Date(now).toISOString();
  for (const [original, recipient] of [
    [first, second.ownerId],
    [second, first.ownerId],
  ]) {
    if (
      update.run(
        recipient,
        time,
        guildId,
        original.characterId,
        original.ownerId,
        original.marriageId,
      ).changes !== 1
    )
      throw new Error("Offer ownership changed during settlement");
    invalidateCharacterCrown(db, guildId, original.characterId);
    clearCharacterInheritance(
      db,
      guildId,
      original.characterId,
      original.ownerId,
    );
  }
}

export function actOnOwnershipOffer(
  db,
  {
    actionId,
    guildId,
    userId,
    verb,
    value,
    interactionId = null,
    now = Date.now(),
    isMember = () => true,
  },
) {
  const invalid = (message = "This offer is unavailable.") => ({
    status: "invalid",
    message,
  });
  return withOwnershipOperationClock(db, now, () => {
    let action = getItemAction(db, actionId);
    if (
      !action ||
      action.guild_id !== guildId ||
      !isOwnershipOffer(action.kind)
    )
      return invalid();
    action = advanceOffer(db, action, now);
    const offer = action.selections._offer;
    if (!offer?.messageId) return invalid();
    const seller = userId === action.actor_id;
    const own = ownedItemCharacter(db, guildId, offer.own.characterId);
    const active = [
      "bounty_open",
      "auction_bidding",
      "auction_selecting",
    ].includes(action.state);
    if (!active) return action.result ?? invalid();
    if (
      verb === "cancel" &&
      seller &&
      ["bounty_open", "auction_selecting"].includes(action.state)
    )
      return finishOffer(
        db,
        action,
        "canceled",
        "The offer was canceled and the reserved character was released.",
      );
    if (
      !sameStake(own, offer.own) ||
      !eligibleStake(db, guildId, own, now, action.id)
    )
      return finishOffer(
        db,
        action,
        "canceled",
        "The listed character is unavailable.",
      );
    return ownershipOfferItem(action.kind).actOnOffer(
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
      {
        ownedItemCharacter,
        eligibleStake,
        swap,
        finishOffer,
        invalid,
        saveOffer,
        sameStake,
        enqueueOwnershipAnnouncement,
      },
    );
  });
}
