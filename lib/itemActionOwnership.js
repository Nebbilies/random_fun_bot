import { scoreWeeklyGain } from "../features/weeklyEvents/weeklyEvents.js";
import {
  isCharacterBusy,
  clearCharacterInheritance,
  invalidateCharacterCrown,
} from "./characterAvailability.js";
import { isCharacterLocked } from "./itemStorage.js";
import { ownedItemCharacter } from "./ownershipItemEffects.js";

export const fail = (message) => {
  throw new ActionRefusal(message);
};
export class ActionRefusal extends Error {}

export function owned(db, guildId, choice) {
  if (!choice?.characterId || !choice.ownerId || !choice.marriageId)
    fail("Select a current owned character.");
  const row = ownedItemCharacter(db, guildId, choice.characterId);
  if (
    !row ||
    row.ownerId !== choice.ownerId ||
    row.marriageId !== choice.marriageId
  )
    fail("Ownership changed. Nothing was consumed.");
  // Preserve the stake format used by saved Hostage and Crown actions.
  const { marriedAt, ...stake } = row;
  return stake;
}

export function busy(db, guild, id, now) {
  return isCharacterBusy(db, guild, id, now);
}
export function eligible(db, guild, row, now, unprotected = false) {
  const lock = isCharacterLocked(db, guild, row.characterId, now);
  if (
    (lock.locked &&
      (lock.permanent || lock.lockType === "soulbind" || unprotected)) ||
    busy(db, guild, row.characterId, now)
  )
    fail("Character is protected or committed to another action.");
  return row;
}
export function divorce(db, guild, row) {
  invalidateCharacterCrown(db, guild, row.characterId);
  clearCharacterInheritance(db, guild, row.characterId, row.ownerId);
  const change = db
    .prepare(
      "DELETE FROM marriages WHERE guild_id=? AND character_id=? AND owner_id=? AND id=?",
    )
    .run(guild, row.characterId, row.ownerId, row.marriageId);
  if (change.changes !== 1) fail("Ownership changed.");
}
export function transfer(db, guild, row, owner, now, actionId) {
  invalidateCharacterCrown(db, guild, row.characterId);
  clearCharacterInheritance(db, guild, row.characterId, row.ownerId);
  if (
    db
      .prepare(
        "UPDATE marriages SET owner_id=?,married_at=? WHERE guild_id=? AND character_id=? AND owner_id=? AND id=?",
      )
      .run(
        owner,
        new Date(now).toISOString(),
        guild,
        row.characterId,
        row.ownerId,
        row.marriageId,
      ).changes !== 1
  )
    fail("Ownership changed.");
  scoreWeeklyGain(db, guild, owner, row.characterId, actionId, now);
}
