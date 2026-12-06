import { AFFECTION_CAP, LEGACY_APPEARANCE_GAINS } from "./affectionRules.js";
import { ownershipInteractionItems } from "./items/ownershipInteractions.js";

// Gameplay policy only. No credentials, live player state, or protocol/safety limits.
const itemIds = [
  ...ownershipInteractionItems.map(({ id }) => id),
  "fortunes_lens",
  "fortunes_recast",
  "consolation_chit",
  "chronicle_of_return",
  "shackles_of_liberation",
  "cupids_misfire",
  "hourglass_of_haste",
  "love_letter",
  "bag_of_holding",
  "four_leaf_clover",
  "rolling_fever",
  "adrenaline_rush",
  "double_date",
  "engagement_ring",
  "pinata",
  "golden_hour",
  "crown_of_the_sovereign",
  "pickpockets_hook",
  "master_key",
  "aegis_of_fidelity",
  "wish_upon_a_star",
  "franchise_passport",
  "blood_pact",
  "golden_whistle",
  "mirror_shield",
  "binoculars",
  "sirens_call",
  "alchemist",
  "chaos_exchange",
  "counterfeit_crown",
  "double_or_nothing",
  "heart_for_a_heart",
  "hostage_note",
  "severed_fate",
  "grand_masquerade",
  "kaimetsu",
  "threadbreaker",
];

