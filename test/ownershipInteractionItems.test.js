import assert from "node:assert/strict";
import { test } from "node:test";
import { openCatalog } from "../lib/catalogDb.js";
import { ALL_ITEMS } from "../lib/items/index.js";
import { ownershipInteractionItems } from "../lib/items/ownershipInteractions.js";
import { ACTION_ITEMS } from "../lib/itemActions.js";
import {
  getItemDefinition,
  getResolvedItemDefinition,
} from "../lib/itemRoster.js";
import {
  addItemToInventory,
  addActiveBuff,
  getActiveBuffs,
  isCharacterLocked,
  getInventory,
} from "../lib/itemStorage.js";
import {
  createItemAction,
  activateItemAction,
  confirmHostageDelivery,
  resolveHostage,
} from "../lib/itemActions.js";
import { getClaimStatus } from "../features/rolls/rollAllowanceService.js";
import { marryCharacter, getMarriage } from "../lib/characterMarriage.js";
import { getVaultSessionByCommand } from "../lib/vaultSessions.js";
import { installEmptyFinalCatalog } from "../lib/catalogFinalSchema.js";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import {
  actOnOwnershipOffer,
  cancelDeletedOwnershipBoards,
  expireOwnershipOffers,
  settleOfferPublication,
} from "../lib/ownershipOffers.js";
import { getConfigView, saveConfigSection } from "../lib/gameConfig.js";
import { confirmSoulmate } from "../lib/characterAffection.js";
import { claimRoll, publishRoll, reserveRoll } from "../lib/characterRolls.js";
import { getItemAction } from "../lib/itemActionStorage.js";
import { isCharacterReserved } from "../lib/characterAvailability.js";
import { inspectCatalogRuntimeRestart } from "../lib/catalogRuntimeRecovery.js";
import {
  onOwnershipOfferInteraction,
  publishOwnershipOffer,
} from "../lib/ownershipOfferRuntime.js";
import {
  deliverOwnershipAnnouncement,
  enqueueOwnershipAnnouncement,
  sweepOwnershipAnnouncements,
} from "../lib/ownershipAnnouncements.js";
import { Collection } from "discord.js";
import { executeItemUseById } from "../lib/itemActivation.js";
import { immediateActionCards } from "../lib/itemCharacterPresentation.js";
import { installWeeklyEventSchema } from "../lib/weeklyEventSchema.js";
import {
  setWeeklyControls,
  weeklyView,
} from "../features/weeklyEvents/weeklyEvents.js";
import {
  isOwnershipItemMember,
  restoreOwnershipItemMembers,
} from "../lib/ownershipItemMembers.js";

const heartHeistStart = Date.parse("2026-11-28T17:00:00Z");

function enableHeartHeist(db) {
  installWeeklyEventSchema(db);
  setWeeklyControls(db, {
    guildId: "1",
    enabled: true,
    channelId: "10",
    nextTheme: "steals",
    now: heartHeistStart - 1,
  });
}

function activate(
  db,
  itemId,
  actorId,
  selections,
  random = () => 0,
  now = Date.now(),
) {
  const guildId = "1";
  const source = addItemToInventory(db, guildId, actorId, itemId, 1, {
    now,
  }).item;
  const action = createItemAction(db, {
    guildId,
    actorId,
    channelId: "10",
    inventoryId: source.id,
    selections,
    now,
  });
  assert.equal(action.state, "confirming");
  return activateItemAction(db, {
    actionId: action.id,
    guildId,
    actorId,
    random,
    now,
  });
}

test("the ownership registry supplies the original ordered roster and activation routes", () => {
  const ids = [
    "rivals_wager",
    "soulmates_sacrifice",
    "broken_hourglass",
    "bounty_board",
    "public_auction",
    "rescue_contract",
    "inheritance",
    "wedding_crasher",
    "dead_mans_switch",
  ];
  assert.deepEqual(
    ownershipInteractionItems.map(({ id }) => id),
    ids,
  );
  assert.deepEqual(
    ALL_ITEMS.filter(({ id }) => ids.includes(id)).map(({ id }) => id),
    ids,
  );
  for (const item of ownershipInteractionItems) {
    assert.equal(getItemDefinition(item.id), item);
    assert.equal(typeof item.activate, "function");
    assert.ok(ACTION_ITEMS.has(item.id));
  }
});

function stakes(db, entries) {
  return entries.map(([characterId, rank, ownerId]) => {
    if (typeof characterId === "string") {
      db.prepare(
        "INSERT INTO character_identities(id,creation_method) VALUES (?,'manual')",
      ).run(characterId);
      db.prepare(
        "INSERT INTO characters(id,rank,favourites,tie_order,likes_source,name_full) VALUES(?,?,1,?,'generated',?)",
      ).run(characterId, rank, rank, `Character ${characterId}`);
    } else {
      db.prepare(
        "INSERT INTO characters(id,rank,favourites,name_full) VALUES(?,?,1,?)",
      ).run(characterId, rank, `Character ${characterId}`);
    }
    return {
      characterId,
      rank,
      ownerId,
      marriageId: marryCharacter(db, "1", characterId, ownerId).marriage.id,
    };
  });
}

function announcementChannel() {
  const messages = new Map();
  const client = {
    channels: {
      fetch: async () => ({
        guildId: "1",
        send: async (payload) => {
          assert.equal(payload.enforceNonce, true);
          if (!messages.has(payload.nonce))
            messages.set(payload.nonce, JSON.parse(JSON.stringify(payload)));
        },
      }),
    },
  };
  return { client, messages };
}

test("announcement recovery reaches a later channel after 100 fetch failures", async (t) => {
  const db = openCatalog(":memory:");
  t.after(() => db.close());
  t.mock.method(console, "warn", () => {});
  const now = Date.now();
  for (let index = 0; index <= 100; index++)
    enqueueOwnershipAnnouncement(
      db,
      `job:${index}`,
      {
        guildId: "1",
        channelId: index < 100 ? "99" : "10",
        actorId: "101",
        sourceKey: "job",
        now,
      },
      [{ title: `Job ${index}` }],
    );
  const { client, messages } = announcementChannel();
  const fetch = client.channels.fetch;
  client.channels.fetch = async (channelId) => {
    if (channelId === "99") throw new Error("Unavailable");
    return fetch();
  };
  sweepOwnershipAnnouncements(db, client, now);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(messages.size, 0);
  sweepOwnershipAnnouncements(db, client, now);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(messages.size, 1);
  assert.match(JSON.stringify([...messages.values()]), /Job 100/);
  assert.equal(getItemAction(db, "job:0").delivery_pending, 1);
});

