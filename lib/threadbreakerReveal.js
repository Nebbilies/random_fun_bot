import { setTimeout as delay } from "node:timers/promises";
import { MessageFlags, escapeMarkdown } from "discord.js";
import {
  itemCharacterCard,
  itemText,
  itemNoMentions,
} from "./itemCharacterPresentation.js";
import { itemUseFeedback } from "./affectionPresentation.js";
import {
  kickOwnershipAnnouncement,
  releaseOwnershipAnnouncement,
  switchAnnouncementId,
} from "./ownershipAnnouncements.js";

const text = (content) => ({
  flags: MessageFlags.IsComponentsV2,
  components: [itemText(content)],
  allowedMentions: itemNoMentions,
});

export async function publishThreadbreakerReveal({
  db,
  action,
  channel,
  client = { channels: { fetch: async () => channel } },
  saveProgress,
  wait = delay,
}) {
  let progress = {
    index: 0,
    stage: "header",
    ...action.selections._ui?.threadbreakerReveal,
  };
  const save = (patch) => {
    progress = { ...progress, ...patch };
    saveProgress(progress);
  };
  const releasedOwners = new Set();
  const release = (target) => {
    if (!target.switchProtected || releasedOwners.has(target.ownerId)) return;
    releasedOwners.add(target.ownerId);
    const id = switchAnnouncementId(action.guild_id, action.id, target.ownerId);
    releaseOwnershipAnnouncement(db, id);
    kickOwnershipAnnouncement(db, client, id);
  };
  for (const target of action.result.visited.slice(0, progress.index))
    release(target);
  if (progress.stage === "header") {
    await channel.send(
      text(
        itemUseFeedback(
          `# <@${action.actor_id}> has used Threadbreaker! 🥀\n**Franchise:** ${escapeMarkdown(action.result.franchise.name)}`,
          action.result,
        ),
      ),
    );
    save({ stage: "suspense" });
  }
  while (progress.index < action.result.visited.length) {
    const target = action.result.visited[progress.index];
    const card = (verdict) => ({
      flags: MessageFlags.IsComponentsV2,
      components: [
        itemCharacterCard(
          db,
          { ...target, snapshotRank: true },
          `${verdict}\nBond with <@${target.ownerId}>`,
        ),
      ],
      allowedMentions: itemNoMentions,
    });
    if (progress.stage === "suspense") {
      await wait(3000);
      const message = await channel.send(card("Their bond hangs by a thread…"));
      save({ stage: "verdict", messageId: message.id });
    }
    if (progress.stage === "verdict") {
      await wait(3000);
      let message;
      try {
        message = await channel.messages.fetch(progress.messageId);
      } catch (error) {
        if (error.code !== 10008) throw error;
      }
      const data = card(
        target.recipientId
          ? `Passed to <@${target.recipientId}> through Inheritance.`
          : target.switchProtected
            ? "🛡️ Blocked by Dead Man’s Switch."
            : target.divorced
              ? "💔 Divorced"
              : "✨ Spared. The chain ends.",
      );
      if (message) await message.edit(data);
      else await channel.send(data);
      save({ index: progress.index + 1, stage: "suspense", messageId: null });
      release(target);
    }
  }
  if (progress.stage !== "done") {
    const counts = new Map();
    for (const { announcementId, message } of action.result.retaliation ?? [])
      if (!announcementId && message)
        counts.set(message, (counts.get(message) ?? 0) + 1);
    const chunks = ["## The chain ended!"];
    for (const [message, count] of counts) {
      const line = (count === 1 ? message : `${count} × ${message}`).slice(
        0,
        3900,
      );
      if (chunks.at(-1).length + line.length + 1 > 3900) chunks.push(line);
      else chunks[chunks.length - 1] += `\n${line}`;
    }
    for (
      let index = progress.endingIndex ?? 0;
      index < chunks.length;
      index++
    ) {
      await channel.send(text(chunks[index]));
      save({ endingIndex: index + 1 });
    }
    save({ stage: "done" });
  }
}
