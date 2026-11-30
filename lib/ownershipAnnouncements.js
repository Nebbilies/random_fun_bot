import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { escapeMarkdown, RESTJSONErrorCodes } from "discord.js";
import { itemCharacterResult } from "./itemCharacterPresentation.js";
import { currentSeasonRows } from "./seasonSchema.js";

const REVEAL_MS = 3000;
const NONCE_RETRY_MS = 60_000;
export const OWNERSHIP_ANNOUNCEMENT = "ownership_announcement";
const inFlight = new WeakMap();
const sweepCursors = new WeakMap();

export function switchAnnouncementId(guildId, sourceKey, ownerId) {
  return `switch:${guildId}:${sourceKey}:${ownerId}`;
}

/** Call inside the transaction that commits the outcome. */
export function enqueueOwnershipAnnouncement(db, id, context, stages) {
  if (!context.channelId || !context.sourceKey) return null;
  // These are delivery-only actions. They never hold or spend an inventory row.
  db.prepare(
    `INSERT INTO item_actions
     (id, kind, guild_id, actor_id, channel_id, inventory_id, state, selections_json,
      result_json, created_at, expires_at, deadline_at, delivery_pending)
     VALUES(?,?,?,?,?,0,'resolved','{}',?,?,?,?,1) ON CONFLICT(id) DO NOTHING`,
  ).run(
    id,
    OWNERSHIP_ANNOUNCEMENT,
    context.guildId,
    context.actorId ?? context.attackerId,
    context.channelId,
    JSON.stringify({ stages, step: 0, attemptedAt: null }),
    context.now,
    context.now,
    context.deferAnnouncement ? null : context.now,
  );
  return id;
}

export function releaseOwnershipAnnouncement(db, id, now = Date.now()) {
  db.prepare(
    `UPDATE item_actions SET deadline_at=? WHERE id=? AND kind=? AND delivery_pending=1 AND deadline_at IS NULL`,
  ).run(now, id, OWNERSHIP_ANNOUNCEMENT);
}

// Older Threadbreaker jobs may already be due. Their saved verdict progress still gates delivery.
function awaitsThreadbreakerVerdict(db, job) {
  const prefix = `switch:${job.guild_id}:`;
  if (!job.id.startsWith(prefix)) return false;
  const end = job.id.lastIndexOf(":");
  const action = db
    .prepare(
      "SELECT selections_json,result_json FROM item_actions WHERE id=? AND kind='threadbreaker'",
    )
    .get(job.id.slice(prefix.length, end));
  if (!action?.result_json) return false;
  const ownerId = job.id.slice(end + 1);
  const index =
    JSON.parse(action.result_json).visited?.findIndex(
      (row) => row.switchProtected && row.ownerId === ownerId,
    ) ?? -1;
  return (
    index >=
    (JSON.parse(action.selections_json)._ui?.threadbreakerReveal?.index ?? 0)
  );
}

export function retaliationReveal(retaliation) {
  const { target, inherited, recipientId, message } = retaliation;
  if (!target) return { title: "Retaliation", message };
  return {
    cards: [
      {
        character: target,
        footer: inherited
          ? `Passed to <@${recipientId}> through Inheritance. <@${target.ownerId}> earned a vault.`
          : `Divorced from <@${target.ownerId}>.`,
      },
    ],
  };
}

export function inheritanceCard(character, recipientId) {
  return {
    title: "Inheritance fulfilled!",
    message: `**${escapeMarkdown(character.name)}** passed to <@${recipientId}>. <@${character.ownerId}> earned a vault.`,
    cards: [{ character, footer: `Inherited by <@${recipientId}>.` }],
  };
}

const abandonedCodes = new Set([
  RESTJSONErrorCodes.UnknownChannel,
  RESTJSONErrorCodes.MissingAccess,
  RESTJSONErrorCodes.MissingPermissions,
  RESTJSONErrorCodes.InvalidFormBodyOrContentType,
]);

