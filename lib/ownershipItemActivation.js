import { currentSeasonRows } from "./seasonSchema.js";
import { randomIndex } from "./itemActionConfig.js";
import {
  busy,
  divorce,
  eligible,
  fail,
  owned,
  transfer,
} from "./itemActionOwnership.js";
import {
  enqueueOwnershipAnnouncement,
  inheritanceCard,
} from "./ownershipAnnouncements.js";
import { settleOwnershipAttack } from "./ownershipAttack.js";
import { getSoulmateState } from "./characterAffection.js";
import { addCharacterLock, isCharacterLocked } from "./itemStorage.js";
import {
  deadMansSwitchStages,
  ownedItemCharacter,
} from "./ownershipItemEffects.js";
import {
  claimCooldownEnd,
  claimPeriod,
} from "../features/rolls/rollAllowanceService.js";
import { recordClaimUsage } from "../features/rolls/rollAllowanceRepository.js";
import { prepareOwnershipOffer } from "./ownershipOffers.js";
import { getItemRules } from "./itemRuntimeConfig.js";
import { hasVaultSessions } from "./vaultSessions.js";
import { armOwnershipEffect } from "./ownershipEffectStorage.js";
import {
  getOwnershipInteractionItem,
  ownershipInteractionItems,
} from "./items/ownershipInteractions.js";

// Resolve collaborators at activation time so catalog and configuration can load item definitions independently.
function activationOperations() {
  return {
    addCharacterLock,
    armOwnershipEffect,
    busy,
    claimCooldownEnd,
    claimPeriod,
    currentSeasonRows,
    deadMansSwitchStages,
    divorce,
    eligible,
    enqueueOwnershipAnnouncement,
    fail,
    getItemRules,
    getSoulmateState,
    hasVaultSessions,
    inheritanceCard,
    isCharacterLocked,
    owned,
    ownedItemCharacter,
    prepareOwnershipOffer,
    randomIndex,
    recordClaimUsage,
    settleOwnershipAttack,
    transfer,
  };
}

export const ownershipInteractionKinds = new Set(
  ownershipInteractionItems.map(({ id }) => id),
);

/** Called with the source hold and action transaction already open. */
export function activateOwnershipInteraction(db, action, context) {
  const item = getOwnershipInteractionItem(action.kind);
  if (!item) throw new Error("Unknown ownership interaction item");
  const { attackerId, isMember } = context.attack;
  const otherPlayer = (id) =>
    /^\d+$/.test(id ?? "") && id !== attackerId && isMember(id);
  return item.activate(db, action, {
    ...context,
    otherPlayer,
    operations: activationOperations(),
  });
}
