export const goldenWhistle = {
  id: "golden_whistle",
  name: "Golden Whistle",
  tier: "rare",
  description:
    "**Automatically reclaims** your character when the owner-only reclaim window ends if you have not reclaimed them. Has 3 charges.",
  type: "passive",
  maxCharges: 3,

  execute() {
    return {
      success: false,
      message:
        "**Golden Whistle** is a passive item and activates automatically when the owner-only reclaim window ends if you have not reclaimed the character.",
    };
  },
};
