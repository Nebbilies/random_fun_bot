import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { currentSeasonRows } from "./seasonSchema.js";
import { transaction } from "./catalogDb.js";

export const LEGACY_ITEM_REVEAL = "legacy_item_reveal";
export const REVEAL_BEAT_MS = 3000;
export const revealKey = (kind, id) => `legacy-reveal:${kind}:${id}`;

export function enqueueLegacyItemReveal(
  db,
  { kind, id, guildId, userId, channelId, sourceMessageId, now },
) {
  const key = revealKey(kind, id);
  db.prepare(
    `INSERT INTO item_actions
    (id,kind,guild_id,actor_id,channel_id,inventory_id,state,selections_json,result_json,created_at,expires_at,deadline_at,delivery_pending)
    VALUES(?,?,?,?,?,0,'resolved',?,?,?,?,?,1) ON CONFLICT(id) DO NOTHING`,
  ).run(
    key,
    LEGACY_ITEM_REVEAL,
    guildId,
    userId,
    channelId,
    JSON.stringify({ kind, id, sourceMessageId }),
    JSON.stringify({ stage: 0, attemptedAt: null }),
    now,
    now,
    now,
  );
  return key;
}

export function getLegacyItemReveal(db, kind, id) {
  return db
    .prepare(
      `SELECT * FROM ${currentSeasonRows(db, "item_actions")} WHERE id=? AND kind=?`,
    )
    .get(revealKey(kind, id), LEGACY_ITEM_REVEAL);
}

const running = new WeakMap();

export const classicItemEmbed = (
  title,
  description,
  color,
  components = [],
) => ({
  embeds: [{ title, description, ...(color == null ? {} : { color }) }],
  components,
  allowedMentions: { parse: [], repliedUser: false },
});

async function readMessage(channel, id) {
  try {
    return await channel.messages.fetch({ message: id, force: true });
  } catch (error) {
    if (error?.code !== 10008) throw error;
    return null;
  }
}

async function findSentReveal(channel, sourceMessageId, title, attemptedAt) {
  if (!sourceMessageId) return null;
  let before;
  for (;;) {
    const page = await channel.messages.fetch({
      limit: 100,
      ...(before ? { before } : {}),
    });
    const botId = channel.client?.user?.id;
    const match = page.find?.(
      (message) =>
        (!botId || message.author?.id === botId) &&
        message.reference?.messageId === sourceMessageId &&
        (message.embeds?.[0]?.title ?? message.embeds?.[0]?.data?.title) ===
          title,
    );
    if (match) return match;
    const last = page.last?.();
    if (
      page.size < 100 ||
      !last ||
      last.createdTimestamp < attemptedAt - 5000 ||
      last.id === before
    )
      return null;
    before = last.id;
  }
}

/** Deliver and checkpoint a committed outcome. The final callback owns only publication bookkeeping. */
export async function deliverLegacyItemReveal(
  db,
  kind,
  id,
  channel,
  {
    stages,
    beforeStart = async (_sourceId) => {},
    finish = (_message, _at, _sourceId) => {},
    now = Date.now,
    wait = delay,
  },
) {
  let busy = running.get(db);
  if (!busy) running.set(db, (busy = new Set()));
  const key = revealKey(kind, id);
  if (busy.has(key)) return null;
  busy.add(key);
  let message;
  try {
    for (;;) {
      let job = getLegacyItemReveal(db, kind, id);
      if (!job?.delivery_pending) return message ?? null;
      const remaining = job.deadline_at - now();
      if (remaining > 0) await wait(remaining);
      job = getLegacyItemReveal(db, kind, id);
      if (!job?.delivery_pending) return null;
      const progress = JSON.parse(job.result_json);
      const sourceId = JSON.parse(job.selections_json).sourceMessageId;
      const payload = stages[progress.stage]();
      if (progress.stage === 0) await beforeStart(sourceId);
      if (job.message_id && message?.id !== job.message_id)
        message = await readMessage(channel, job.message_id);
      if (!message) {
        if (progress.attemptedAt !== null)
          message = await findSentReveal(
            channel,
            sourceId,
            payload.embeds[0].title,
            progress.attemptedAt,
          );
        if (!message) {
          if (progress.attemptedAt === null)
            db.prepare("UPDATE item_actions SET result_json=? WHERE id=?").run(
              JSON.stringify({ ...progress, attemptedAt: now() }),
              key,
            );
          const nonce = createHash("sha256")
            .update(`${key}:${progress.stage}:${job.message_id ?? ""}`)
            .digest("hex")
            .slice(0, 24);
          message = await channel.send({
            ...payload,
            nonce,
            enforceNonce: true,
            ...(sourceId
              ? {
                  reply: { messageReference: sourceId, failIfNotExists: false },
                }
              : {}),
          });
        }
      } else {
        message = (await message.edit(payload)) ?? message;
      }
      const completed = progress.stage + 1 === stages.length;
      const at = now();
      const recorded = transaction(db, () => {
        if (!getLegacyItemReveal(db, kind, id)?.delivery_pending) return false;
        if (completed) finish(message, at, sourceId);
        db.prepare(
          `UPDATE item_actions SET message_id=?,result_json=?,deadline_at=?,delivery_pending=? WHERE id=?`,
        ).run(
          message.id,
          JSON.stringify({ stage: progress.stage + 1, attemptedAt: null }),
          completed ? null : at + REVEAL_BEAT_MS,
          Number(!completed),
          key,
        );
        return true;
      });
      if (!recorded || completed) return recorded ? message : null;
    }
  } finally {
    busy.delete(key);
  }
}
