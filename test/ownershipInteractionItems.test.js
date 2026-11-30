import assert from "node:assert/strict";
import { test } from "node:test";
import { openCatalog } from "../lib/catalogDb.js";
import { getResolvedItemDefinition } from "../lib/itemRoster.js";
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
  settleOfferPublication,
} from "../lib/ownershipOffers.js";
import { getConfigView, saveConfigSection } from "../lib/gameConfig.js";
import { confirmSoulmate } from "../lib/characterAffection.js";
import { claimRoll, publishRoll, reserveRoll } from "../lib/characterRolls.js";
import { getItemAction } from "../lib/itemActionStorage.js";
import { isCharacterReserved } from "../lib/characterAvailability.js";
import { inspectCatalogRuntimeRestart } from "../lib/catalogRuntimeRecovery.js";
import { publishOwnershipOffer } from "../lib/ownershipOfferRuntime.js";
import { Collection } from "discord.js";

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
        for (const target of [own, ...targets.slice(switches)])
          assert.notEqual(
            getMarriage(db, "1", target.characterId).ownerId,
            target.ownerId,
          );
      }
      if (switches === 1 || switches === 2)
        assert.equal(getMarriage(db, "1", 5), null);
    } finally {
      db.close();
    }
  });
}

test("Inheritance redirects hostile divorce and reserves one vault for the former owner", () => {
  const db = new DatabaseSync(":memory:");
  installEmptyFinalCatalog(db);
  try {
    const id = randomUUID();
    const [own] = stakes(db, [[id, 100, "202"]]);
    assert.equal(
      activate(db, "inheritance", "202", { own, recipientId: "303" }).status,
      "resolved",
    );
    assert.equal(
      activate(db, "severed_fate", "101", { targets: [own] }).status,
      "resolved",
    );
    assert.equal(getMarriage(db, "1", id).ownerId, "303");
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
  test(`Wedding Crasher spends ${payment} once and leaves the roll open`, () => {
    const db = openCatalog(":memory:");
    try {
      const now = 1_800_003_600_000;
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
      assert.equal(claimRoll(db, claim).status, "wedding_crashed");
      assert.equal(claimRoll(db, claim).replayed, true);
      assert.equal(getMarriage(db, "1", 1), null);
      assert.equal(getMarriage(db, "1", 2), null);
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

test("a bounty refunds a failed post and only pays once to a qualifying third player", () => {
  const db = openCatalog(":memory:");
  try {
    const now = Date.now();
    const [own, target] = stakes(db, [
      [1, 100, "101"],
      [2, 110, "202"],
    ]);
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
  } finally {
    db.close();
  }
});

test("Public Auction reserves its listing while bids can be withdrawn or replaced", () => {
  const db = openCatalog(":memory:");
  try {
    const now = Date.now();
    const [own] = stakes(db, [
      [1, 100, "101"],
      [2, 90, "202"],
      [3, 95, "202"],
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
    const bid = (verb, value) =>
      actOnOwnershipOffer(db, {
        actionId: id,
        guildId: "1",
        userId: "202",
        verb,
        value,
        now,
      });
    assert.equal(bid("bid", "#90").status, "auction_bidding");
    assert.equal(bid("withdraw").status, "auction_bidding");
    assert.equal(bid("bid", "#95").status, "auction_bidding");
    assert.equal(
      actOnOwnershipOffer(db, {
        actionId: id,
        guildId: "1",
        userId: "101",
        verb: "accept",
        value: "202",
        now: published.deadline_at,
      }).status,
      "resolved",
    );
    assert.equal(getMarriage(db, "1", 1).ownerId, "202");
    assert.equal(getMarriage(db, "1", 3).ownerId, "101");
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
    let posts = 0;
    let edits = 0;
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
      channels: {
        fetch: async () => ({
          guildId: "1",
          send: async () => {
            posts++;
            throw new Error("duplicate board");
          },
          messages: {
            fetch: async (input) =>
              typeof input === "string"
                ? message
                : new Collection([["12", message]]),
          },
        }),
      },
    };
    await publishOwnershipOffer(db, getItemAction(db, id), client);
    assert.equal(getItemAction(db, id).state, "auction_bidding");
    assert.equal(getItemAction(db, id).selections._offer.messageId, "12");
    assert.equal(getInventory(db, "1", "101", now).length, 0);
    assert.equal(inspectCatalogRuntimeRestart(db).blockers.length, 0);
    await publishOwnershipOffer(db, getItemAction(db, id), client);
    assert.equal(posts, 0);
    assert.equal(edits, 2);
  } finally {
    db.close();
  }
});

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