test("Wager reveals the winner before Inheritance while reserving the vault immediately", async (t) => {
  const db = new DatabaseSync(":memory:");
  installEmptyFinalCatalog(db);
  t.after(() => db.close());
  let clock = Date.now();
  const [own, target] = stakes(db, [
    [randomUUID(), 100, "101"],
    [randomUUID(), 90, "202"],
  ]);
  activate(
    db,
    "inheritance",
    "202",
    { own: target, recipientId: "303" },
    () => 0,
    clock,
  );
  const result = activate(
    db,
    "rivals_wager",
    "101",
    { own, targets: [target] },
    () => 0,
    clock,
  );
  assert.equal(getMarriage(db, "1", target.characterId).ownerId, "303");
  assert.equal(
    db.prepare("SELECT count(*) AS count FROM vault_sessions").get().count,
    1,
  );
  assert.deepEqual(
    db
      .prepare(
        "SELECT id FROM item_actions WHERE kind='ownership_announcement'",
      )
      .all()
      .map(({ id }) => id),
    [result.announcementId],
  );
  const { client, messages } = announcementChannel();
  await deliverOwnershipAnnouncement(db, client, result.announcementId, {
    now: () => clock,
    wait: async (ms) => {
      clock += ms;
    },
  });
  const [setup, winner, inheritance] = [...messages.values()].map((message) =>
    JSON.stringify(message),
  );
  assert.match(setup, /coin is in the air/);
  assert.match(winner, /<@101> wins the wager!/);
  assert.match(inheritance, /Inheritance fulfilled!.*<@303>/);
});

test("single and bulk deletion IDs cancel only matching acknowledged boards", (t) => {
  const db = openCatalog(":memory:");
  t.after(() => db.close());
  const now = Date.now();
  const offers = stakes(db, [
    [1, 100, "101"],
    [2, 110, "101"],
    [3, 120, "101"],
  ]).map((own, index) => {
    const source = addItemToInventory(db, "1", "101", "public_auction", 1, {
      now,
    }).item;
    const action = createItemAction(db, {
      guildId: "1",
      actorId: "101",
      channelId: "10",
      inventoryId: source.id,
      selections: { own },
      now,
    });
    assert.equal(
      activateItemAction(db, {
        actionId: action.id,
        guildId: "1",
        actorId: "101",
        now,
      }).status,
      "offer_posting",
    );
    const messageId = String(50 + index);
    settleOfferPublication(db, action.id, { messageId, now });
    db.prepare("UPDATE item_actions SET delivery_pending=0 WHERE id=?").run(
      action.id,
    );
    return { own, action, messageId };
  });
  cancelDeletedOwnershipBoards(db, "2", "10", ["50"]);
  cancelDeletedOwnershipBoards(db, "1", "11", ["50"]);
  assert.equal(getItemAction(db, offers[0].action.id).state, "auction_bidding");
  cancelDeletedOwnershipBoards(db, "1", "10", ["50"]);
  assert.equal(getItemAction(db, offers[1].action.id).state, "auction_bidding");
  cancelDeletedOwnershipBoards(db, "1", "10", ["51", "52", "unknown"]);
  for (const { own, action } of offers) {
    assert.equal(getItemAction(db, action.id).state, "canceled");
    assert.equal(isCharacterReserved(db, "1", own.characterId), false);
  }
});

for (const [draw, winner] of [
  [0, "101"],
  [0.9, "202"],
]) {
  test(`Rival's Wager sends both portraits and one text-only winner header for ${winner}`, async (t) => {
    const db = openCatalog(":memory:");
    t.after(() => db.close());
    let now = Date.now();
    const [own, target] = stakes(db, [
      [1, 100, "101"],
      [2, 90, "202"],
    ]);
    const portrait = db.prepare("UPDATE characters SET image_url=? WHERE id=?");
    portrait.run("https://example.com/own.png", 1);
    portrait.run("https://example.com/target.png", 2);
    const outcome = activate(
      db,
      "rivals_wager",
      "101",
      { own, targets: [target] },
      () => draw,
      now,
    );
    const { client, messages } = announcementChannel();
    const fetch = client.channels.fetch;
    let failFirst = true;
    client.channels.fetch = async () => {
      const channel = await fetch();
      return {
        ...channel,
        send: async (payload) => {
          await channel.send(payload);
          if (failFirst) {
            failFirst = false;
            throw new Error("Disconnected after send");
          }
        },
      };
    };
    const options = {
      now: () => now,
      wait: async (ms) => {
        assert.equal(ms, 3000);
        assert.equal(messages.size, 1);
        now += ms;
      },
    };
    assert.equal(
      getMarriage(db, "1", winner === "101" ? 2 : 1).ownerId,
      winner,
    );
    await assert.rejects(
      deliverOwnershipAnnouncement(db, client, outcome.announcementId, options),
      /Disconnected/,
    );
    await deliverOwnershipAnnouncement(
      db,
      client,
      outcome.announcementId,
      options,
    );
    await deliverOwnershipAnnouncement(
      db,
      client,
      outcome.announcementId,
      options,
    );
    const [setup, result] = [...messages.values()];
    assert.equal(messages.size, 2);
    assert.match(JSON.stringify(setup), /own\.png/);
    assert.match(JSON.stringify(setup), /target\.png/);
    assert.deepEqual(result.components, [
      { type: 10, content: `# <@${winner}> wins the wager!` },
    ]);
  });
}

