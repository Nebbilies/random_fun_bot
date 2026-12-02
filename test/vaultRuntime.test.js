import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MessageFlags } from "discord.js";
import { DatabaseSync } from "node:sqlite";
import { openCatalog } from "../lib/catalogDb.js";
import { installEmptyFinalCatalog } from "../lib/catalogFinalSchema.js";
import {
  vaultCard,
  vaultRewardCard,
  vaultRewardEmbed,
  startVaultRoll,
  onVaultInteraction,
  recoverVaultRewards,
} from "../lib/vaultRuntime.js";
import { getInventory, addItemToInventory } from "../lib/itemStorage.js";
import {
  initVaultRewards,
  getVaultReward,
  revealVaultReward,
  bindVaultRewardMessage,
} from "../lib/vaultRewards.js";
import { getItemsInTier, ITEM_TIERS } from "../lib/itemRoster.js";
import { ITEM_ACTION_CONFIG } from "../lib/itemActionConfig.js";
import { armRecast, getRecast } from "../lib/vaultFortune.js";
import {
  reservePaidVaultSession,
  drawVaultSessionOutcome,
} from "../lib/vaultSessions.js";

function mockChannel(id = "2001") {
  const sent = [];
  return {
    id,
    sent,
    messages: {
      async fetch(request) {
        if (request.limit) return sent.slice().reverse();
        const messageId =
          typeof request === "string" ? request : request.message;
        const message = sent.find((item) => item.id === messageId);
        if (!message)
          throw Object.assign(new Error("deleted"), { code: 10008 });
        return message;
      },
    },
    async send(payload) {
      const messageId = String(1000 + sent.length);
      const item = {
        id: messageId,
        channelId: id,
        payload,
        edits: [],
        components: payload.components || [],
        embeds: payload.embeds || [],
        reference: payload.reply
          ? { messageId: payload.reply.messageReference }
          : null,
        async edit(change) {
          this.edits.push(change);
          if (change.components) this.components = change.components;
          if (change.embeds) this.embeds = change.embeds;
          return this;
        },
      };
      sent.push(item);
      return item;
    },
  };
}

for (const won of [true, false])
  test(`Double or Nothing preserves the original and reveals the ${won ? "win" : "loss"} after three seconds`, async (t) => {
    const db = openCatalog(":memory:");
    t.after(() => db.close());
    let now = 1000;
    const channel = mockChannel();
    const guildId = "1001",
      userId = "3001",
      vaultId = "timed-gamble";
    addItemToInventory(db, guildId, userId, "double_or_nothing", 1, { now });
    const item = getItemsInTier("common")[0];
    const outcome = { tier: "common", tierData: ITEM_TIERS.common, item };
    const original = await channel.send({
      components: [
        vaultRewardCard(outcome),
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 3,
              label: "Keep",
              custom_id: `vault:${vaultId}:keep`,
            },
            {
              type: 2,
              style: 4,
              label: "Gamble",
              custom_id: `vault:${vaultId}:gamble`,
            },
          ],
        },
      ],
    });
    const reveal = revealVaultReward(db, {
      vaultId,
      guildId,
      userId,
      channelId: channel.id,
      outcome,
      now,
    });
    assert.equal(reveal.state, "decision");
    bindVaultRewardMessage(db, vaultId, channel.id, original.id);
    const interaction = {
      isButton: () => true,
      isStringSelectMenu: () => false,
      customId: `vault:${vaultId}:gamble`,
      guildId,
      user: { id: userId },
      message: original,
      channel,
      channelId: channel.id,
      update: (data) => original.edit(data),
    };
    await onVaultInteraction(db, interaction, {
      now: () => now,
      random: () => (won ? 0 : 0.99),
      wait: async (ms) => {
        assert.equal(ms, 3000);
        assert.equal(channel.sent.length, 2);
        assert.equal(channel.sent[1].embeds[0].title, "Staked");
        now += ms;
      },
    });
    assert.equal(channel.sent.length, 2);
    assert.ok(JSON.stringify(original.components).includes(item.name));
    assert.ok(JSON.stringify(original.components).includes('"disabled":true'));
    const result = channel.sent[1];
    assert.equal(
      result.embeds[0].title,
      won ? getVaultReward(db, vaultId).reward.item.name : "Nothing",
    );
    assert.equal(getVaultReward(db, vaultId).messageId, result.id);
  });

