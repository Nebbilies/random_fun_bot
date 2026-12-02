import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  escapeMarkdown,
} from "discord.js";
import { itemNoMentions, itemText } from "./itemCharacterPresentation.js";
import { itemUseFeedback } from "./affectionPresentation.js";

export function kaimetsuRecap(action, page) {
  const sections = new Map();
  for (const character of action.result.divorced) {
    const { ownerId } = character;
    if (!sections.has(ownerId)) sections.set(ownerId, []);
    sections.get(ownerId).push(character);
  }
  const pages = [""];
  for (const [ownerId, characters] of sections) {
    const heading = `### <@${ownerId}>`;
    characters.sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
    let prefix = `${pages.at(-1) ? "\n\n" : ""}${heading}\n`;
    for (const { rank, name } of characters) {
      const line = `${rank == null ? "Unranked" : `#${rank}`} ${escapeMarkdown(name.replace(/\s+/g, " ").slice(0, 1000))}`;
      if (pages.at(-1).length + prefix.length + line.length > 3000) {
        pages.push("");
        prefix = `${heading}\n`;
      }
      pages[pages.length - 1] += prefix + line;
      prefix = "\n";
    }
  }
  if (!Number.isSafeInteger(page) || page < 0 || page >= pages.length)
    return null;

  const summary = itemUseFeedback(action.result.message, action.result);
  const components = [itemText(`# Kaimetsu\n${summary}\n\n${pages[page]}`)];
  if (pages.length > 1) {
    const controls = [
      {
        destination: Math.max(0, page - 1),
        label: "Previous",
        disabled: page === 0,
      },
      {
        destination: Math.min(pages.length - 1, page + 1),
        label: "Next",
        disabled: page === pages.length - 1,
      },
    ];
    components.push(itemText(`-# Page ${page + 1} of ${pages.length}`));
    components.push(
      new ActionRowBuilder().addComponents(
        ...controls.map(({ destination, label, disabled }) =>
          new ButtonBuilder()
            .setCustomId(`item:${action.id}:kaimetsu-page-${destination}`)
            .setLabel(label)
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(disabled),
        ),
      ),
    );
  }
  return {
    flags: MessageFlags.IsComponentsV2,
    components,
    allowedMentions: itemNoMentions,
  };
}
