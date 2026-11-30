import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  RESTJSONErrorCodes,
  TextDisplayBuilder,
  SnowflakeUtil,
  TextInputBuilder,
  TextInputStyle,
  escapeMarkdown,
} from "discord.js";
import {
  actOnOwnershipOffer,
  cancelMissingOwnershipBoard,
  isOwnershipOffer,
  settleOfferPublication,
} from "./ownershipOffers.js";
import { getItemAction } from "./itemActionStorage.js";
import {
  MEMBERSHIP_UNAVAILABLE,
  refreshOwnershipItemMember,
} from "./ownershipItemMembers.js";
import { itemCharacterCard } from "./itemCharacterPresentation.js";
import { kickOwnershipAnnouncement } from "./ownershipAnnouncements.js";

const controls = (action, verb) => `item:${action.id}:offer-${verb}`;
const noMentions = { parse: [] };
const PAGE_SIZE = 12;
const boundedName = (name) => escapeMarkdown(String(name ?? "").slice(0, 85));

function board(db, action, page = 0) {
  const offer = action.selections._offer;
  const bounty = action.kind === "bounty_board";
  const posting = action.state === "offer_posting";
  const choosing = action.state === "auction_selecting";
  const open = ["bounty_open", "auction_bidding", "auction_selecting"].includes(
    action.state,
  );
  const listed = `**${boundedName(offer.own.name)}**`;
  const result = action.result;
  const title =
    action.state === "resolved"
      ? bounty
        ? "Bounty fulfilled!"
        : "🔨 Sold!"
      : action.state === "expired" || action.state === "canceled"
        ? bounty
          ? `Bounty ${action.state}`
          : "Auction closed without a sale"
        : posting
          ? bounty
            ? "Bounty Board"
            : "Public Auction"
          : bounty
            ? "Bounty posted!"
            : choosing
              ? "Bidding closed"
              : "🔨 Public Auction is open!";
  let description = `# ${title}`;
  if (action.state === "resolved" && result?.recipientId) {
    const offered = `**${boundedName((bounty ? result.delivered : result.winningBid).name)}**`;
    description += bounty
      ? `\n<@${result.recipientId}> delivered ${offered} to <@${action.actor_id}>.\n### Reward claimed\n<@${result.recipientId}> received ${listed}.`
      : `\n<@${result.recipientId}> won ${listed} with a bid of ${offered}.\n### New owners\n${listed} → <@${result.recipientId}>\n${offered} → <@${action.actor_id}>`;
  } else if (result?.message) {
    description += `\n${result.message}`;
  } else if (bounty) {
    description += `\n**Wanted:** ${boundedName(offer.target.name)} (#${offer.target.rank})\n**Reward:** ${listed} (#${offer.own.rank}), offered by <@${action.actor_id}>.`;
  } else if (choosing) {
    description += `\n<@${action.actor_id}>, choose a winning bid for ${listed}.`;
  } else {
    description += `\n<@${action.actor_id}> put ${listed} (#${offer.own.rank}) up for auction.`;
    if (!posting) description += " Offer one of your characters to bid.";
  }
  if (open)
    description += `\n${choosing ? "Selection closes" : action.state === "auction_bidding" ? "Bidding closes" : "Deadline"} <t:${Math.floor(action.deadline_at / 1000)}:R>.`;
  if (posting) description += "\nPreparing this offer…";
  const pages = Math.ceil(offer.bids.length / PAGE_SIZE);
  page = Math.max(0, Math.min(page, pages - 1));
  if (!bounty && open)
    description += offer.bids.length
      ? "\n\n" +
        offer.bids
          .slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
          .map(
            (bid) =>
              `<@${bid.ownerId}> offered **${boundedName(bid.name)}** (#${bid.rank}).`,
          )
          .join("\n")
      : "\nNo bids yet.";
  const container = new ContainerBuilder().addTextDisplayComponents(
    new TextDisplayBuilder().setContent(description),
  );
  const button = (verb, label, disabled = false) =>
    new ButtonBuilder()
      .setCustomId(controls(action, verb))
      .setLabel(label)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled);
  const add = (...buttons) =>
    container.addActionRowComponents(
      new ActionRowBuilder().addComponents(...buttons),
    );
  if (posting) add(button("posting", "Publishing", true));
  if (action.state === "bounty_open")
    add(button("deliver", "Deliver target"), button("cancel", "Cancel bounty"));
  if (action.state === "auction_bidding")
    add(
      button("bid", "Place or replace bid"),
      button("withdraw", "Withdraw my bid"),
    );
  if (action.state === "auction_selecting")
    add(button("accept", "Choose winner"), button("cancel", "Reject all bids"));
  if (!bounty && open && pages > 1)
    add(
      button(
        `page-${Math.max(0, page - 1)}-previous`,
        "Previous bids",
        page === 0,
      ),
      button(`page-${page + 1}-next`, "Next bids", page + 1 >= pages),
    );
  return {
    flags: MessageFlags.IsComponentsV2,
    components: [
      container,
      ...(posting || open
        ? [
            itemCharacterCard(
              db,
              offer.own,
              bounty ? "Bounty reward" : "Auction listing",
            ),
          ]
        : []),
    ],
    allowedMentions: noMentions,
  };
}

