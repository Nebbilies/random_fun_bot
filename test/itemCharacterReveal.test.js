import assert from "node:assert/strict";
import { test } from "node:test";
import { openCatalog } from "../lib/catalogDb.js";
import {
  immediateActionCards,
  itemCharacterResult,
} from "../lib/itemCharacterPresentation.js";
import {
  characterRevealPlan,
  publishItemCharacterReveal,
} from "../lib/itemCharacterReveal.js";

function fixture(t, kind = "chaos_exchange") {
  const db = openCatalog(":memory:");
  t.after(() => db.close());
  db.exec(
    "INSERT INTO characters(id,rank,favourites,name_full) VALUES(1,10,20,'Secret Reward')",
  );
  const action = {
    kind,
    state: "resolved",
    actor_id: "101",
    selections: {},
    result: { character: { id: 1 }, message: "Received Secret Reward." },
  };
  const events = [];
  const message = {
    id: "10",
    edit: async (data) => {
      events.push(JSON.stringify(data));
    },
  };
  const channel = {
    send: async (data) => {
      events.push(JSON.stringify(data));
      return message;
    },
  };
  const saveProgress = (step) => {
    action.selections._ui = { itemRevealStep: step };
  };
  const wait = async (ms) => {
    assert.equal(ms, 3000);
    events.push("wait");
  };
  return { db, action, events, message, channel, saveProgress, wait };
}
for (const kind of ["chaos_exchange", "pickpockets_hook", "wish_upon_a_star"])
  test(`${kind} hides identity until final card`, async (t) => {
    const f = fixture(t, kind);
    await publishItemCharacterReveal(f);
    assert.equal(f.events.length, 5);
    assert.ok(!f.events[0].includes("Secret Reward"));
    assert.equal(f.events[1], "wait");
    assert.ok(!f.events[2].includes("Secret Reward"));
    assert.equal(f.events[3], "wait");
    assert.match(f.events[4], /Secret Reward/);
    assert.equal(f.action.selections._ui.itemRevealStep, 3);
  });
test("Pickpocket's Hook reveal credits the Inheritance recipient", async (t) => {
  const f = fixture(t, "pickpockets_hook");
  Object.assign(f.action.result, {
    inherited: true,
    recipientId: "303",
    message: "Secret Reward passed to <@303> through Inheritance.",
  });
  await publishItemCharacterReveal(f);
  assert.doesNotMatch(f.events[2], /has stolen|Secret Reward|<@303>/);
  assert.match(f.events[4], /Passed to <@303> through Inheritance/);
  assert.doesNotMatch(f.events[4], /Married by <@101>/);
});

test("Aegis shows the portrait, owner and committed expiry in one immediate card", (t) => {
  const { db, action } = fixture(t, "aegis_of_fidelity");
  db.exec(
    "UPDATE characters SET image_url='https://example.com/portrait.png' WHERE id=1",
  );
  action.result.protectedUntil = 95623;
  assert.equal(characterRevealPlan(action), null);
  const cards = immediateActionCards(action);
  assert.equal(cards.length, 1);
  const encoded = JSON.stringify(itemCharacterResult(db, { cards }));
  assert.match(encoded, /portrait\.png/);
  assert.match(encoded, /<@101>/);
  assert.match(encoded, /<t:95:F>/);
});

test("failed final card resumes without rerolling or repeating teaser", async (t) => {
  const f = fixture(t);
  const edit = f.message.edit;
  f.message.edit = async (data) => {
    if (JSON.stringify(data).includes("Secret Reward")) throw Error("offline");
    return edit(data);
  };
  await assert.rejects(publishItemCharacterReveal(f), /offline/);
  assert.equal(f.action.selections._ui.itemRevealStep, 2);
  f.events.length = 0;
  f.message.edit = edit;
  await publishItemCharacterReveal(f);
  assert.equal(f.events.length, 2);
  assert.match(f.events[1], /Secret Reward/);
});
test("deleted completed reveal restores final card without suspense", async (t) => {
  const f = fixture(t);
  f.message = null;
  f.action.selections._ui = { itemRevealStep: 3 };
  await publishItemCharacterReveal(f);
  assert.equal(f.events.length, 1);
  assert.match(f.events[0], /Secret Reward/);
});
test("Hostage Gamble reveals only the committed loser with divorce wording", async (t) => {
  const f = fixture(t, "hostage_note");
  f.action.result = {
    choice: "gamble",
    loser: { characterId: 1, ownerId: "202" },
    message:
      "Secret Reward was divorced. The item user's character remains owned.",
  };
  await publishItemCharacterReveal(f);
  assert.ok(!f.events[0].includes("Secret Reward"));
  assert.match(f.events[2], /victim’s nominated character keep their bond/);
  assert.match(f.events[2], /item user’s character is safe/);
  assert.match(f.events[4], /Divorced from <@202>/);
  assert.ok(!f.events[4].includes("Married by"));
  f.action.result.choice = "exchange";
  assert.equal(characterRevealPlan(f.action), null);
});

test("Hostage survival uses the same anticipation without promising a divorce", async (t) => {
  const f = fixture(t, "hostage_note");
  f.action.result = {
    choice: "gamble",
    loser: null,
    message:
      "Secret Reward escaped divorce. Both characters remain with their owners.",
  };
  await publishItemCharacterReveal(f);
  assert.equal(f.events.length, 5);
  assert.ok(!f.events[0].includes("Secret Reward"));
  assert.match(f.events[2], /keep their bond/);
  assert.match(f.events[4], /escaped divorce/);
  assert.ok(!f.events[4].includes("Divorced from"));
});

test("Siren and deterministic activations have no staged reveal", () => {
  for (const kind of [
    "sirens_call",
    "blood_pact",
    "master_key",
    "heart_for_a_heart",
    "severed_fate",
    "counterfeit_crown",
  ]) {
    assert.equal(
      characterRevealPlan({
        kind,
        state: "resolved",
        result: { character: { id: 1 } },
      }),
      null,
    );
  }
});