const defaults = {
  rolls: { maxRolls: 7, prankRate: 0.01 },
  affection: { ...LEGACY_APPEARANCE_GAINS, ownerReclaim: 20, rollerReclaim: 5 },
  schedules: {
    rollIntervalMs: 3_600_000,
    claimIntervalMs: 10_800_000,
    dailyIntervalMs: 86_400_000,
    timezoneOffsetMinutes: 420,
  },
  weeklyEvents: {
    day: 0,
    minute: 0,
    leaderboardLength: 10,
    themeWeights: {
      steals: 1,
      affection: 1,
      wishes: 1,
      reclaims: 1,
      mystery: 1,
      franchise: 1,
    },
    extraCharges: 1,
    chargeItems: [
      "master_key",
      "pickpockets_hook",
      "cupids_misfire",
      "heart_for_a_heart",
      "hostage_note",
      "severed_fate",
      "threadbreaker",
      "rivals_wager",
      "rescue_contract",
    ],
    affectionRate: 0.3,
    affectionMinimum: 1,
    wishMultiplier: 2,
    reclaimChance: 0.5,
    vaultsPerWin: 1,
    claimChance: 0.5,
    claimAttempts: 1,
  },
  windows: {
    claimMs: 60_000,
    escapeProtectionMs: 60_000,
    escapeClaimMs: 60_000,
    reportMs: 3_600_000,
  },
  mystery: {
    enabled: true,
    oddsAnchors: [
      { rank: 20, chance: 1 },
      { rank: 50, chance: 0.8 },
      { rank: 100, chance: 0.6 },
      { rank: 200, chance: 0.4 },
      { rank: 500, chance: 0.2 },
      { rank: 1000, chance: 0.05 },
      { rank: 4000, chance: 0.005 },
      { rank: 15000, chance: 0.001 },
    ],
    introDelayMs: 5000,
    winnerDelayMs: 3000,
    wrongChoiceDelayMs: 2000,
    answerCooldownMs: 3000,
  },
  mysteryEvents: {
    doors: { enabled: true, weight: 1, durationMs: 30_000 },
    clue_reveal: {
      enabled: true,
      weight: 1,
      durationMs: 90_000,
      clueIntervalMs: 18_000,
      tagMinRank: 50,
      genreCount: 2,
      tagCount: 2,
      typoShortLength: 5,
      typoLongLength: 10,
      shortTypos: 0,
      mediumTypos: 1,
      longTypos: 2,
    },
    treasure_hunt: {
      enabled: false,
      weight: 1,
      durationMs: 120_000,
      clueTimesMs: [0, 40_000, 80_000],
    },
    greed_chamber: {
      enabled: true,
      weight: 1,
      rounds: 5,
      totals: [1, 3, 6, 10, 15],
      collapseChances: [0.1, 0.2, 0.3, 0.45, 0.67],
    },
    deadlock: { enabled: true, weight: 1, rounds: 3 },
    glass_bridge: {
      enabled: true,
      weight: 1,
      firstRoundMs: 25_000,
      laterRoundMs: 15_000,
      resultMs: 8000,
    },
    roundTiming: { firstRoundMs: 30_000, laterRoundMs: 20_000, resultMs: 8000 },
  },
  vault: {
    enabled: true,
    dropRate: 0.01,
    openTimeoutMs: 60_000,
    tierWeights: { common: 59.9, rare: 20, epic: 15, legendary: 5, "???": 0.1 },
  },
  itemExpiryDays: { common: 2, rare: 4, epic: 7, legendary: 14, "???": 30 },
  capacity: { inventoryBase: 5, inventoryMax: 8, wishlist: 7 },
  trades: { stepTimeoutMs: 180_000 },
  controls: { lifetimeMs: 3_600_000 },
  itemActions: {
    confirmationMs: 60_000,
    masqueradeConfirmationMs: 180_000,
    hostageDecisionMs: 60_000,
    doubleDecisionMs: 30_000,
    doubleWinChance: 0.5,
    hostageDivorceChance: 0.5,
    alchemistCost: 3,
    alchemistRewardWeights: { rare: 70, epic: 25, legendary: 5 },
    doubleRewardWeights: { epic: 80, legendary: 20 },
    chaosMinRankMultiplier: 0.5,
    chaosMaxRankMultiplier: 2,
    masqueradeMinRankMultiplier: 0.4,
    masqueradeTopRank: 100,
  },
  ownershipItems: {
    wagerMinRankMultiplier: 0.4,
    wagerMaxRankMultiplier: 0,
    bountyDurationMs: 172_800_000,
    bountyAnnouncementChannel: "",
    auctionBiddingMs: 600_000,
    auctionSelectionMs: 300_000,
    switchDurationMs: 259_200_000,
    sacrificeSoulbindBands: [
      { throughRank: 100, durationMs: 259_200_000 },
      { throughRank: 500, durationMs: 172_800_000 },
      { throughRank: 2000, durationMs: 86_400_000 },
      { throughRank: null, durationMs: 43_200_000 },
    ],
  },
  items: Object.fromEntries(
    itemIds.map((id) => [
      id,
      {
        rewardEligible: true,
        startingCharges: id === "golden_whistle" ? 3 : 1,
      },
    ]),
  ),
  itemEffects: {
    consolation_chit: {
      tierWeights: {
        common: 69.9,
        rare: 17.5,
        epic: 10,
        legendary: 2.5,
        "???": 0.1,
      },
    },
    chronicle_of_return: { historyWindowMs: 604_800_000 },
    threadbreaker: { divorceChance: 0.5 },
    bag_of_holding: { capacityIncrease: 1 },
    four_leaf_clover: { rolls: 5, maxRank: 1500 },
    rolling_fever: { rolls: 10, maxRank: 1500, refundRolls: 2 },
    adrenaline_rush: { durationMs: 3_600_000, allowanceMultiplier: 2 },
    double_date: { durationMs: 600_000, freeClaims: 2 },
    engagement_ring: { claims: 1, cooldownMultiplier: 0.5 },
    pinata: { rolls: 10, claimTokens: 1, maxRank: 1500 },
    crown_of_the_sovereign: { claimTokens: 3 },
    pickpockets_hook: { protectionMs: 86_400_000 },
    master_key: { protectionMs: 86_400_000 },
    aegis_of_fidelity: { protectionMs: 604_800_000 },
    wish_upon_a_star: { topCount: 3 },
    franchise_passport: { rolls: 5 },
    blood_pact: { sacrificeCount: 3 },
  },
};