test("a restarted Gamble reuses the saved suspense message and outcome", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gamble-reveal-"));
  const path = join(dir, "catalog.sqlite");
  let db = openCatalog(path);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const channel = mockChannel();
  const client = { channels: { fetch: async () => channel } };
  const vaultId = "restart-gamble";
  const guildId = "1001",
    userId = "3001";
  addItemToInventory(db, guildId, userId, "double_or_nothing", 1, {
    now: 1000,
  });
  const item = getItemsInTier("common")[0];
  const outcome = { tier: "common", tierData: ITEM_TIERS.common, item };
  const original = await channel.send({ embeds: [{ title: item.name }] });
  revealVaultReward(db, {
    vaultId,
    guildId,
    userId,
    channelId: channel.id,
    outcome,
    now: 1000,
  });
  bindVaultRewardMessage(db, vaultId, channel.id, original.id);
  await assert.rejects(
    onVaultInteraction(
      db,
      {
        isButton: () => true,
        isStringSelectMenu: () => false,
        customId: `vault:${vaultId}:gamble`,
        guildId,
        user: { id: userId },
        message: original,
        channel,
        channelId: channel.id,
        update: (data) => original.edit(data),
      },
      {
        now: () => 1000,
        random: () => 0,
        wait: async () => {
          throw Error("restart");
        },
      },
    ),
    /restart/,
  );
  const result = channel.sent[1];
  const inventory = getInventory(db, guildId, userId, 1000);
  assert.equal(result.embeds[0].title, "Staked");
  assert.equal(getVaultReward(db, vaultId).messageId, original.id);
  db.close();
  db = openCatalog(path);
  await recoverVaultRewards(db, client, { now: () => 4000 });
  await recoverVaultRewards(db, client, { now: () => 4000 });
  assert.equal(channel.sent.length, 2);
  assert.equal(result.edits.length, 1);
  assert.equal(
    result.embeds[0].title,
    getVaultReward(db, vaultId).reward.item.name,
  );
  assert.equal(original.embeds[0].title, item.name);
  assert.equal(getVaultReward(db, vaultId).messageId, result.id);
  assert.deepEqual(getInventory(db, guildId, userId, 4000), inventory);
});

for (const continuation of ["overflow", "recast"])
  test(`Gamble's new message owns ${continuation} controls after the beat`, async (t) => {
    const db = new DatabaseSync(":memory:");
    t.after(() => db.close());
    installEmptyFinalCatalog(db);
    const guildId = "1001",
      userId = "3001";
    const channel = mockChannel();
    const session = reservePaidVaultSession(db, {
      guildId,
      userId,
      channelId: channel.id,
      now: 1000,
    });
    const { vaultId } = session;
    let now = 1100;
    addItemToInventory(
      db,
      guildId,
      userId,
      "double_or_nothing",
      continuation === "overflow" ? 2 : 1,
      { now },
    );
    if (continuation === "recast") {
      const recast = addItemToInventory(
        db,
        guildId,
        userId,
        "fortunes_recast",
        1,
        { now },
      ).item;
      armRecast(db, { guildId, userId, inventoryId: recast.id, now });
    } else {
      for (let i = 0; i < 4; i++)
        addItemToInventory(db, guildId, userId, "hourglass_of_haste", 1, {
          now,
        });
    }
    const outcome = drawVaultSessionOutcome(session, () => 0);
    assert.equal(
      revealVaultReward(db, {
        vaultId,
        guildId,
        userId,
        channelId: channel.id,
        outcome,
        now,
      }).state,
      "decision",
    );
    const original = await channel.send({
      embeds: [{ title: outcome.item.name }],
    });
    bindVaultRewardMessage(db, vaultId, channel.id, original.id);
    const privateReplies = [];
    const interaction = {
      isButton: () => true,
      isStringSelectMenu: () => false,
      customId: `vault:${vaultId}:gamble`,
      guildId,
      user: { id: userId },
      message: original,
      channel,
      channelId: channel.id,
      update: (data) => original.edit(data),
      followUp: async (data) => {
        privateReplies.push(data);
        return { id: "private" };
      },
    };
    await onVaultInteraction(db, interaction, {
      now: () => now,
      random: () => 0,
      wait: async (ms) => {
        assert.equal(ms, 3000);
        assert.equal(getVaultReward(db, vaultId).state, continuation);
        assert.deepEqual(channel.sent[1].components, []);
        assert.deepEqual(privateReplies, []);
        now += ms;
      },
    });
    const result = channel.sent[1];
    assert.equal(getVaultReward(db, vaultId).messageId, result.id);
    if (continuation === "overflow") {
      assert.match(JSON.stringify(result.components), /:replace/);
      assert.deepEqual(privateReplies, []);
      await onVaultInteraction(
        db,
        {
          ...interaction,
          message: result,
          isButton: () => false,
          isStringSelectMenu: () => true,
          customId: `vault:${vaultId}:replace`,
          values: ["-1"],
          update: (data) => result.edit(data),
        },
        { now: () => now },
      );
      assert.equal(getVaultReward(db, vaultId).state, "declined");
    } else {
      assert.match(JSON.stringify(result.components), /:recastopen/);
      assert.equal(privateReplies.length, 1);
      assert.ok(privateReplies[0].flags & MessageFlags.Ephemeral);
      assert.ok(
        JSON.stringify(privateReplies[0]).includes(
          `:recastchoice:${result.id}`,
        ),
      );
      for (const { name } of getRecast(db, vaultId).alternatives)
        assert.ok(!JSON.stringify(result.embeds).includes(name));
    }
    assert.equal(original.embeds[0].title, outcome.item.name);
  });