function definitiveFailure(error) {
  return [
    RESTJSONErrorCodes.UnknownChannel,
    RESTJSONErrorCodes.MissingAccess,
    RESTJSONErrorCodes.MissingPermissions,
    RESTJSONErrorCodes.InvalidFormBodyOrContentType,
  ].includes(error?.code);
}

function hasPostingMarker(message, client, action) {
  if (message.author?.id !== client.user?.id) return false;
  const contains = (component) =>
    (component.customId ?? component.custom_id) ===
      controls(action, "posting") || component.components?.some(contains);
  return message.components?.some(contains);
}

async function findPublishedOffer(channel, client, action) {
  const offer = action.selections._offer;
  const startedAt =
    offer.postingUntil - action.selections._rules.confirmationMs;
  // The post may have succeeded before its ID was committed. Look through the
  // publication window instead of assuming it still appears on the newest page.
  let before;
  if (Date.now() > offer.postingUntil + 60_000)
    before = SnowflakeUtil.generate({
      timestamp: offer.postingUntil + 60_000,
    }).toString();
  for (;;) {
    const messages = await channel.messages.fetch({
      limit: 100,
      ...(before ? { before } : {}),
    });
    const found = messages.find((message) =>
      hasPostingMarker(message, client, action),
    );
    if (found) return found;
    const oldest = messages.last();
    if (
      messages.size < 100 ||
      !oldest ||
      oldest.createdTimestamp < startedAt ||
      oldest.id === before
    )
      return null;
    before = oldest.id;
  }
}

const inFlight = new WeakMap();

function markHistoryUnresolved(db, id) {
  const marked = db
    .prepare(
      `
    UPDATE item_actions SET selections_json=json_set(selections_json,'$._offer.reconciliationRequired',1)
    WHERE id=? AND state='offer_posting'
    AND json_extract(selections_json,'$._offer.reconciliationRequired') IS NULL
  `,
    )
    .run(id);
  if (marked.changes)
    console.warn("Ownership offer awaiting history reconciliation:", id);
}

export async function publishOwnershipOffer(db, action, client) {
  let busy = inFlight.get(db);
  if (!busy) inFlight.set(db, (busy = new Set()));
  if (busy.has(action.id)) return;
  busy.add(action.id);
  try {
    try {
      if (action.delivery_pending) await publishBoard(db, action, client);
    } finally {
      const current = getItemAction(db, action.id);
      if (
        current &&
        current.state !== "offer_posting" &&
        current.selections._offer?.confirmationPending
      )
        await publishConfirmation(db, current, client);
    }
  } finally {
    busy.delete(action.id);
  }
}