function deepFreeze(value) {
  for (const child of Object.values(value))
    if (child && typeof child === "object") deepFreeze(child);
  return Object.freeze(value);
}
export const GAME_CONFIG_DEFAULTS = deepFreeze(defaults);
export const GAME_CONFIG_SECTIONS = Object.freeze(Object.keys(defaults));

function entries(value, prefix = "") {
  return Object.entries(value).flatMap(([name, child]) => {
    const key = prefix ? `${prefix}.${name}` : name;
    return child && typeof child === "object" && !Array.isArray(child)
      ? entries(child, key)
      : [[key, child]];
  });
}

// Explicit finite limits also bound portal payloads and resource usage. Arrays are validated separately.
function descriptor(key, value) {
  const common = {
    key,
    section: key.split(".")[0],
    default: value,
    guild: true,
    activationRequired: key.startsWith("schedules."),
  };
  if (key === "ownershipItems.bountyAnnouncementChannel")
    return { ...common, type: "string", guildOnly: true };
  if (key === "ownershipItems.wagerMaxRankMultiplier")
    return { ...common, type: "number", min: 0, max: 100 };
  if (key.startsWith("itemExpiryDays."))
    return { ...common, type: "integer", min: 1, max: 365 };
  if (common.section === "affection")
    return { ...common, type: "integer", min: 0, max: AFFECTION_CAP };
  const weeklyLimit = {
    day: 6,
    minute: 1439,
    leaderboardLength: 20,
    extraCharges: 1000,
    affectionMinimum: 1000,
    vaultsPerWin: 20,
    claimAttempts: 20,
  }[key.replace(/^weeklyEvents\./, "")];
  if (key.startsWith("weeklyEvents.") && weeklyLimit !== undefined) {
    return {
      ...common,
      type: "integer",
      min: key.endsWith("leaderboardLength") ? 1 : 0,
      max: weeklyLimit,
    };
  }
  if (typeof value === "boolean") return { ...common, type: "boolean" };
  if (Array.isArray(value))
    return {
      ...common,
      type: "array",
      maxLength: key.endsWith("oddsAnchors") ? 64 : 20,
    };
  if (key.endsWith("timezoneOffsetMinutes"))
    return { ...common, type: "integer", min: -840, max: 840 };
  if (
    /Rate$|Chance$|Multiplier$/.test(key) ||
    key.includes("collapseChances")
  ) {
    return {
      ...common,
      type: "number",
      min: /Multiplier$/.test(key) ? 0.001 : 0,
      max:
        /Multiplier$/.test(key) && !key.endsWith("cooldownMultiplier")
          ? 100
          : 1,
    };
  }
  if (/\.chance$/.test(key))
    return { ...common, type: "number", min: 0, max: 1 };
  if (/Weights\.|\.weight$/.test(key))
    return { ...common, type: "number", min: 0, max: 1_000_000 };
  // Stay within Node's signed 32-bit timer range (larger delays fire immediately).
  if (/Ms$/.test(key))
    return { ...common, type: "integer", min: 1, max: 2_147_483_647 };
  return {
    ...common,
    type: "integer",
    min: /Typos$/.test(key) ? 0 : 1,
    max: 1_000_000,
  };
}
export const GAME_CONFIG_REGISTRY = deepFreeze(
  Object.fromEntries(
    entries(defaults).map(([key, value]) => [key, descriptor(key, value)]),
  ),
);

export function flattenConfig(value) {
  return Object.fromEntries(entries(value));
}
export function setConfigPath(target, path, value) {
  const parts = path.split(".");
  let cursor = target;
  for (const part of parts.slice(0, -1)) cursor = cursor[part] ??= {};
  cursor[parts.at(-1)] = structuredClone(value);
}

