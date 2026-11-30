const clients = new WeakMap();

export function isOwnershipItemMember(db, guildId, userId) {
  const client = clients.get(db);
  if (!client) return true; // Database-only entry points can inject membership.
  const member = client.guilds.cache.get(guildId)?.members.cache.get(userId);
  return Boolean(member && !member.user.bot);
}

export async function refreshOwnershipItemMember(client, guildId, userId) {
  const guild = client?.guilds?.cache.get(guildId);
  if (!guild) return false;
  try {
    const member = await guild.members.fetch({ user: userId, force: true });
    return !member.user.bot;
  } catch {
    return false;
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
  await Promise.allSettled(
    [...byGuild].map(([guildId, ids]) => {
      const guild = client.guilds.cache.get(guildId);
      return guild ? resolveGuildMembers(guild, ids) : null;
    }),
  );
  clients.set(db, client);
}
import { resolveGuildMembers } from "./serverLeaderboard.js";