export async function deliverOwnershipAnnouncement(
  db,
  client,
  id,
  { now = Date.now, wait = delay } = {},
) {
  if (!id) return;
  let busy = inFlight.get(db);
  if (!busy) inFlight.set(db, (busy = new Set()));
  if (busy.has(id)) return;
  busy.add(id);
  try {
    const read = db.prepare(
      `SELECT * FROM ${currentSeasonRows(db, "item_actions")}
       WHERE id=? AND kind=? AND delivery_pending=1`,
    );
    const remove = db.prepare(
      "DELETE FROM item_actions WHERE id=? AND delivery_pending=1 AND result_json=?",
    );
    const checkpoint = db.prepare(
      "UPDATE item_actions SET result_json=?,deadline_at=? WHERE id=? AND delivery_pending=1 AND result_json=?",
    );
    let job = read.get(id, OWNERSHIP_ANNOUNCEMENT);
    if (!job || job.deadline_at === null || awaitsThreadbreakerVerdict(db, job))
      return;
    let channel;
    try {
      channel = await client.channels.fetch(job.channel_id);
    } catch (error) {
      if (!abandonedCodes.has(error?.code)) throw error;
    }
    if (!channel?.send || channel.guildId !== job.guild_id) {
      console.warn("Ownership announcement channel unavailable:", id);
      remove.run(id, job.result_json);
      return;
    }
    while (job) {
      const remaining = job.deadline_at - now();
      if (remaining > 0) await wait(remaining);
      job = read.get(id, OWNERSHIP_ANNOUNCEMENT);
      if (!job) return;
      const progress = JSON.parse(job.result_json);
      const { stages, step } = progress;
      const attemptedAt = progress.attemptedAt ?? now();
      if (now() - attemptedAt >= NONCE_RETRY_MS) {
        console.warn("Ownership announcement delivery unconfirmed:", id, step);
        remove.run(id, job.result_json);
        return;
      }
      let attempted = job.result_json;
      if (progress.attemptedAt === null) {
        attempted = JSON.stringify({ ...progress, attemptedAt });
        if (
          !checkpoint.run(attempted, job.deadline_at, id, job.result_json)
            .changes
        ) {
          job = read.get(id, OWNERSHIP_ANNOUNCEMENT);
          continue;
        }
      }
      const nonce = createHash("sha256")
        .update(`${id}:${step}`)
        .digest("hex")
        .slice(0, 24);
      const stage = stages[step];
      try {
        await channel.send({
          ...itemCharacterResult(db, stage),
          nonce,
          enforceNonce: true,
        });
      } catch (error) {
        if (!abandonedCodes.has(error?.code)) throw error;
        console.warn("Ownership announcement rejected:", id, step, error.code);
        remove.run(id, attempted);
        return;
      }
      if (step + 1 === stages.length) {
        remove.run(id, attempted);
        return;
      }
      checkpoint.run(
        JSON.stringify({ stages, step: step + 1, attemptedAt: null }),
        now() + REVEAL_MS,
        id,
        attempted,
      );
      job = read.get(id, OWNERSHIP_ANNOUNCEMENT);
    }
  } finally {
    busy.delete(id);
  }
}

export function kickOwnershipAnnouncement(db, client, id) {
  void deliverOwnershipAnnouncement(db, client, id).catch((error) =>
    console.warn("Ownership announcement pending retry:", id, error),
  );
}

export function sweepOwnershipAnnouncements(db, client, now) {
  const due = db.prepare(
    `SELECT id,rowid AS cursor FROM ${currentSeasonRows(db, "item_actions")}
     WHERE kind=? AND delivery_pending=1 AND deadline_at<=? AND rowid>? ORDER BY rowid LIMIT 100`,
  );
  let jobs = due.all(OWNERSHIP_ANNOUNCEMENT, now, sweepCursors.get(db) ?? 0);
  if (!jobs.length) jobs = due.all(OWNERSHIP_ANNOUNCEMENT, now, 0);
  sweepCursors.set(db, jobs.at(-1)?.cursor ?? 0);
  for (const { id } of jobs) kickOwnershipAnnouncement(db, client, id);
}