for (const hasVictim of [true, false]) {
  test(`Switch sends the trigger before the delayed ${hasVictim ? "portrait" : "no-victim text"}`, async (t) => {
    const db = openCatalog(":memory:");
    t.after(() => db.close());
    enableHeartHeist(db);
    let now = heartHeistStart;
    const [target] = stakes(db, [
      [1, 100, "202"],
      ...(hasVictim ? [[2, 90, "101"]] : []),
    ]);
    db.prepare("UPDATE characters SET image_url=? WHERE id=2").run(
      "https://example.com/retaliation.png",
    );
    activate(db, "dead_mans_switch", "202", {}, () => 0, now);
    const outcome = activate(
      db,
      "rescue_contract",
      "101",
      { targets: [target], recipientId: "303" },
      () => 0,
      now,
    );
    assert.equal(outcome.blockedBy, "dead_mans_switch");
    assert.equal(getMarriage(db, "1", 1).ownerId, "202");
    assert.equal(getMarriage(db, "1", 2), null);
    assert.equal(weeklyView(db, "1", "202", now).score, Number(hasVictim));
    assert.equal(weeklyView(db, "1", "101", now).score, 0);
    const { client, messages } = announcementChannel();
    await deliverOwnershipAnnouncement(db, client, outcome.announcementId, {
      now: () => now,
      wait: async (ms) => {
        assert.equal(ms, 3000);
        assert.equal(messages.size, 1);
        now += ms;
      },
    });
    const [trigger, reveal] = [...messages.values()].map((payload) =>
      JSON.stringify(payload),
    );
    assert.match(trigger, /# Dead Man's Switch triggered!/);
    assert.match(trigger, /Rescue Contract backfired/);
    assert.doesNotMatch(trigger, /Divorced|retaliation\.png/);
    assert.match(
      reveal,
      hasVictim
        ? /retaliation\.png.*Divorced from <@101>/
        : /No eligible character/,
    );
  });
}

test("Rival's Wager checks the original target rank and ignores Crown decoy rank", () => {
  const db = openCatalog(":memory:");
  try {
    const [own, below, target, decoy] = stakes(db, [
      [1, 100, "101"],
      [2, 39, "202"],
      [3, 40, "202"],
      [4, 3, "202"],
    ]);
    assert.equal(
      activate(db, "rivals_wager", "101", { own, targets: [below] }).status,
      "invalid",
    );
    assert.equal(
      activate(db, "counterfeit_crown", "202", { own: decoy }).status,
      "resolved",
    );
    assert.equal(
      activate(db, "rivals_wager", "101", { own, targets: [target] }).status,
      "resolved",
    );
    assert.equal(getMarriage(db, "1", decoy.characterId).ownerId, "101");
    assert.equal(getMarriage(db, "1", target.characterId).ownerId, "202");
  } finally {
    db.close();
  }
});

test("Rescue Contract transfers to the selected recipient without consent", () => {
  const db = openCatalog(":memory:");
  try {
    const [target] = stakes(db, [[1, 100, "202"]]);
    assert.equal(
      activate(db, "rescue_contract", "101", {
        targets: [target],
        recipientId: "303",
      }).status,
      "resolved",
    );
    assert.equal(getMarriage(db, "1", 1).ownerId, "303");
  } finally {
    db.close();
  }
});

for (const switches of [0, 1, 2, 3]) {
  test(`Grand Masquerade resolves with ${switches} armed Switches`, () => {
    const db = openCatalog(":memory:");
    try {
      const [own, first, second, third] = stakes(db, [
        [1, 100, "101"],
        [2, 101, "202"],
        [3, 102, "303"],
        [4, 103, "404"],
        [5, 104, "101"],
      ]);
      const targets = [first, second, third];
      for (const target of targets.slice(0, switches))
        assert.equal(
          activate(db, "dead_mans_switch", target.ownerId, {}).status,
          "resolved",
        );
      const result = activate(db, "grand_masquerade", "101", { own, targets });
      assert.equal(result.status, "resolved");
      for (const target of targets.slice(0, switches))
        assert.equal(
          getMarriage(db, "1", target.characterId).ownerId,
          target.ownerId,
        );
      if (switches < 3) {
        const remaining = [own, ...targets.slice(switches)];
        const recipients = remaining.map(
          ({ characterId }) => getMarriage(db, "1", characterId).ownerId,
        );
        assert.deepEqual(
          recipients.sort(),
          remaining.map(({ ownerId }) => ownerId).sort(),
        );
        for (const target of remaining)
          assert.notEqual(
            getMarriage(db, "1", target.characterId).ownerId,
            target.ownerId,
          );
      } else assert.deepEqual(result.targets, []);
      if (switches === 1 || switches === 2)
        assert.equal(getMarriage(db, "1", 5), null);
    } finally {
      db.close();
    }
  });
}

test("Masquerade labels the Crown redirect after a Switch filters an earlier target", () => {
  const db = openCatalog(":memory:");
  try {
    const [own, protectedStake, crowned, other, decoy] = stakes(db, [
      [1, 100, "101"],
      [2, 101, "202"],
      [3, 102, "303"],
      [4, 103, "404"],
      [5, 104, "303"],
    ]);
    activate(db, "dead_mans_switch", "202", {});
    activate(db, "counterfeit_crown", "303", { own: decoy });
    const result = activate(db, "grand_masquerade", "101", {
      own,
      targets: [protectedStake, crowned, other],
    });
    assert.match(
      result.message,
      /Crown: \*\*Character 3\*\* → \*\*Character 5\*\*/,
    );
    assert.doesNotMatch(result.message, /Crown: \*\*Character 2/);
  } finally {
    db.close();
  }
});

test("Switch armed after Siren's Call blocks the claim without spending it and retaliates against the caster", () => {
  const db = openCatalog(":memory:");
  try {
    const now = Date.now();
    const [target, casterStake] = stakes(db, [
      [1, 100, "202"],
      [2, 90, "101"],
    ]);
    const source = addItemToInventory(db, "1", "101", "sirens_call", 1, {
      now,
    }).item;
    const used = executeItemUseById(db, "1", "101", source.id, ["202"], {
      now,
      channelId: "10",
      random: () => 0,
    });
    assert.equal(used.success, true, used.message);
    assert.equal(
      publishRoll(db, used.escapeAttempt.pendingRollId, "12", now),
      true,
    );
    assert.equal(
      activate(db, "dead_mans_switch", "202", {}, () => 0, now + 1).status,
      "resolved",
    );
    const deadline = db
      .prepare("SELECT protected_until FROM character_rolls WHERE id=?")
      .get(used.escapeAttempt.pendingRollId).protected_until;
    const claim = {
      guildId: "1",
      channelId: "10",
      messageId: "12",
      userId: "303",
      now: deadline,
      random: () => 0,
    };
    const result = claimRoll(db, claim);
    assert.equal(result.status, "escape_blocked");
    assert.ok(result.announcementId);
    assert.equal(getMarriage(db, "1", target.characterId).ownerId, "202");
    assert.equal(getMarriage(db, "1", casterStake.characterId), null);
    assert.equal(getClaimStatus(db, "1", "303", deadline).canClaim, true);
    assert.equal(claimRoll(db, claim).status, "closed");
  } finally {
    db.close();
  }
});

test("Master Key reports the actual Inheritance recipient", () => {
  const db = new DatabaseSync(":memory:");
  installEmptyFinalCatalog(db);
  try {
    const id = randomUUID();
    const [own] = stakes(db, [[id, 100, "202"]]);
    activate(db, "inheritance", "202", { own, recipientId: "303" });
    const source = addItemToInventory(db, "1", "101", "master_key", 1).item;
    const result = executeItemUseById(db, "1", "101", source.id, ["202", id], {
      channelId: "10",
      random: () => 0,
    });
    assert.equal(result.recipientId, "303");
    assert.match(result.message, /<@303> through Inheritance/);
    const cards = immediateActionCards(
      getItemAction(db, result.deliveryActionId),
    );
    assert.equal(cards[0].footer, "Passed to <@303> through Inheritance.");
    assert.equal(getMarriage(db, "1", id).ownerId, "303");
  } finally {
    db.close();
  }
});

test("failed membership lookup defers Inheritance and confirmed absence expires", async (t) => {
  const db = openCatalog(":memory:");
  try {
    addActiveBuff(
      db,
      "1",
      "202",
      "inheritance",
      JSON.stringify({ recipientId: "303" }),
      null,
      1,
    );
    let lookup = Promise.withResolvers();
    let clock = Date.now();
    t.mock.method(Date, "now", () => clock);
    const members = {
      cache: new Map(),
      fetch: async ({ user }) => {
        if (Array.isArray(user)) throw new Error("startup gateway error");
        return lookup.promise;
      },
    };
    await restoreOwnershipItemMembers(db, {
      guilds: { cache: new Map([["1", { members }]]) },
    });
    assert.throws(
      () => isOwnershipItemMember(db, "1", "303"),
      /verify server membership/,
    );
    lookup.reject(Object.assign(new Error("left"), { code: 10007 }));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(isOwnershipItemMember(db, "1", "303"), false);
    clock += 31_000;
    lookup = Promise.withResolvers();
    assert.throws(
      () => isOwnershipItemMember(db, "1", "303"),
      /verify server membership/,
    );
    const rejoined = { user: { bot: false } };
    members.cache.set("303", rejoined);
    lookup.resolve(rejoined);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(isOwnershipItemMember(db, "1", "303"), true);
  } finally {
    db.close();
  }
});

test("Inheritance redirects hostile divorce, reserves one vault, and announces the heir with a portrait", async () => {
  const db = new DatabaseSync(":memory:");
  installEmptyFinalCatalog(db);
  try {
    const id = randomUUID();
    const [own] = stakes(db, [[id, 100, "202"]]);
    db.prepare("UPDATE characters SET image_url=? WHERE id=?").run(
      "https://example.com/heir.png",
      id,
    );
    assert.equal(
      activate(db, "inheritance", "202", { own, recipientId: "303" }).status,
      "resolved",
    );
    assert.equal(
      activate(db, "severed_fate", "101", { targets: [own] }).status,
      "resolved",
    );
    assert.equal(getMarriage(db, "1", id).ownerId, "303");
    assert.equal(inspectCatalogRuntimeRestart(db).blockers.length, 0);
    const { client, messages } = announcementChannel();
    const queued = db
      .prepare(
        "SELECT id FROM item_actions WHERE kind='ownership_announcement'",
      )
      .get();
    await deliverOwnershipAnnouncement(db, client, queued.id);
    const announcement = JSON.stringify([...messages.values()]);
    assert.match(announcement, /# Inheritance fulfilled!/);
    assert.match(announcement, /<@303>/);
    assert.match(announcement, /heir\.png/);
    const rows = db
      .prepare("SELECT command_message_id FROM vault_sessions")
      .all();
    assert.equal(rows.length, 1);
    assert.equal(
      getVaultSessionByCommand(db, rows[0].command_message_id).rollerId,
      "202",
    );
  } finally {
    db.close();
  }
});

test("Switch scores an inherited retaliation but a shielded retaliation earns zero", (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  installEmptyFinalCatalog(db);
  enableHeartHeist(db);
  const now = heartHeistStart;
  const [target, victim] = stakes(db, [
    [randomUUID(), 100, "202"],
    [randomUUID(), 110, "101"],
  ]);
  assert.equal(
    activate(
      db,
      "inheritance",
      "101",
      { own: victim, recipientId: "303" },
      () => 0,
      now,
    ).status,
    "resolved",
  );
  activate(db, "dead_mans_switch", "202", {}, () => 0, now);
  addItemToInventory(db, "1", "101", "mirror_shield", 1, { now });
  const attack = (time) =>
    activate(db, "severed_fate", "101", { targets: [target] }, () => 0, time);

  assert.match(
    attack(now + 1).retaliation.message,
    /\*\*Mirror Shield\*\* blocked/,
  );
  assert.equal(weeklyView(db, "1", "202", now + 1).score, 0);
  assert.equal(attack(now + 2).retaliation.inherited, true);
  assert.equal(getMarriage(db, "1", victim.characterId).ownerId, "303");
  assert.equal(weeklyView(db, "1", "202", now + 2).score, 1);
  assert.equal(weeklyView(db, "1", "303", now + 2).score, 0);
});

test("Switch blocks repeated attacks throughout its duration and leaves other defenses intact", () => {
  const db = openCatalog(":memory:");
  try {
    const now = Date.now();
    const [target] = stakes(db, [
      [1, 100, "202"],
      [2, 110, "101"],
      [3, 120, "101"],
    ]);
    const shield = addItemToInventory(db, "1", "202", "mirror_shield", 1, {
      now,
    }).item;
    assert.equal(
      activate(db, "dead_mans_switch", "202", {}, () => 0, now).status,
      "resolved",
    );
    for (const time of [now + 1, now + 259_199_999]) {
      const result = activate(
        db,
        "severed_fate",
        "101",
        { targets: [target] },
        () => 0,
        time,
      );
      assert.equal(result.blockedBy, "dead_mans_switch");
      assert.equal(getMarriage(db, "1", 1).ownerId, "202");
      assert.equal(
        getInventory(db, "1", "202", time).some(({ id }) => id === shield.id),
        true,
      );
    }
    assert.equal(getMarriage(db, "1", 2), null);
    assert.equal(getMarriage(db, "1", 3), null);
    const after = activate(
      db,
      "severed_fate",
      "101",
      { targets: [target] },
      () => 0,
      now + 259_200_000,
    );
    assert.equal(after.blockedBy, "mirror_shield");
  } finally {
    db.close();
  }
});

for (const scenario of ["manual divorce", "timeout divorce", "safe gamble"]) {
  test(`Hostage ${scenario} with a Switch armed after the challenge opens`, () => {
    const db = openCatalog(":memory:");
    try {
      const now = Date.now();
      const [own, victim, retaliationTarget] = stakes(db, [
        [1, 100, "101"],
        [2, 110, "202"],
        [3, 120, "101"],
      ]);
      const note = activate(
        db,
        "hostage_note",
        "101",
        { own, targets: [victim] },
        () => 0,
        now,
      );
      assert.equal(note.status, "awaiting_delivery");
      assert.equal(confirmHostageDelivery(db, note.action.id, "11", now), true);
      assert.equal(
        activate(db, "dead_mans_switch", "202", {}, () => 0, now + 1).status,
        "resolved",
      );
      const timeout = scenario === "timeout divorce";
      const lethal = scenario !== "safe gamble";
      const request = {
        guildId: "1",
        actionId: note.action.id,
        userId: "202",
        choice: "gamble",
        timeout,
        now: timeout ? getItemAction(db, note.action.id).deadline_at : now + 2,
        random: () => (lethal ? 0 : 0.999),
      };
      const result = resolveHostage(db, request);
      assert.equal(getMarriage(db, "1", victim.characterId)?.ownerId, "202");
      assert.equal(getMarriage(db, "1", own.characterId)?.ownerId, "101");
      assert.equal(
        getMarriage(db, "1", retaliationTarget.characterId)?.ownerId,
        lethal ? undefined : "101",
      );
      assert.equal(result.status, "resolved");
      assert.equal(result.blockedBy, lethal ? "dead_mans_switch" : undefined);
      assert.equal(result.loser, null);
      assert.equal(isCharacterReserved(db, "1", own.characterId), false);
      assert.equal(isCharacterReserved(db, "1", victim.characterId), false);
      assert.equal(getInventory(db, "1", "101", request.now).length, 0);
      assert.ok(
        getActiveBuffs(db, "1", "202", request.now).some(
          ({ buff_id }) => buff_id === "dead_mans_switch",
        ),
      );
      assert.deepEqual(
        resolveHostage(db, {
          ...request,
          random: () => assert.fail("Settled Gamble rerolled"),
        }),
        JSON.parse(JSON.stringify(result)),
      );
    } finally {
      db.close();
    }
  });
}

test("Kaimetsu ignores Switch and leaves it active for later attacks", () => {
  const db = openCatalog(":memory:");
  try {
    const now = Date.now();
    const [, remaining] = stakes(db, [
      [1, 100, "202"],
      [2, 110, "202"],
    ]);
    assert.equal(
      activate(db, "dead_mans_switch", "202", {}, () => 0, now).status,
      "resolved",
    );
    assert.equal(
      activate(db, "kaimetsu", "101", {}, () => 0, now).totalDivorced,
      1,
    );
    assert.equal(getMarriage(db, "1", 1), null);
    assert.equal(
      activate(
        db,
        "severed_fate",
        "101",
        { targets: [remaining] },
        () => 0,
        now + 1,
      ).blockedBy,
      "dead_mans_switch",
    );
  } finally {
    db.close();
  }
});

for (const [rank, hours] of [
  [100, 72],
  [101, 48],
  [501, 24],
  [2001, 12],
]) {
  test(`Soulmate's Sacrifice at rank ${rank} lasts ${hours} hours`, () => {
    const db = new DatabaseSync(":memory:");
    installEmptyFinalCatalog(db);
    try {
      const now = Date.now();
      const [own, soulmate] = stakes(db, [
        [randomUUID(), rank, "101"],
        [randomUUID(), 4000, "101"],
      ]);
      assert.equal(
        confirmSoulmate(db, {
          guildId: "1",
          userId: "101",
          characterId: soulmate.characterId,
          now,
        }).status,
        "selected",
      );
      assert.equal(
        activate(db, "soulmates_sacrifice", "101", { own }, () => 0, now)
          .status,
        "resolved",
      );
      assert.equal(getMarriage(db, "1", own.characterId), null);
      assert.equal(
        isCharacterLocked(db, "1", soulmate.characterId, now).expiresAt,
        now + hours * 3_600_000,
      );
      const [worse] = stakes(db, [[randomUUID(), 5000, "101"]]);
      assert.equal(
        activate(db, "soulmates_sacrifice", "101", { own: worse }, () => 0, now)
          .status,
        "invalid",
      );
      assert.ok(getMarriage(db, "1", worse.characterId));
    } finally {
      db.close();
    }
  });
}

for (const payment of [
  "normal",
  "double_date",
  "crown_of_the_sovereign",
  "pinata_claim_token",
  "engagement_ring",
]) {
  test(`Wedding Crasher spends ${payment} once and leaves the roll open`, async () => {
    const db = openCatalog(":memory:");
    try {
      enableHeartHeist(db);
      const now = heartHeistStart + 3_600_000;
      stakes(db, [[2, 100, "202"]]);
      db.exec(
        "INSERT INTO characters(id,rank,favourites,name_full,gender) VALUES(1,1,1,'Roll','female')",
      );
      if (
        [
          "crown_of_the_sovereign",
          "pinata_claim_token",
          "engagement_ring",
        ].includes(payment)
      )
        assert.equal(
          activate(
            db,
            "broken_hourglass",
            "101",
            { recipientId: "202" },
            () => 0,
            now - (payment === "engagement_ring" ? 3_600_000 : 100),
          ).status,
          "resolved",
        );
      if (payment !== "normal")
        addActiveBuff(
          db,
          "1",
          "202",
          payment,
          payment === "engagement_ring"
            ? JSON.stringify({ cooldownMultiplier: 0.25 })
            : null,
          null,
          1,
        );
      assert.equal(
        activate(db, "wedding_crasher", "101", {}, () => 0, now).status,
        "resolved",
      );
      const roll = reserveRoll(db, {
        guildId: "1",
        channelId: "10",
        commandMessageId: "11",
        userId: "101",
        pool: "w",
        now,
        random: () => 0,
      });
      assert.equal(publishRoll(db, roll.rollId, "12", now), true);
      const claim = {
        guildId: "1",
        channelId: "10",
        userId: "202",
        messageId: "12",
        now: now + 1,
        random: () => 0,
      };
      const outcome = claimRoll(db, claim);
      const replay = claimRoll(db, claim);
      assert.equal(outcome.status, "wedding_crashed");
      assert.equal(replay.replayed, true);
      assert.equal(replay.announcementId, outcome.announcementId);
      assert.equal(getMarriage(db, "1", 1), null);
      assert.equal(getMarriage(db, "1", 2), null);
      assert.equal(weeklyView(db, "1", "101", claim.now).score, 1);
      assert.equal(weeklyView(db, "1", "202", claim.now).score, 0);
      if (payment === "normal") {
        db.prepare("UPDATE characters SET image_url=? WHERE id=2").run(
          "https://example.com/crasher.png",
        );
        let deliveryTime = claim.now;
        const { client, messages } = announcementChannel();
        await deliverOwnershipAnnouncement(db, client, outcome.announcementId, {
          now: () => deliveryTime,
          wait: async (ms) => {
            assert.equal(ms, 3000);
            assert.equal(messages.size, 1);
            deliveryTime += ms;
          },
        });
        await deliverOwnershipAnnouncement(db, client, replay.announcementId);
        assert.equal(messages.size, 2);
        const [trigger, card] = [...messages.values()].map((data) =>
          JSON.stringify(data),
        );
        assert.match(
          trigger,
          /# Wedding Crasher struck!.*Roll.*still available/,
        );
        assert.doesNotMatch(trigger, /crasher\.png|Divorced/);
        assert.match(card, /crasher\.png.*Divorced from <@202>/);
      }
      if (payment !== "normal")
        assert.equal(
          getActiveBuffs(db, "1", "202", now).some(
            ({ buff_id }) => buff_id === payment,
          ),
          false,
        );
      assert.equal(
        getClaimStatus(db, "1", "202", now + 1).canClaim,
        payment === "double_date",
      );
      assert.equal(
        claimRoll(db, { ...claim, userId: "303" }).status,
        "married",
      );
    } finally {
      db.close();
    }
  });
}

test("a bounty refunds a failed post and shows the reward portrait and fulfillment", async () => {
  const db = openCatalog(":memory:");
  try {
    const now = Date.now();
    const [own, target] = stakes(db, [
      [1, 100, "101"],
      [2, 110, "202"],
    ]);
    db.prepare("UPDATE characters SET image_url=? WHERE id=1").run(
      "https://example.com/reward.png",
    );
    saveConfigSection(db, {
      guildId: "1",
      section: "ownershipItems",
      expectedRevision: getConfigView(db).revision,
      values: { "ownershipItems.bountyAnnouncementChannel": "99" },
    });
    const source = addItemToInventory(db, "1", "101", "bounty_board", 1, {
      now,
    }).item;
    const start = () => {
      const action = createItemAction(db, {
        guildId: "1",
        actorId: "101",
        channelId: "10",
        inventoryId: source.id,
        selections: { own, targets: [target] },
        now,
      });
      assert.equal(
        activateItemAction(db, {
          actionId: action.id,
          guildId: "1",
          actorId: "101",
          now,
        }).status,
        "offer_posting",
      );
      return action.id;
    };
    assert.equal(settleOfferPublication(db, start()).state, "canceled");
    const id = start();
    assert.equal(
      settleOfferPublication(db, id, { messageId: "20", now }).state,
      "bounty_open",
    );
    let board;
    const client = {
      channels: {
        fetch: async () => ({
          guildId: "1",
          send: async () => {},
          messages: {
            fetch: async () => ({
              edit: async (data) => {
                board = JSON.stringify(data);
              },
            }),
          },
        }),
      },
    };
    await publishOwnershipOffer(db, getItemAction(db, id), client);
    assert.match(board, /# Bounty posted!.*Wanted:.*Reward:.*reward\.png/);
    const deliver = {
      actionId: id,
      guildId: "1",
      userId: "303",
      verb: "deliver",
      now: now + 5,
    };
    assert.equal(actOnOwnershipOffer(db, deliver).status, "invalid");
    db.prepare(
      "UPDATE marriages SET owner_id=?,married_at=? WHERE character_id=?",
    ).run("303", new Date(now + 1).toISOString(), 2);
    assert.equal(actOnOwnershipOffer(db, deliver).status, "resolved");
    assert.equal(actOnOwnershipOffer(db, deliver).status, "resolved");
    assert.equal(getMarriage(db, "1", 1).ownerId, "303");
    assert.equal(getMarriage(db, "1", 2).ownerId, "101");
    await publishOwnershipOffer(db, getItemAction(db, id), client);
    assert.match(
      board,
      /# Bounty fulfilled!.*<@303> delivered.*### Reward claimed/,
    );
    assert.doesNotMatch(board, /offer-deliver|offer-cancel/);
  } finally {
    db.close();
  }
});

test("Public Auction announces new and replacement bids with portraits and renders the sold board", async () => {
  const db = openCatalog(":memory:");
  try {
    const now = Date.now();
    const [own] = stakes(db, [
      [1, 100, "101"],
      [2, 90, "202"],
      [3, 95, "202"],
    ]);
    const portrait = db.prepare("UPDATE characters SET image_url=? WHERE id=?");
    portrait.run("https://example.com/listing.png", 1);
    portrait.run("https://example.com/bid.png", 3);
    const source = addItemToInventory(db, "1", "101", "public_auction", 1, {
      now,
    }).item;
    const action = createItemAction(db, {
      guildId: "1",
      actorId: "101",
      channelId: "10",
      inventoryId: source.id,
      selections: { own },
      now,
    });
    const id = action.id;
    assert.equal(
      activateItemAction(db, {
        actionId: id,
        guildId: "1",
        actorId: "101",
        now,
      }).status,
      "offer_posting",
    );
    const published = settleOfferPublication(db, id, { messageId: "12", now });
    let board;
    const boardClient = {
      channels: {
        fetch: async () => ({
          guildId: "1",
          send: async () => {},
          messages: {
            fetch: async () => ({
              edit: async (data) => {
                board = JSON.stringify(data);
              },
            }),
          },
        }),
      },
    };
    await publishOwnershipOffer(db, published, boardClient);
    assert.match(board, /listing\.png/);
    assert.match(board, /# 🔨 Public Auction is open!/);
    assert.match(board, /Offer one of your characters to bid\./);
    const bid = (verb, value, interactionId) =>
      actOnOwnershipOffer(db, {
        actionId: id,
        guildId: "1",
        userId: "202",
        verb,
        value,
        interactionId,
        now,
      });
    const first = bid("bid", "#90", "31");
    const replacement = bid("bid", "#95", "32");
    assert.equal(bid("bid", "#95", "32").announcementId, undefined);
    assert.equal(bid("bid", "#90", "31").announcementId, undefined);
    assert.equal(getItemAction(db, id).selections._offer.bids[0].rank, 95);
    const { client, messages } = announcementChannel();
    await deliverOwnershipAnnouncement(db, client, first.announcementId);
    await deliverOwnershipAnnouncement(db, client, replacement.announcementId);
    await deliverOwnershipAnnouncement(db, client, replacement.announcementId);
    assert.equal(messages.size, 2);
    const [firstPost, replacedPost] = [...messages.values()].map((payload) =>
      JSON.stringify(payload),
    );
    assert.match(firstPost, /New bid for Character 1!/);
    assert.match(replacedPost, /Bid updated for Character 1!.*bid\.png/);
    assert.equal(bid("withdraw").status, "auction_bidding");
    assert.equal(bid("bid", "#95").status, "auction_bidding");
    expireOwnershipOffers(db, published.deadline_at);
    const choosing = getItemAction(db, id);
    await publishOwnershipOffer(db, choosing, boardClient);
    assert.match(board, /# Bidding closed/);
    assert.match(
      board,
      /<@101>, choose a winning bid for \*\*Character 1\*\*\./,
    );
    assert.match(
      board,
      new RegExp(
        `Selection closes <t:${Math.floor(choosing.deadline_at / 1000)}:R>`,
      ),
    );
    assert.match(board, /<@202> offered \*\*Character 3\*\* \(#95\)\./);
    const sale = actOnOwnershipOffer(db, {
      actionId: id,
      guildId: "1",
      userId: "101",
      verb: "accept",
      value: "202",
      now: published.deadline_at,
    });
    assert.equal(sale.status, "resolved");
    assert.equal(
      sale.message,
      "**Character 1** and **Character 3** swapped owners.",
    );
    assert.equal(getMarriage(db, "1", 1).ownerId, "202");
    assert.equal(getMarriage(db, "1", 3).ownerId, "101");
    await publishOwnershipOffer(db, getItemAction(db, id), boardClient);
    assert.match(board, /# 🔨 Sold!.*### New owners/);
    assert.doesNotMatch(board, /offer-accept|offer-cancel/);
  } finally {
    db.close();
  }
});

test("an interrupted offer post binds the existing board on recovery and spends once", async () => {
  const db = new DatabaseSync(":memory:");
  installEmptyFinalCatalog(db);
  try {
    const now = Date.now();
    const [own] = stakes(db, [
      [randomUUID(), 100, "101"],
      [randomUUID(), 110, "202"],
    ]);
    const source = addItemToInventory(db, "1", "101", "public_auction", 1, {
      now,
    }).item;
    const action = createItemAction(db, {
      guildId: "1",
      actorId: "101",
      channelId: "10",
      inventoryId: source.id,
      selections: { own },
      now,
    });
    const id = action.id;
    db.prepare("UPDATE item_actions SET message_id='prompt' WHERE id=?").run(
      id,
    );
    assert.equal(
      activateItemAction(db, {
        actionId: id,
        guildId: "1",
        actorId: "101",
        now,
      }).status,
      "offer_posting",
    );
    assert.equal(inspectCatalogRuntimeRestart(db).blockers.length, 0);
    db.prepare(
      `UPDATE item_actions SET selections_json=json_set(selections_json,'$._offer.postingUntil',deadline_at+1) WHERE id=?`,
    ).run(id);
    assert.ok(
      inspectCatalogRuntimeRestart(db).blockers.some(
        ({ id: blockedId }) => blockedId === id,
      ),
    );
    db.prepare(
      `UPDATE item_actions SET selections_json=json_set(selections_json,'$._offer.postingUntil',deadline_at) WHERE id=?`,
    ).run(id);
    let posts = 0;
    let edits = 0;
    let confirmationEdits = 0;
    let boardDeleted = false;
    const prompt = {
      edit: async (data) => {
        confirmationEdits++;
        if (confirmationEdits === 1)
          throw new Error("confirmation unavailable");
        assert.match(
          JSON.stringify(data),
          confirmationEdits === 2
            ? /View the offer.*\/12/
            : /reserved character was released/,
        );
      },
    };
    const message = {
      id: "12",
      createdTimestamp: now,
      author: { id: "777" },
      components: [{ components: [{ custom_id: `item:${id}:offer-posting` }] }],
      async edit(data) {
        edits++;
        JSON.stringify(data);
      },
    };
    const client = {
      user: { id: "777" },
      guilds: {
        cache: new Map([
          [
            "1",
            {
              members: {
                fetch: async () => {
                  throw lookupError;
                },
              },
            },
          ],
        ]),
      },
      channels: {
        fetch: async () => ({
          guildId: "1",
          send: async () => {
            posts++;
            throw new Error("duplicate board");
          },
          messages: {
            fetch: async (input) => {
              if (input === "prompt") return prompt;
              if (typeof input !== "string")
                return new Collection([["12", message]]);
              if (boardDeleted)
                throw Object.assign(new Error("missing"), { code: 10008 });
              return message;
            },
          },
        }),
      },
    };
    await assert.rejects(
      publishOwnershipOffer(db, getItemAction(db, id), client),
      /confirmation unavailable/,
    );
    assert.equal(getItemAction(db, id).state, "auction_bidding");
    assert.equal(getItemAction(db, id).selections._offer.messageId, "12");
    assert.equal(getInventory(db, "1", "101", now).length, 0);
    assert.equal(inspectCatalogRuntimeRestart(db).blockers.length, 0);
    await publishOwnershipOffer(db, getItemAction(db, id), client);
    assert.equal(posts, 0);
    assert.equal(edits, 1);
    assert.equal(confirmationEdits, 2);
    assert.equal(
      getItemAction(db, id).selections._offer.confirmationPending,
      undefined,
    );
    assert.equal(
      actOnOwnershipOffer(db, {
        actionId: id,
        guildId: "1",
        userId: "202",
        verb: "bid",
        value: "110",
        now,
      }).status,
      "auction_bidding",
    );
    expireOwnershipOffers(db, getItemAction(db, id).deadline_at);
    let receipt;
    let lookupError = new Error("gateway timeout");
    const accept = (bidderId = "202") =>
      onOwnershipOfferInteraction(
        db,
        {
          guildId: "1",
          channelId: "10",
          message: { id: "12" },
          user: { id: "101" },
          client,
          isModalSubmit: () => true,
          fields: { getTextInputValue: () => bidderId },
          deferReply: async () => {},
          editReply: async ({ content }) => {
            receipt = content;
          },
        },
        id,
        "accept",
      );
    await accept("999");
    assert.match(receipt, /no bid from that player/);
    await accept();
    assert.match(receipt, /verify server membership/);
    assert.equal(getItemAction(db, id).selections._offer.bids.length, 1);
    lookupError = Object.assign(new Error("left"), { code: 10007 });
    await accept();
    assert.match(receipt, /no longer valid/);
    assert.equal(getItemAction(db, id).selections._offer.bids.length, 0);
    boardDeleted = true;
    db.prepare("UPDATE item_actions SET delivery_pending=1 WHERE id=?").run(id);
    await publishOwnershipOffer(db, getItemAction(db, id), client);
    assert.equal(getItemAction(db, id).state, "canceled");
    assert.equal(isCharacterReserved(db, "1", own.characterId), false);
    assert.equal(getInventory(db, "1", "101", now).length, 0);
  } finally {
    db.close();
  }
});

for (const canceledDuringSend of [false, true]) {
  test(`offer publication recovers ${canceledDuringSend ? "an unbound canceled post" : "overdue unavailable history"}`, async () => {
    const db = openCatalog(":memory:");
    try {
      const now = Date.now() - (canceledDuringSend ? 0 : 120_000);
      const [own] = stakes(db, [[1, 100, "101"]]);
      const source = addItemToInventory(db, "1", "101", "public_auction", 1, {
        now,
      }).item;
      const action = createItemAction(db, {
        guildId: "1",
        actorId: "101",
        channelId: "10",
        inventoryId: source.id,
        selections: { own },
        now,
      });
      const id = action.id;
      assert.equal(
        activateItemAction(db, {
          actionId: id,
          guildId: "1",
          actorId: "101",
          now,
        }).status,
        "offer_posting",
      );
      let unavailable = !canceledDuringSend;
      let edits = 0;
      const message = {
        id: "12",
        createdTimestamp: now,
        author: { id: "777" },
        components: [{ custom_id: `item:${id}:offer-posting` }],
        async edit(data) {
          edits++;
          if (edits === 1) throw new Error("edit temporarily unavailable");
          assert.match(JSON.stringify(data), /Auction closed without a sale/);
        },
      };
      const channel = {
        guildId: "1",
        messages: {
          async fetch(input) {
            if (unavailable)
              throw Object.assign(new Error("history unavailable"), {
                code: 50013,
              });
            if (canceledDuringSend && typeof input !== "string")
              return new Collection();
            return typeof input === "string"
              ? message
              : new Collection([["12", message]]);
          },
        },
        async send() {
          assert.ok(canceledDuringSend);
          db.prepare(
            "UPDATE item_actions SET state='canceled', result_json=? WHERE id=?",
          ).run(
            JSON.stringify({ message: "Canceled during publication." }),
            id,
          );
          return message;
        },
      };
      const client = {
        user: { id: "777" },
        channels: { fetch: async () => channel },
      };
      await assert.rejects(
        publishOwnershipOffer(db, getItemAction(db, id), client),
        /unavailable/,
      );
      const pending = getItemAction(db, id);
      assert.equal(pending.delivery_pending, 1);
      assert.equal(getInventory(db, "1", "101", now).length, 1);
      if (canceledDuringSend) {
        assert.equal(pending.state, "canceled");
        assert.equal(pending.selections._offer.cleanupMessageId, "12");
        assert.equal(pending.selections._offer.messageId, undefined);
        await publishOwnershipOffer(db, pending, client);
        assert.equal(edits, 2);
        assert.equal(getItemAction(db, id).delivery_pending, 0);
      } else {
        assert.equal(pending.state, "offer_posting");
        assert.equal(pending.selections._offer.reconciliationRequired, 1);
        assert.ok(isCharacterReserved(db, "1", own.characterId));
        unavailable = false;
        message.edit = async () => {};
        await publishOwnershipOffer(db, pending, client);
        assert.equal(getItemAction(db, id).selections._offer.messageId, "12");
        assert.equal(getInventory(db, "1", "101", now).length, 0);
      }
    } finally {
      db.close();
    }
  });
}

test("Broken Hourglass spends an available normal claim once", () => {
  const db = openCatalog(":memory:");
  try {
    const now = Date.now();
    const source = addItemToInventory(
      db,
      "1",
      "101",
      "broken_hourglass",
      1,
    ).item;
    assert.equal(
      getResolvedItemDefinition(db, "1", "broken_hourglass")?.tier,
      "rare",
    );
    const action = createItemAction(db, {
      guildId: "1",
      actorId: "101",
      channelId: "10",
      inventoryId: source.id,
      selections: { recipientId: "202" },
      now,
    });
    assert.equal(action.state, "confirming");
    const request = { guildId: "1", actorId: "101", actionId: action.id, now };
    assert.equal(activateItemAction(db, request).status, "resolved");
    assert.equal(getClaimStatus(db, "1", "202", now).canClaim, false);
    assert.equal(activateItemAction(db, request).status, "resolved");
    assert.equal(
      activate(
        db,
        "broken_hourglass",
        "101",
        { recipientId: "202" },
        () => 0,
        now,
      ).status,
      "invalid",
    );
    assert.equal(getInventory(db, "1", "101", now).length, 1);
  } finally {
    db.close();
  }
});