async function publishBoard(db, action, client) {
  const offer = action.selections._offer;
  if (!offer) return;
  const isPosting = action.state === "offer_posting";
  let channel;
  try {
    channel = await client.channels.fetch(offer.channelId);
  } catch (error) {
    if (
      isPosting &&
      Date.now() >= offer.postingUntil &&
      error?.code !== RESTJSONErrorCodes.UnknownChannel
    ) {
      markHistoryUnresolved(db, action.id);
      throw error;
    }
    if (
      action.state === "canceled" &&
      offer.cleanupMessageId &&
      error?.code !== RESTJSONErrorCodes.UnknownChannel
    )
      throw error;
    if (!definitiveFailure(error)) throw error;
  }
  if (!channel?.send || channel.guildId !== action.guild_id) {
    if (isPosting) settleOfferPublication(db, action.id);
    else if (offer.messageId)
      cancelMissingOwnershipBoard(db, action.id, offer.messageId);
    clearPending(db, action.id);
    return;
  }
  if (isPosting) {
    let message;
    // On recovery, use the public marker even after Discord's nonce window has elapsed.
    try {
      message = await findPublishedOffer(channel, client, action);
    } catch (error) {
      if (Date.now() >= offer.postingUntil) {
        markHistoryUnresolved(db, action.id);
        throw error;
      }
      if (!definitiveFailure(error)) throw error;
      settleOfferPublication(db, action.id);
      clearPending(db, action.id);
      return;
    }
    try {
      if (!message && Date.now() < offer.postingUntil)
        message = await channel.send({
          ...board(db, action),
          nonce: action.id.replaceAll("-", "").slice(0, 24),
          enforceNonce: true,
        });
    } catch (error) {
      if (!definitiveFailure(error)) throw error;
    }
    action = settleOfferPublication(db, action.id, {
      messageId: message?.id,
      now: message?.createdTimestamp ?? Date.now(),
    });
    if (action?.selections._offer.messageId !== message?.id || !message) {
      if (message && action?.selections._offer.cleanupMessageId)
        await cleanCanceledBoard(db, channel, action, message);
      else if (message && !action) await message.delete();
      else clearPending(db, action?.id);
      return;
    }
    await message.edit(board(db, action));
    acknowledgeBoard(db, action);
    return;
  }
  if (!offer.messageId) {
    if (
      action.state === "canceled" &&
      (offer.cleanupMessageId || action.deadline_at === offer.postingUntil)
    ) {
      await cleanCanceledBoard(
        db,
        channel,
        action,
        offer.cleanupMessageId
          ? null
          : await findPublishedOffer(channel, client, action),
      );
      return;
    }
    clearPending(db, action.id);
    return;
  }
  try {
    const message = await channel.messages.fetch(offer.messageId);
    const rendered = getItemAction(db, action.id);
    if (!rendered) return;
    await message.edit(board(db, rendered));
    acknowledgeBoard(db, rendered);
  } catch (error) {
    if (error?.code !== RESTJSONErrorCodes.UnknownMessage) throw error;
    if (!cancelMissingOwnershipBoard(db, action.id, offer.messageId))
      clearPending(db, action.id);
  }
}

async function cleanCanceledBoard(db, channel, action, message) {
  try {
    const id = action.selections._offer.cleanupMessageId;
    const posted = message ?? (id ? await channel.messages.fetch(id) : null);
    if (posted) await posted.edit(board(db, action));
  } catch (error) {
    if (error?.code !== RESTJSONErrorCodes.UnknownMessage) throw error;
  }
  acknowledgeBoard(db, action);
}

async function publishConfirmation(db, action, client) {
  const offer = action.selections._offer;
  try {
    const channel = await client.channels.fetch(action.channel_id);
    const message = await channel.messages.fetch(action.message_id);
    const content = offer.messageId
      ? `[View the offer](https://discord.com/channels/${action.guild_id}/${offer.channelId}/${offer.messageId}).`
      : (action.result?.message ?? "The offer is unavailable.");
    await message.edit({
      flags: MessageFlags.IsComponentsV2,
      components: [
        new ContainerBuilder().addTextDisplayComponents(
          new TextDisplayBuilder().setContent(content),
        ),
      ],
      allowedMentions: noMentions,
    });
  } catch (error) {
    if (
      error?.code !== RESTJSONErrorCodes.UnknownMessage &&
      error?.code !== RESTJSONErrorCodes.UnknownChannel
    )
      throw error;
  }
  db.prepare(
    `
    UPDATE item_actions SET selections_json=json_remove(selections_json,'$._offer.confirmationPending')
    WHERE id=? AND state=? AND selections_json=?
  `,
  ).run(action.id, action.state, JSON.stringify(action.selections));
}

