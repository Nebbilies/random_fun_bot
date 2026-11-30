const definition = (id, name, tier, description) => ({
  id,
  name,
  tier,
  description,
  type: "item_action",
  maxCharges: 1,
});

export const ownershipInteractionItems = [
  definition(
    "rivals_wager",
    "Rival's Wager",
    "rare",
    "Stake one character against another owner's character. A coin flip transfers the losing stake to the winner.",
  ),
  definition(
    "soulmates_sacrifice",
    "Soulmate's Sacrifice",
    "rare",
    "Divorce one character to soulbind your current soulmate. Better ranks grant longer protection.",
  ),
  definition(
    "broken_hourglass",
    "Broken Hourglass",
    "rare",
    "Spend another player's available normal claim. Extra claim tokens are unaffected.",
  ),
  definition(
    "bounty_board",
    "Bounty Board",
    "epic",
    "Offer one character as a reward to a third player who acquires and delivers your target.",
  ),
  definition(
    "public_auction",
    "Public Auction",
    "epic",
    "List a character and invite the server to bid with characters of their own.",
  ),
  definition(
    "rescue_contract",
    "Rescue Contract",
    "epic",
    "Attempt to steal a selected character for another player.",
  ),
  definition(
    "inheritance",
    "Inheritance",
    "epic",
    "Name an heir for one character. A hostile item that would take them passes them to the heir and grants you a vault.",
  ),
  definition(
    "wedding_crasher",
    "Wedding Crasher",
    "epic",
    "Spend the next eligible claim on your roll without awarding the character, then attempt to divorce a random character owned by the claimant.",
  ),
  definition(
    "dead_mans_switch",
    "Dead Man's Switch",
    "legendary",
    "Block eligible harmful items against your harem throughout the effect. Each block attempts to divorce a random character owned by the attacker.",
  ),
];
