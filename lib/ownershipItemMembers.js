import { RESTJSONErrorCodes } from "discord.js";
import { resolveGuildMembers } from "./serverLeaderboard.js";

const clients = new WeakMap();
const ABSENCE_TTL_MS = 30_000;
export const MEMBERSHIP_UNAVAILABLE = "OWNERSHIP_MEMBERSHIP_UNAVAILABLE";

function unavailable(cause) {
  return Object.assign(
    new Error("Could not verify server membership. Please try again.", {
      cause,
    }),
    {
      code: MEMBERSHIP_UNAVAILABLE,
    },
  );
}

export function isOwnershipItemMember(db, guildId, userId) {
  const state = clients.get(db);
  if (!state) return true; // Database-only entry points can inject membership.
  const key = `${guildId}:${userId}`;
  const member = state.client.guilds.cache
    .get(guildId)
    ?.members.cache.get(userId);
  if (member) {
    state.absent.delete(key);
    return !member.user.bot;
  }
  if ((state.absent.get(key) ?? 0) > Date.now()) return false;
  state.absent.delete(key);
  if (!state.pending.has(key)) {
    state.pending.add(key);
    void refreshOwnershipItemMember(state.client, guildId, userId)
      .then((present) => {
        if (!present) state.absent.set(key, Date.now() + ABSENCE_TTL_MS);
      })
      .catch(() => {})
      .finally(() => state.pending.delete(key));
  }
  throw unavailable();
}

/** Called synchronously at settlement. A successful lookup can be invalidated by a later leave event. */
export function confirmOwnershipItemMember(client, guildId, userId, refreshed) {
  if (!refreshed) return false;
  const guild = client?.guilds?.cache.get(guildId);
  const member = guild?.members.cache.get(userId);
  if (!member || guild.available === false) throw unavailable();
  return !member.user.bot;
}

export async function refreshOwnershipItemMember(client, guildId, userId) {
  const guild = client?.guilds?.cache.get(guildId);
  if (!guild || guild.available === false) throw unavailable();
  try {
    const member = await guild.members.fetch({ user: userId, force: true });
    return !member.user.bot;
  } catch (error) {
    if (error?.code === RESTJSONErrorCodes.UnknownMember) return false;
    throw unavailable(error);
  }
}

export async function restoreOwnershipItemMembers(db, client) {
  if (!client?.guilds?.cache) return;
  const heirs = db
    .prepare(
      `SELECT DISTINCT guild_id, json_extract(data_json,'$.recipientId') AS user_id
    FROM active_user_buffs WHERE buff_id='inheritance'`,
    )
    .all();
  const byGuild = new Map();
  for (const { guild_id, user_id } of heirs) {
    if (!byGuild.has(guild_id)) byGuild.set(guild_id, []);
    if (user_id) byGuild.get(guild_id).push(user_id);
  }
  const state = { client, absent: new Map(), pending: new Set() };
  await Promise.allSettled(
    [...byGuild].map(([guildId, ids]) => {
      const guild = client.guilds.cache.get(guildId);
      if (!guild || guild.available === false) return null;
      return resolveGuildMembers(guild, ids).then((members) => {
        for (const id of ids)
          if (!members.has(id))
            state.absent.set(`${guildId}:${id}`, Date.now() + ABSENCE_TTL_MS);
      });
    }),
  );
  clients.set(db, state);
}
