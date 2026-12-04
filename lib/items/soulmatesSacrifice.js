import { formatDuration } from "../itemDuration.js";
export function sacrificeSoulbindDuration(rules, rank) {
  return rules.sacrificeSoulbindBands.find(
    ({ throughRank }) => throughRank === null || rank <= throughRank,
  ).durationMs;
}

export const soulmatesSacrifice = {
  id: "soulmates_sacrifice",
  name: "Soulmate's Sacrifice",
  tier: "rare",
  type: "item_action",
  maxCharges: 1,
  description:
    "Divorce one character to soulbind your current soulmate. Better ranks grant longer protection.",
  describeOwnership(rules) {
    return `${this.description}\n${rules.sacrificeSoulbindBands
      .map(({ throughRank, durationMs }, i, bands) => {
        const from = i ? bands[i - 1].throughRank + 1 : 1;
        return `#${from}${throughRank === null ? "+" : `–${throughRank}`}: **${formatDuration(durationMs)}**`;
      })
      .join(" · ")}`;
  },
  activate(db, action, { attack, rules, pay, finish, operations }) {
    const {
      getSoulmateState,
      busy,
      divorce,
      eligible,
      fail,
      owned,
      addCharacterLock,
      isCharacterLocked,
      ownedItemCharacter,
    } = operations;
    const { guildId, attackerId: actorId, now } = attack;
    const s = action.selections;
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
    const durationMs = sacrificeSoulbindDuration(rules, own.rank);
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
  },
};

export function sacrificePreviewText(characterName, durationMs, now) {
  const estimate = Math.floor((now + durationMs) / 1000);
  return `Soulbind **${characterName}** for **${formatDuration(durationMs)}**. If confirmed now, it expires <t:${estimate}:F>.`;
}
