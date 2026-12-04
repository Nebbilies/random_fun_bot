import { rivalsWager } from "./rivalsWager.js";
import { soulmatesSacrifice } from "./soulmatesSacrifice.js";
import { brokenHourglass } from "./brokenHourglass.js";
import { bountyBoard } from "./bountyBoard.js";
import { publicAuction } from "./publicAuction.js";
import { rescueContract } from "./rescueContract.js";
import { inheritance } from "./inheritance.js";
import { weddingCrasher } from "./weddingCrasher.js";
import { deadMansSwitch } from "./deadMansSwitch.js";

export const ownershipInteractionItems = [
  rivalsWager,
  soulmatesSacrifice,
  brokenHourglass,
  bountyBoard,
  publicAuction,
  rescueContract,
  inheritance,
  weddingCrasher,
  deadMansSwitch,
];

const itemsById = new Map(
  ownershipInteractionItems.map((item) => [item.id, item]),
);

export function getOwnershipInteractionItem(id) {
  return itemsById.get(id);
}

export function describeOwnershipItem(id, rules) {
  const item = getOwnershipInteractionItem(id);
  return item && "describeOwnership" in item
    ? item.describeOwnership(rules)
    : undefined;
}

export function ownershipConfirmation(id) {
  const item = getOwnershipInteractionItem(id);
  return item && "confirmation" in item ? item.confirmation() : {};
}

export function ownershipResultPresentation(action, characterName) {
  const item = getOwnershipInteractionItem(action.kind);
  return item && "presentResult" in item
    ? item.presentResult(action, characterName)
    : null;
}
