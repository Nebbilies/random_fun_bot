import { currentSeasonRows } from "./seasonSchema.js";
import { hasAffection } from "./characterAffection.js";
import { hasFortune } from "./vaultFortune.js";
import { createHash, randomUUID } from "node:crypto";
import { getGameConfig } from "./gameConfig.js";
import { getResolvedItemDefinitions, rollVaultOutcome } from "./itemRoster.js";

/** Parent-owned final schema migration only. Never execute this at runtime. */
export { VAULT_SESSIONS_DDL } from "./catalogRuntimeSchema.js";

export function hasVaultSessions(db) {
  return !!db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'vault_sessions'",
    )
    .get();
}

export function getVaultSession(db, vaultId) {
  const row = db
    .prepare(
      `SELECT * FROM ${currentSeasonRows(db, "vault_sessions")} WHERE vault_id = ?`,
    )
    .get(vaultId);
  return row
    ? {
        vaultId: row.vault_id,
        commandMessageId: row.command_message_id,
        paidRollId: row.paid_roll_id,
        guildId: row.guild_id,
        rollerId: row.user_id,
        channelId: row.channel_id,
        remaining: row.remaining,
        captured: JSON.parse(row.captured_json),
        deadline: row.deadline,
        createdAt: row.created_at,
        messageId: row.message_id,
        deliveredAt: row.delivered_at,
        state: row.state,
        rewardId: row.reward_id,
      }
    : null;
}

export function getVaultSessionByCommand(db, commandMessageId) {
  const row = db
    .prepare(
      `SELECT vault_id FROM ${currentSeasonRows(db, "vault_sessions")} WHERE command_message_id = ?`,
    )
    .get(commandMessageId);
  return row ? getVaultSession(db, row.vault_id) : null;
}

/** Synchronous: call INSIDE the allowance/paid roll transaction. Does not open a transaction.
 * capturedOutcome is an explicit serializable scripted/test outcome, never a callback.
 * paidRollId links the reservation to the parent's paid roll (commandMessageId is also unique).
 */