function clearPending(db, id) {
  if (id)
    db.prepare("UPDATE item_actions SET delivery_pending=0 WHERE id=?").run(id);
}

function acknowledgeBoard(db, action) {
  db.prepare(
    "UPDATE item_actions SET delivery_pending=0 WHERE id=? AND state=? AND selections_json=?",
  ).run(action.id, action.state, JSON.stringify(action.selections));
}

export async function onOwnershipOfferInteraction(db, interaction, id, verb) {
  const action = getItemAction(db, id);
  const offer = action?.selections._offer;
  const modal = interaction.isModalSubmit?.();
  const bound =
    offer?.messageId &&
    action.guild_id === interaction.guildId &&
    offer.channelId === interaction.channelId &&
    interaction.message?.id === offer.messageId;
  const tell = (content) =>
    interaction.reply({
      content,
      flags: MessageFlags.Ephemeral,
      allowedMentions: noMentions,
    });
  if (!bound) return tell("This offer control is unavailable.");
  const seller = interaction.user.id === action.actor_id;
  const page = /^page-(\d+)-(?:previous|next)$/.exec(verb);
  if (page && !modal)
    return interaction.update(board(db, action, Number(page[1])));
  if (!modal && (verb === "bid" || verb === "accept")) {
    if (
      verb === "bid"
        ? seller || action.state !== "auction_bidding"
        : !seller || action.state !== "auction_selecting"
    )
      return tell("You cannot use that control.");
    const field = new TextInputBuilder()
      .setCustomId("value")
      .setStyle(TextInputStyle.Short)
      .setMaxLength(24)
      .setRequired(true);
    return interaction.showModal(
      new ModalBuilder()
        .setCustomId(controls(action, verb))
        .setTitle(verb === "bid" ? "Place bid" : "Choose winning bid")
        .addLabelComponents(
          new LabelBuilder()
            .setLabel(
              verb === "bid"
                ? "Your character's rank"
                : "Bidder's Discord ID or mention",
            )
            .setTextInputComponent(field),
        ),
    );
  }
  if (
    !(modal ? ["bid", "accept"] : ["deliver", "withdraw", "cancel"]).includes(
      verb,
    )
  )
    return tell("This offer control is unavailable.");
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  let value = modal
    ? interaction.fields.getTextInputValue("value").trim()
    : null;
  if (verb === "accept") value = /^<@!?(\d+)>$/.exec(value)?.[1] ?? value;
  const memberId =
    verb === "accept" && offer.bids.some(({ ownerId }) => ownerId === value)
      ? value
      : verb === "deliver"
        ? action.actor_id
        : null;
  let member = true;
  if (memberId) {
    try {
      member = await refreshOwnershipItemMember(
        interaction.client,
        action.guild_id,
        memberId,
      );
    } catch (error) {
      if (error?.code !== MEMBERSHIP_UNAVAILABLE) throw error;
      await interaction.editReply({
        content: error.message,
        allowedMentions: noMentions,
      });
      return;
    }
  }
  const result = actOnOwnershipOffer(db, {
    actionId: id,
    guildId: action.guild_id,
    userId: interaction.user.id,
    verb,
    value,
    interactionId: interaction.id,
    isMember: (userId) => userId !== memberId || member,
  });
  await interaction.editReply({
    content:
      result.message ??
      (verb === "withdraw" ? "Bid withdrawn." : "Bid recorded."),
    allowedMentions: noMentions,
  });
  const current = getItemAction(db, id);
  if (current?.delivery_pending && isOwnershipOffer(current.kind))
    await publishOwnershipOffer(db, current, interaction.client);
  if ("announcementId" in result)
    kickOwnershipAnnouncement(db, interaction.client, result.announcementId);
}
