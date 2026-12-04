import { addActiveBuff } from "./itemStorage.js";

export function replaceOwnershipEffect(
  db,
  guildId,
  ownerId,
  kind,
  data,
  expiresAt = null,
) {
  db.prepare(
    "DELETE FROM active_user_buffs WHERE guild_id=? AND user_id=? AND buff_id=?",
  ).run(guildId, ownerId, kind);
  addActiveBuff(db, guildId, ownerId, kind, JSON.stringify(data), expiresAt, 1);
}

export function activeEffect(db, guildId, userId, kind, now) {
  return db
    .prepare(
      `SELECT id,data_json FROM active_user_buffs
    WHERE guild_id=? AND user_id=? AND buff_id=? AND remaining_rolls>0
    AND (expires_at IS NULL OR expires_at>?) ORDER BY id DESC LIMIT 1`,
    )
    .get(guildId, userId, kind, now);
}

export function consumeEffect(db, effect) {
  db.prepare("DELETE FROM active_user_buffs WHERE id=?").run(effect.id);
}

export function armOwnershipEffect(
  db,
  item,
  { attack, pay, finish },
  data,
  expiresAt = null,
) {
  replaceOwnershipEffect(
    db,
    attack.guildId,
    attack.attackerId,
    item.id,
    data,
    expiresAt,
  );
  pay();
  return finish({
    expiresAt,
    message:
      item.name +
      " is armed." +
      (expiresAt ? " Expires <t:" + Math.floor(expiresAt / 1000) + ":R>." : ""),
  });
}