test("vaultCard creates container with 3 buttons A, B, C and mystery vault asset on send, but omits files on disable", () => {
  const card = vaultCard(5, "vault_test_1");
  assert.ok(card.components);
  assert.ok(card.files.some((f) => f.name === "mystery_vault.png"));

  const disabledCard = vaultCard(5, "vault_test_1", true);
  assert.ok(disabledCard.components);
  assert.equal(disabledCard.files, undefined);
});

test("vault appearance replies to the triggering command without pinging its author", async (t) => {
  const db = openCatalog(":memory:");
  t.after(() => db.close());
  const channel = mockChannel();
  await startVaultRoll({
    db,
    channel,
    guildId: "1001",
    rollerId: "3001",
    remaining: 4,
    commandMessageId: "777",
  });
  assert.deepEqual(channel.sent[0].payload.reply, {
    messageReference: "777",
    failIfNotExists: false,
  });
  assert.deepEqual(channel.sent[0].payload.allowedMentions, {
    parse: [],
    repliedUser: false,
  });
});

test("vaultRewardCard builds container with tier color, large markdown title, and description like roll card", () => {
  const outcome = {
    tier: "epic",
    tierData: { name: "Epic", color: 0x9b59b6, emoji: "🟣" },
    item: {
      name: "Pickpocket's Hook",
      description: "Steals a randomly chosen character.",
    },
  };
  const card = vaultRewardCard(outcome);
  const json = card.toJSON();
  assert.equal(json.type, 17); // ContainerBuilder (Components V2)
  assert.equal(json.accent_color, 0x9b59b6);
  assert.equal(json.components[0].content, "# 🟣 Epic");
  assert.equal(
    json.components[1].content,
    "**Pickpocket's Hook** — Steals a randomly chosen character.",
  );
});

test("onVaultInteraction rolls outcome, replies with Components V2 container before editing original message", async () => {
  const db = openCatalog(":memory:");
  initVaultRewards(db);
  const channel = mockChannel();
  const guildId = "1001";
  const rollerId = "3001";

  const vaultMsg = await startVaultRoll({
    db,
    channel,
    guildId,
    rollerId,
    remaining: 4,
    // Provide deterministic outcome
    rollOutcome: () => ({
      tier: "legendary",
      tierData: { name: "Legendary", color: 0xf1c40f, emoji: "🟡" },
      item: {
        id: "master_key",
        name: "Master Key",
        description: "Steals a chosen character.",
        maxCharges: 1,
      },
    }),
  });

  // Track sequence of execution
  const callSequence = [];
  vaultMsg.message.edit = async (change) => {
    callSequence.push("message:edit");
    vaultMsg.message.edits.push(change);
    return vaultMsg.message;
  };

  // Another user tries to click
  let rejected = false;
  const intruderInteraction = {
    isButton: () => true,
    isStringSelectMenu: () => false,
    customId: `vault:${vaultMsg.vaultId}:A`,
    user: { id: "intruder_99" },
    reply: async (opts) => {
      rejected = true;
    },
  };
  await onVaultInteraction(db, intruderInteraction);
  assert.equal(rejected, true);

  // Roller clicks button A
  let repliedOpts = null;
  const rollerInteraction = {
    isButton: () => true,
    isStringSelectMenu: () => false,
    customId: `vault:${vaultMsg.vaultId}:A`,
    user: { id: rollerId },
    guildId,
    message: vaultMsg.message,
    channel,
    reply: async (opts) => {
      callSequence.push("interaction:reply");
      repliedOpts = opts;
    },
  };

  const handled = await onVaultInteraction(db, rollerInteraction);
  assert.equal(handled, true);
  assert.ok(repliedOpts?.components?.[0]);
  assert.equal(repliedOpts.content, undefined); // In Components V2, text must be inside containers
  const cardJson = repliedOpts.components[0].toJSON();
  assert.equal(cardJson.type, 17); // Container
  assert.equal(cardJson.accent_color, 0xf1c40f);
  assert.match(
    cardJson.components[0].content,
    /<@3001> received \*\*Master Key\*\*/,
  );
  assert.equal(cardJson.components[1].content, "# 🟡 Legendary");
  assert.match(cardJson.components[2].content, /\*\*Master Key\*\*/);

  // Ensure reply happened BEFORE message:edit
  assert.deepEqual(callSequence, ["interaction:reply", "message:edit"]);

  // Verify item was stored in inventory
  const inv = getInventory(db, guildId, rollerId);
  assert.equal(inv.length, 1);
  assert.equal(inv[0].item_id, "master_key");

  // Vault buttons on the original card should be disabled
  assert.ok(vaultMsg.message.edits.length > 0);
});