export function validateConfigValue(key, value) {
  const rule = Object.hasOwn(GAME_CONFIG_REGISTRY, key)
    ? GAME_CONFIG_REGISTRY[key]
    : null;
  if (!rule) throw new Error(`Unknown game rule: ${key}`);
  if (key === "ownershipItems.bountyAnnouncementChannel") {
    if (typeof value !== "string" || !/^(?:[0-9]{1,20})?$/.test(value))
      throw new Error(`Invalid ${key}: expected a channel ID`);
    return value;
  }
  if (key === "weeklyEvents.chargeItems") {
    if (
      !Array.isArray(value) ||
      value.some((id) => !itemIds.includes(id) || id === "kaimetsu") ||
      new Set(value).size !== value.length
    )
      throw new Error(`Invalid ${key}`);
    return value;
  }
  if (rule.type === "array") {
    if (!Array.isArray(value) || !value.length || value.length > rule.maxLength)
      throw new Error(`Invalid ${key}`);
    if (key === "ownershipItems.sacrificeSoulbindBands") {
      let previous = 0;
      let longest = 259_200_000;
      for (const [i, band] of value.entries()) {
        const last = i === value.length - 1;
        if (
          !band ||
          Object.keys(band).sort().join(",") !== "durationMs,throughRank" ||
          (last
            ? band.throughRank !== null
            : !Number.isSafeInteger(band.throughRank) ||
              band.throughRank <= previous) ||
          !Number.isSafeInteger(band.durationMs) ||
          band.durationMs < 1 ||
          band.durationMs > longest
        )
          throw new Error(
            `Invalid ${key}: expected increasing rank endpoints, durations at most 72 hours that do not increase, and a final open band`,
          );
        previous = band.throughRank;
        longest = band.durationMs;
      }
    } else if (key === "mystery.oddsAnchors") {
      if (value.length < 2)
        throw new Error("At least two mystery odds anchors required");
      let previous;
      for (const anchor of value) {
        if (
          !anchor ||
          Object.keys(anchor).sort().join(",") !== "chance,rank" ||
          !Number.isSafeInteger(anchor.rank) ||
          anchor.rank < 1 ||
          anchor.rank > 1_000_000 ||
          !Number.isFinite(anchor.chance) ||
          anchor.chance <= 0 ||
          anchor.chance > 1 ||
          (previous &&
            (anchor.rank <= previous.rank || anchor.chance > previous.chance))
        ) {
          throw new Error("Invalid mystery odds anchors");
        }
        previous = anchor;
      }
    } else {
      for (const number of value) {
        if (
          !Number.isFinite(number) ||
          number < 0 ||
          number > (key.endsWith("collapseChances") ? 1 : 2_592_000_000) ||
          (!key.endsWith("collapseChances") && !Number.isSafeInteger(number))
        )
          throw new Error(`Invalid ${key}`);
      }
    }
  } else if (rule.type === "boolean") {
    if (typeof value !== "boolean")
      throw new Error(`Invalid ${key}: boolean required`);
  } else if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < rule.min ||
    value > rule.max ||
    (rule.type === "integer" && !Number.isSafeInteger(value))
  )
    throw new Error(`Invalid ${key}: out of range`);
  return value;
}

