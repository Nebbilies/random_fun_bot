import {
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  escapeMarkdown,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  TextDisplayBuilder,
} from "discord.js";
import { characterMainFranchises } from "../../lib/characterSeries.js";
import { formatNumber } from "../../lib/formatNumber.js";
import { mirrorShieldResult } from "../../lib/items/mirrorShield.js";

/** @typedef {{phase: 'protected' | 'public', ownerId: string, protectedUntil?: number | null,
 *   ping?: boolean, outcome?: string | null, winnerId?: string | null}} EscapeCard */
/** @typedef {{userIds: string[], ping?: boolean}} WishMark */

/**
 * @param {EscapeCard | null} [escape]
 * @param {WishMark | null} [wishes] matching wishlist players, rendered as one line above the card
 * @param {{version: number, result: string, characterId: string | number, formerOwnerId: string, marriageId: number, ping?: boolean, shieldConserved?: boolean, retaliation?: {announcementId?: string | null}} | null} [cupidsMisfire]
 */
export function rollCard(
  character,
  image,
  remaining,
  escape = null,
  wishes = null,
  cupidsMisfire = null,
) {
  const wishedBy = wishes?.userIds ?? [];
  const franchises = characterMainFranchises(character, 180, escapeMarkdown);
  const container = new ContainerBuilder()
    .setAccentColor(
      escape?.outcome === "married"
        ? 0x8b4513
        : wishedBy.length
          ? 0x57f287
          : escape?.phase === "protected"
            ? 0x9b59b6
            : 0xe91e63,
    )
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `# ${escapeMarkdown(character.name_full)}`,
      ),
      ...(franchises
        ? [new TextDisplayBuilder().setContent(franchises.text)]
        : []),
      new TextDisplayBuilder().setContent(
        `**Rank:** #${formatNumber(character.rank)}`,
      ),
    );
  if (image?.url)
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder()
          .setURL(image.url)
          .setDescription(character.name_full),
      ),
    );
  // Recovery has no durable historical allowance count; do not invent one.
  if (remaining != null)
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `-# ${remaining} roll${remaining === 1 ? "" : "s"} left`,
      ),
    );
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      `-# ${escapeMarkdown(character.name_full)}`,
    ),
  );
  container.addActionRowComponents((row) =>
    row.addComponents(
      new ButtonBuilder()
        .setCustomId("roll:report")
        .setLabel("Report tag")
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId("roll:gender-report")
        .setLabel("Report gender")
        .setStyle(ButtonStyle.Secondary),
    ),
  );
  const components = [
    ...(cupidsMisfire && !cupidsMisfire.retaliation?.announcementId
      ? [
          new TextDisplayBuilder().setContent(
            misfireText(character, cupidsMisfire),
          ),
        ]
      : []),
    ...(escape
      ? [new TextDisplayBuilder().setContent(escapeText(character, escape))]
      : []),
    ...(wishedBy.length
      ? [new TextDisplayBuilder().setContent(wishText(wishedBy))]
      : []),
    container,
  ];
  return {
    flags: MessageFlags.IsComponentsV2,
    components,
    allowedMentions: {
      parse: [],
      repliedUser: false,
      users: [
        ...new Set([
          ...(escape?.ping ? [escape.ownerId] : []),
          ...(cupidsMisfire?.ping ? [cupidsMisfire.formerOwnerId] : []),
          ...(wishes?.ping === false ? [] : wishedBy),
        ]),
      ],
    },
  };
}

function misfireText(character, effect) {
  if (effect.retaliation)
    return `🛡️ **Cupid's Misfire blocked by Dead Man’s Switch**\n${effect.retaliation.message}`;
  if (effect.result === "inherited")
    return `**${escapeMarkdown(character.name_full)}** passed to <@${effect.recipientId}> through Inheritance.`;
  if (effect.result === "negated")
    return `♡ **Cupid's Misfire negated**\nThe owner's soulmate prevented the forced divorce. The armed Misfire was exhausted; the ordinary escape attempt continues.`;
  if (effect.result === "blocked")
    return mirrorShieldResult(
      "Cupid's Misfire",
      effect.formerOwnerId,
      Boolean(effect.shieldConserved),
    );
  return `💔 **Cupid's Misfire**\n**${escapeMarkdown(character.name_full)}** has been forcibly divorced from <@${effect.formerOwnerId}>.\nAnyone with an available claim can marry them now—including their former owner.`;
}

function wishText(userIds) {
  return `⭐ ${userIds.map((userId) => `<@${userId}>`).join(", ")}'s Wish`;
}

function escapeText(character, escape) {
  const name = `**${escapeMarkdown(character.name_full)}**`;
  const gender = String(character.gender ?? "")
    .trim()
    .toLowerCase();
  const pronoun =
    gender === "female" ? "her" : gender === "male" ? "him" : "them";
  if (escape.outcome === "reclaimed")
    return `**Reclaimed** — <@${escape.ownerId}> reclaimed ${name}!`;
  if (escape.outcome === "married")
    return `**Married** — <@${escape.winnerId}> has married ${name}!`;
  if (escape.outcome === "expired")
    return `**Expired** — ${name}'s ownership is unchanged.`;
  if (escape.outcome)
    return `**Canceled** — ${name}'s escape attempt has ended.`;
  if (escape.phase === "public")
    return `${name} has left the harem! Anyone can now marry ${pronoun}!`;
  return (
    `<@${escape.ownerId}> ${name} tries to leave your harem! You have 60 seconds to reclaim ${pronoun} before anyone else can marry ${pronoun}!\n` +
    `-# Reclaim before <t:${Math.floor(escape.protectedUntil / 1000)}:R>.`
  );
}