test("revealed Keep/Gamble prompt is owner/message scoped and timeout keeps through recovery", async () => {
  const db = openCatalog(":memory:");
  initVaultRewards(db);
  let clock = 100;
  addItemToInventory(db, "10001", "roller", "double_or_nothing", undefined, {
    now: clock,
  });
  const channel = mockChannel("channel");
  const vault = await startVaultRoll({
    db,
    channel,
    guildId: "10001",
    rollerId: "roller",
    remaining: 1,
    now: () => clock,
    rollOutcome: () => ({
      tier: "common",
      tierData: ITEM_TIERS.common,
      item: getItemsInTier("common")[0],
    }),
  });
  const prompt = {
    id: "reward-prompt",
    channelId: "channel",
    edit: async () => prompt,
  };
  const replies = [];
  const interaction = {
    isButton: () => true,
    isStringSelectMenu: () => false,
    customId: `vault:${vault.vaultId}:A`,
    guildId: "10001",
    channelId: "channel",
    channel,
    user: { id: "roller" },
    message: vault.message,
    reply: async (p) => {
      replies.push(p);
      return prompt;
    },
    fetchReply: async () => prompt,
  };
  await onVaultInteraction(db, interaction, { now: () => clock });
  assert.equal(getVaultReward(db, vault.vaultId).state, "decision");
  const json = replies[0].components[0].toJSON();
  assert.ok(JSON.stringify(json).includes(":gamble"));
  const intruder = {
    ...interaction,
    user: { id: "intruder" },
    message: prompt,
    customId: `vault:${vault.vaultId}:keep`,
  };
  await onVaultInteraction(db, intruder, { now: () => clock });
  assert.equal(getVaultReward(db, vault.vaultId).state, "decision");
  clock += ITEM_ACTION_CONFIG.doubleDecisionMs;
  const { recoverVaultRewards } = await import("../lib/vaultRuntime.js");
  await recoverVaultRewards(
    db,
    {
      channels: {
        fetch: async () => ({
          messages: {
            fetch: async (request) => {
              const messageId =
                typeof request === "string" ? request : request.message;
              if (messageId !== prompt.id)
                throw Object.assign(new Error("deleted"), { code: 10008 });
              return prompt;
            },
          },
        }),
      },
    },
    { now: () => clock },
  );
  assert.equal(getVaultReward(db, vault.vaultId).state, "delivered");
  const inventory = getInventory(db, "10001", "roller", clock);
  assert.equal(inventory.length, 2);
  const granted = inventory.find(
    (item) => item.item_id === getItemsInTier("common")[0].id,
  );
  assert.equal(granted.acquired_at, new Date(clock).toISOString());
  assert.ok(
    getInventory(db, "10001", "roller", granted.expires_at - 1).some(
      (item) => item.id === granted.id,
    ),
  );
  assert.ok(
    !getInventory(db, "10001", "roller", granted.expires_at).some(
      (item) => item.id === granted.id,
    ),
  );
  db.close();
});

test("forged legacy replacement controls cannot grant rewards or delete inventory", async () => {
  const db = openCatalog(":memory:");
  initVaultRewards(db);
  const held = addItemToInventory(
    db,
    "10001",
    "victim",
    getItemsInTier("common")[0].id,
  ).item;
  const replies = [];
  await onVaultInteraction(db, {
    isButton: () => false,
    isStringSelectMenu: () => true,
    customId: "vault:invented:replace:master_key",
    values: [String(held.id)],
    user: { id: "attacker" },
    guildId: "10001",
    channelId: "channel",
    message: { id: "forged" },
    reply: async (payload) => replies.push(payload),
  });
  assert.equal(getInventory(db, "10001", "victim")[0].id, held.id);
  assert.equal(getInventory(db, "10001", "attacker").length, 0);
  assert.equal(replies.length, 1);
  db.close();
});