export function validateGameConfig(config) {
  for (const [key, value] of Object.entries(flattenConfig(config)))
    validateConfigValue(key, value);
  const {
    mysteryEvents: events,
    itemActions: actions,
    ownershipItems,
  } = config;
  if (
    ownershipItems.wagerMaxRankMultiplier &&
    ownershipItems.wagerMaxRankMultiplier <
      ownershipItems.wagerMinRankMultiplier
  )
    throw new Error(
      "Wager maximum rank multiplier must be at least its minimum, or zero for no maximum",
    );
  if (
    config.weeklyEvents &&
    !Object.values(config.weeklyEvents.themeWeights).some(
      (weight) => weight > 0,
    )
  ) {
    throw new Error("Weekly Events require a positive theme weight");
  }
  if (config.capacity.inventoryBase > config.capacity.inventoryMax)
    throw new Error("Inventory base exceeds maximum");
  if (
    config.mystery.enabled &&
    !Object.values(events).some((event) => event.enabled && event.weight > 0)
  ) {
    throw new Error(
      "Enabled mysteries require an enabled event with positive weight",
    );
  }
  for (const weights of [
    config.vault.tierWeights,
    actions.alchemistRewardWeights,
    actions.doubleRewardWeights,
  ]) {
    if (!Object.values(weights).some((weight) => weight > 0))
      throw new Error("Reward weights must have a positive total");
  }
  const itemTiers = {
    common: [
      "consolation_chit",
      "hourglass_of_haste",
      "four_leaf_clover",
      "binoculars",
    ],
    rare: [
      "cupids_misfire",
      "fortunes_lens",
      "fortunes_recast",
      "love_letter",
      "rolling_fever",
      "adrenaline_rush",
      "engagement_ring",
      "pinata",
      "golden_whistle",
      "sirens_call",
      "alchemist",
      "chaos_exchange",
      "double_or_nothing",
      "heart_for_a_heart",
    ],
    epic: [
      "counterfeit_crown",
      "chronicle_of_return",
      "bag_of_holding",
      "double_date",
      "golden_hour",
      "pickpockets_hook",
      "mirror_shield",
      "blood_pact",
      "franchise_passport",
      "hostage_note",
      "severed_fate",
    ],
    legendary: [
      "shackles_of_liberation",
      "crown_of_the_sovereign",
      "master_key",
      "aegis_of_fidelity",
      "wish_upon_a_star",
      "grand_masquerade",
      "threadbreaker",
    ],
    "???": ["kaimetsu"],
  };
  for (const { id, tier } of ownershipInteractionItems)
    itemTiers[tier].push(id);
  for (const [tier, ids] of Object.entries(itemTiers)) {
    if (
      ((config.vault.enabled && config.vault.tierWeights[tier] > 0) ||
        actions.alchemistRewardWeights[tier] > 0 ||
        actions.doubleRewardWeights[tier] > 0) &&
      !ids.some((id) => config.items[id].rewardEligible)
    )
      throw new Error(`No eligible rewards in ${tier}`);
  }
  if (
    !Object.entries(config.itemEffects.consolation_chit.tierWeights).some(
      ([tier, weight]) =>
        weight > 0 &&
        itemTiers[tier]?.some((id) => config.items[id].rewardEligible),
    )
  ) {
    throw new Error(
      "Consolation Chit requires a positive-weight eligible reward pool",
    );
  }
  if (actions.chaosMinRankMultiplier > actions.chaosMaxRankMultiplier)
    throw new Error("Invalid rank selection range");
  const greed = events.greed_chamber;
  if (
    greed.totals.length !== greed.rounds ||
    greed.collapseChances.length !== greed.rounds
  )
    throw new Error("Greed arrays must match round count");
  if (
    greed.totals.some(
      (total, i) => total < 1 || (i && total < greed.totals[i - 1]),
    )
  )
    throw new Error("Greed totals must increase");
  const times = events.treasure_hunt.clueTimesMs;
  if (
    times.length !== 3 ||
    times[0] !== 0 ||
    times.some(
      (time, i) =>
        time >= events.treasure_hunt.durationMs || (i && time <= times[i - 1]),
    )
  )
    throw new Error("Invalid treasure clue times");
  if (events.clue_reveal.clueIntervalMs * 4 >= events.clue_reveal.durationMs)
    throw new Error("Clues must fit event duration");
  if (events.clue_reveal.typoShortLength > events.clue_reveal.typoLongLength)
    throw new Error("Invalid typo length range");
  // The existing coordinator has a fixed 180s safety ceiling (not editable policy).
  for (const name of ["doors", "clue_reveal", "treasure_hunt"]) {
    if (events[name].durationMs > 180_000)
      throw new Error("Event duration exceeds safety ceiling");
  }
  for (const name of ["greed_chamber", "deadlock"]) {
    if (
      events.roundTiming.firstRoundMs +
        (events[name].rounds - 1) * events.roundTiming.laterRoundMs +
        events[name].rounds * events.roundTiming.resultMs >
      180_000
    )
      throw new Error("Rounds exceed event safety ceiling");
  }
  return config;
}