/** @param {any} db @param {{guildId: string, rollerId?: string, userId?: string, channelId: string, commandMessageId?: string | null, paidRollId?: string | null, remaining?: number, now?: number, timeoutMs?: number, gameConfig?: any, capturedOutcome?: any, vaultId?: string, weeklyMysteryWin?: number, openOnPublication?: boolean}} options */
export function reservePaidVaultSession(
  db,
  {
    guildId,
    rollerId,
    userId = rollerId,
    channelId,
    commandMessageId = null,
    paidRollId = commandMessageId,
    remaining = 0,
    now = Date.now(),
    timeoutMs,
    gameConfig,
    capturedOutcome,
    vaultId = randomUUID(),
    weeklyMysteryWin,
    openOnPublication = false,
  },
) {
  if (commandMessageId) {
    const existing = getVaultSessionByCommand(db, commandMessageId);
    if (existing) {
      if (
        existing.guildId !== guildId ||
        existing.rollerId !== userId ||
        existing.channelId !== channelId
      )
        throw new Error("Vault reservation scope mismatch");
      return existing;
    }
  }
  const config = gameConfig ?? getGameConfig(db, guildId);
  const openingMs = timeoutMs ?? config.vault.openTimeoutMs;
  const deferredOpening = openOnPublication || Boolean(weeklyMysteryWin);
  const roster = getResolvedItemDefinitions(db, guildId);
  const captured = {
    ...(hasAffection(db) ? { affectionVersion: 1 } : {}),
    ...(hasFortune(db) ? { fortuneVersion: 1 } : {}),
    rules: config.itemActions,
    weights: config.vault.tierWeights,
    roster,
    rewardPools: Object.fromEntries(
      (hasFortune(db)
        ? ["common", "rare", "epic", "legendary", "???"]
        : ["epic", "legendary"]
      ).map((tier) => [
        tier,
        roster.filter((item) => item.tier === tier && item.rewardEligible),
      ]),
    ),
    ...(capturedOutcome ? { outcome: capturedOutcome } : {}),
    ...(weeklyMysteryWin ? { weeklyMysteryWin } : {}),
    ...(deferredOpening ? { openingMs } : {}),
  };
  db.prepare(
    `INSERT INTO vault_sessions (vault_id, command_message_id, paid_roll_id,
    guild_id, user_id, channel_id, remaining, captured_json, deadline, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    vaultId,
    commandMessageId,
    paidRollId == null ? null : String(paidRollId),
    guildId,
    userId,
    channelId,
    remaining,
    JSON.stringify(captured),
    deferredOpening ? Number.MAX_SAFE_INTEGER : now + openingMs,
    now,
  );
  return getVaultSession(db, vaultId);
}

export function reserveWeeklyMysteryVaults(db, session, userId, count, now) {
  for (let ordinal = 0; ordinal < count; ordinal++) {
    const key = `weekly-vault:${session.guildId}:${session.id}:${ordinal}`;
    const vaultId = createHash("sha256").update(key).digest("hex").slice(0, 32);
    reservePaidVaultSession(db, {
      guildId: session.guildId,
      userId,
      channelId: session.eventChannelId,
      commandMessageId: key,
      paidRollId: null,
      now,
      vaultId,
      weeklyMysteryWin: session.id,
    });
  }
}

export function drawVaultSessionOutcome(session, random = Math.random) {
  const captured = session.captured;
  return {
    ...(captured.outcome ??
      rollVaultOutcome(random, random, captured.weights, captured.roster)),
    _rules: captured.rules,
    _rewardPools: captured.rewardPools,
    ...(captured.fortuneVersion === 1 ? { _fortuneVersion: 1 } : {}),
  };
}

export function bindVaultSessionMessage(
  db,
  vaultId,
  messageId,
  previousMessageId = null,
  now = Date.now(),
  publishedAt = now,
) {
  const session = getVaultSession(db, vaultId);
  if (!session) return null;
  const openingMs =
    session.captured.openingMs ??
    (session.commandMessageId?.startsWith("inheritance:")
      ? session.deadline - session.createdAt
      : null);
  const deadline =
    Number.isSafeInteger(openingMs) &&
    openingMs > 0 &&
    !session.messageId &&
    session.state === "unopened"
      ? Math.max(session.createdAt, publishedAt) + openingMs
      : session.deadline;
  db.prepare(
    `UPDATE vault_sessions SET message_id = ?, delivered_at = ?, deadline = ?
    WHERE vault_id = ? AND message_id IS ?`,
  ).run(messageId, now, deadline, vaultId, previousMessageId);
  return getVaultSession(db, vaultId);
}

/** DB-only inspector/reconciliation; deadlines never move during retries. */
export function inspectVaultSessions(db, { now = Date.now() } = {}) {
  if (!hasVaultSessions(db)) return [];
  // Explicit non-vault provenance outranks the legacy same-ID heuristic. Check
  // every collision before reconciliation/expiry can mutate any paid session.
  if (
    db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='reward_sources'",
      )
      .get() &&
    db
      .prepare(
        `SELECT 1 FROM ${currentSeasonRows(db, "vault_sessions")} s JOIN reward_sources r ON r.reward_id=s.vault_id LIMIT 1`,
      )
      .get()
  ) {
    throw new Error("Vault reward source collision");
  }
  db.prepare(
    `UPDATE vault_sessions SET state = 'revealed', reward_id = vault_id
    WHERE vault_id IN (SELECT s.vault_id FROM ${currentSeasonRows(db, "vault_sessions")} s
      JOIN ${currentSeasonRows(db, "vault_rewards")} r ON r.vault_id=s.vault_id)`,
  ).run();
  db.prepare(
    `UPDATE vault_sessions SET state = 'expired', delivered_at = NULL WHERE vault_id IN
    (SELECT vault_id FROM ${currentSeasonRows(db, "vault_sessions")} WHERE state='unopened' AND deadline<=?
      AND NOT (message_id IS NULL AND COALESCE(command_message_id,'') LIKE 'inheritance:%'))`,
  ).run(now);
  return db
    .prepare(
      `SELECT vault_id FROM ${currentSeasonRows(db, "vault_sessions")} WHERE state = 'unopened' OR (state = 'expired' AND delivered_at IS NULL)`,
    )
    .all()
    .map((row) => getVaultSession(db, row.vault_id));
}
