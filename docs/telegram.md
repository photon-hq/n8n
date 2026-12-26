# Send and receive Telegram messages in n8n

The Telegram (Photon) node and the Telegram (Photon) Trigger connect an n8n workflow to a
Telegram bot through Photon. The trigger starts a workflow when someone messages your bot, and
the node replies with text, photos, albums, files, video, audio, GIFs or voice notes.

Telegram bots can only message people who have started a chat with the bot. A bot can't look a
person up or open a chat, so the node always replies in a conversation the trigger received.

## Requirements

- n8n 1.123 or later.
- The `@photon-ai/n8n-nodes-telegram` community package, and a **Photon (Telegram) OAuth2 API** credential connected to your Photon
  account.
- A Photon project with a Telegram bot connected.

## Walkthrough

### 1. Connect a bot in the Photon Dashboard

1. Open your project in the [Photon Dashboard](https://app.beta.photon.codes).
2. Go to **Platforms > Telegram** and connect a bot. You can create a new bot, whose name and
   username you choose in Telegram, or connect a bot you already manage.
3. Wait until the bot shows as connected.

If the **From** list in n8n says "This project has no Telegram bot yet", this step is not done
for the selected project.

### 2. Listen for messages

1. Add a **Telegram (Photon) Trigger** to a new workflow.
2. Choose your **Project**. Leave **Trigger On** set to **New Message**.
3. Activate the workflow, or click **Listen for test event**. On self-hosted n8n, Photon needs an `https` webhook URL first: see [Self-hosted n8n and https](imessage.md#self-hosted-n8n-and-https).
4. In Telegram, open your bot, press **Start** and send it a message.

The trigger outputs one item per message:

| Field | Meaning |
| --- | --- |
| `event` | `message.received`, `message.delivered`, `message.failed`, `message.updated` (Edited) or `message.deleted` (Deleted) |
| `channel` | Always `telegram` for this trigger |
| `conversationId` | The chat. Pass it to the node to reply |
| `messageId` | The message. Use it to reply to, edit or delete a message |
| `from` | The sender's Telegram user ID (your bot's ID for delivered and failed events) |
| `to` | Your bot's Telegram user ID for received messages |
| `text` | The text, or the caption of a photo, file or album |
| `attachments` | Photos, files and voice notes, by attachment ID |
| `isGroup` | `true` when the message came from a group or a group topic, where the bot can't reply |
| `receivedAt` | When the message was received, delivered or failed |
| `failureCode`, `failureReason` | Why a message failed (Failed events only) |
| `replyToMessageId` | The message this one replies to, if any |
| `isEdit` | `true` for an **Edited** event |
| `editedMessageId` | The message that was edited, the same as `messageId` (Edited events only) |
| `editedAt` | When the message was edited (Edited events only). `receivedAt` stays the message's own time |
| `deletedAt` | When the message was deleted (Deleted events only) |

Edits and deletions are their own events: select **Edited** or **Deleted** in **Trigger On** to
receive them. They carry the message itself, under its original `messageId`: an edit with `text`
and `attachments` as they are after the edit (a cleared caption gives `text` `null`), a deletion
with `deletedAt` and the content it had. They run for the person's changes and for the ones your
bot makes with Edit and Delete. **New Message** no longer runs for edits.

The trigger also runs for messages in groups your bot is in. Your bot can only reply in private
chats, so check `isGroup` before replying: add an **If** node that continues only when
`{{ $json.isGroup }}` is false.

Telegram bots start with privacy mode on. In a group, a bot in privacy mode only receives some
messages, such as commands and replies to its own messages, so the trigger does not run for every
group message. To receive all group messages, turn privacy mode off in BotFather (`/setprivacy`,
then remove the bot from the group and add it again), or make the bot a group admin.

If a workflow replies to messages, keep **Trigger On** at **New Message** only. **Delivered** and
**Failed** also run for the bot's own replies, so each reply would start the workflow again.
**Ignore Messages Sent by This Project** skips **New Message**, **Edited** and **Deleted** events
for your project's bots, so a workflow that edits its own replies doesn't start itself again.

### 3. Reply

1. Add a **Telegram (Photon)** node after the trigger.
2. Set **Resource** to **Message** and **Operation** to **Send**.
3. Leave **Send To** on **This Conversation**. **Conversation ID** defaults to
   `{{ $json.conversationId }}`, the chat the trigger received.
4. Type a **Message** and run the node.

Leave **From** on **Line in the Conversation (Automatic)** to reply with the bot that received the message.

## Fields

### Message > Send

| Field | Description |
| --- | --- |
| Project | The Photon project. |
| Send To | Always **This Conversation**: bots can only reply in chats people started. |
| From | The bot to send from. Optional; empty uses the bot of the conversation. |
| Conversation ID | The chat to reply in. Triggers output it as `conversationId`. |
| Content | **Text**, **Image or File**, **Voice Note** or **Album**. |
| Message | The text to send (Text only). |
| Input Binary Field | The binary field holding the file (Image or File, Voice Note). |
| Input Binary Fields | Two to ten binary fields, separated by commas (Album). |
| Caption | Text shown with a file or album. Voice notes take no caption. |

Options:

| Option | Description |
| --- | --- |
| Idempotency Key | Sends with the same key are only delivered once. By default the node builds one, so "Retry on Fail" never sends twice. |
| Reply to Message ID | Show the message as a reply to an earlier message in the same chat. |
| Send as File (Telegram) | Send photos, videos and other media as file cards, uncompressed. Needed for photos over 10 MB. |
| Text Format | **Plain Text** or **Markdown**. Applies to the text and to a caption. |

Without **Send as File**, Telegram shows each file in its native form: a JPEG or PNG as a photo,
a GIF as an animation, a video inline, MP3 and M4A in the music player, and anything else as a
file card.

### Other operations

| Operation | What it does |
| --- | --- |
| Message > Get | Gets a message by ID. |
| Message > Get Many | Lists Telegram messages, newest first. Filter by conversation, direction or date. |
| Message > Edit | Changes the text of a text message, or the caption of a photo or file, that your bot sent. To remove a caption, set **New Text** to an expression that returns an empty string, such as `{{ "" }}` (the field can't be left empty). Voice notes and albums can't be edited. **Options** > **Text Format**: **Plain Text** or **Markdown**, as on Send. |
| Message > Delete | Deletes a message your bot sent. Telegram only lets bots delete messages less than 48 hours old. Edit and Delete work once the message is delivered. |
| Conversation > Show Typing | Shows (or hides) "typing..." in a chat. Send it again to keep it showing. |

Edit and Delete output the request, not the result:

```json
{
  "messageId": "pho_msg_...",
  "conversationId": "pho_spc_...",
  "channel": "telegram",
  "status": "accepted"
}
```

`status` is `accepted` once Photon has accepted the change. Telegram applies it afterwards, so a
change can still fail, for example a delete of a message older than 48 hours. When it is applied,
the Telegram (Photon) Trigger runs **Edited** or **Deleted** for the message (with **Ignore
Messages Sent by This Project** turned off, since the change is your bot's). A failed change is
reported as `message.update.failed` or `message.delete.failed`, which the trigger doesn't offer
yet: to follow failures, use a separate
[webhook destination](https://photon.codes/docs/beta/message-delivery/webhook.md). Delete of a
message that is already deleted outputs `status` `deleted`.

Get, Edit, Delete and Show Typing only take Telegram messages and conversations. Given an ID
from another channel, they stop with an error before changing anything.

Telegram has no read receipts for bots, so there is no Mark as Read.

## Limits

The node checks these before uploading anything, and stops with a clear error when one is broken.

| Limit | Value |
| --- | --- |
| File size | 50 MB per file, with or without Send as File. |
| Photo size | 10 MB for a JPEG or PNG sent as a photo. Turn on **Send as File** for larger photos. |
| Album | 2 to 10 files. The caption is shown on the album. |
| Caption | 1024 characters (UTF-16 code units, so most emoji count as two). |
| Voice note | No caption. |

Photon also checks message text: up to 4096 characters for a regular message, and up to 32768
for a Telegram rich message, which is how text is sent.

## Errors

| Error | Cause and fix |
| --- | --- |
| This project has no Telegram bot yet. | No bot is connected to the project. Connect one in the Photon Dashboard under **Platforms > Telegram**. |
| Telegram bots can only reply in chats people started with the bot. | A send to a contact, for example from Messaging (Photon). Reply in a conversation the trigger received instead. |
| Telegram bots can only send to private chats. | A reply in a group or topic. Check `isGroup` in the trigger output and only reply to private chats. |
| This Telegram chat is not with the selected bot. | **From** names a different bot from the one in the chat. Leave **From** on **Line in the Conversation (Automatic)**, or pick the bot that received the message. |
| The caption is N characters long. Telegram allows up to 1024. | Shorten the caption, or send the rest as a text message. |
| Voice notes can't have a caption. | Send the text as a separate message. |
| An album needs 2 to 10 files. | List between two and ten binary fields. |
| The file in "data" is N MB. Telegram accepts files up to 50 MB. | Send a smaller file. |
| The photo in "data" is N MB. Telegram sends photos up to 10 MB. | Turn on **Send as File (Telegram)**, or make the photo smaller. |
| Only messages your project sent can be changed. | Edit and Delete work on your bot's messages only. |
| This message isn't delivered yet, so it can't be edited. / … deleted. | Telegram only changes delivered messages. Run Edit or Delete after the trigger's **Delivered** event for the message, or add a **Wait** node before it, instead of straight after **Send**. |
| This message failed, so it can't be edited. / … deleted. | Telegram never received the message. Send a new one. |
| Voice messages cannot be edited. / Messages with several files (albums) cannot be edited. | Edit only changes a text message or the caption of a single photo or file. Delete the message and send a new one instead. |
| This message is on WhatsApp Business, not Telegram. | The Message ID belongs to another channel. Use the ID of a Telegram message, for example from the Telegram (Photon) Trigger. |
| This conversation is on iMessage, not Telegram. | Show Typing was given another channel's Conversation ID. |
| This channel can't send this kind of content. | Telegram refused the file type or formatting. |
| This message is too long for this channel. | Shorten the text. |
| This channel doesn't support this action. | Telegram can't do this operation, for example in this kind of chat. |

A failed message (Failed event) whose `failureReason` says the person "has not started a chat
with your Telegram bot, or has blocked it" means they need to open the bot and press **Start**
again.

## How this differs from n8n's built-in Telegram node

n8n's built-in Telegram node talks to the Telegram Bot API with a bot token. It covers more of
Telegram: buttons and callback queries, channel posts, chat administration and sending to any
chat ID. Use it when you need those.

The Photon nodes are for workflows that talk to people on several channels:

- **One account for every channel.** Photon sends and receives iMessage, WhatsApp, SMS and
  Telegram for you. There is no bot token in n8n.
- **One reply node for every channel.** Messaging (Photon) replies on whichever channel the
  conversation is on. Add one Messaging (Photon) Trigger per channel; they all give the same
  output fields, and they feed one **Incoming** node (see the
  [recipe](messaging-photon.md#1-messaging-photon-triggers-and-incoming)).
- **Multi-channel AI agents.** Connect an AI agent once and let it answer on Telegram, iMessage,
  WhatsApp and SMS from one workflow. The nodes can be used as agent tools.
- **Photon holds the bot's connection to Telegram,** so several workflows can listen to the same
  bot, and **Retry on Fail** never sends a message twice. Retrying a failed execution from the
  Executions list is a new execution and can send again; see
  [Retries and idempotency](imessage.md#retries-and-idempotency) to make that safe too.
