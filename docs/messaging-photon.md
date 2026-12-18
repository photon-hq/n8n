# Messaging (Photon): every channel in one workflow

**Messaging (Photon)** and **Messaging (Photon) Trigger** handle iMessage, WhatsApp, SMS and Telegram from one node. Use them when one workflow answers people on several channels, for example one AI agent for every channel.

For a single channel, the channel nodes are simpler: [iMessage](imessage.md), [WhatsApp](whatsapp.md), [SMS](sms.md) and [Telegram](telegram.md). Each comes in its own package (`@photon-ai/n8n-nodes-imessage`, `@photon-ai/n8n-nodes-whatsapp`, `@photon-ai/n8n-nodes-sms` and `@photon-ai/n8n-nodes-telegram`), and each has its own Photon credential, so you can install them together.

- [What you need](#what-you-need)
- [Answer iMessage, WhatsApp, SMS and Telegram with one AI agent](#answer-imessage-whatsapp-sms-and-telegram-with-one-ai-agent)
- [How replies pick the channel and line](#how-replies-pick-the-channel-and-line)
- [Messaging (Photon) node reference](#messaging-photon-node-reference)
- [Messaging (Photon) Trigger reference](#messaging-photon-trigger-reference)
- [Messaging (Photon) and channel nodes](#messaging-photon-and-channel-nodes)

## What you need

- n8n 1.123 or later, with `@photon-ai/n8n-nodes-photon` installed and a **Photon OAuth2 API** credential. To install:
  1. Go to **Settings** > **Community Nodes**.
  2. Click **Install a community node**, enter `@photon-ai/n8n-nodes-photon`, and click **Install**.
  3. On n8n Cloud, once n8n has verified the package, you can instead search for **Messaging** in the nodes panel.
  4. Add a **Messaging (Photon) Trigger**, choose **Create new credential**, click **Connect** and sign in to Photon. On the consent page, pick your organization, choose **All projects**, and approve.
- A line on each channel you want to answer. Set them up in the Photon Dashboard. TODO(link)
- Self-hosted n8n: public `https`. See [Self-hosted n8n and https](imessage.md#self-hosted-n8n-and-https).

## Answer iMessage, WhatsApp, SMS and Telegram with one AI agent

Template: **Answer iMessage, WhatsApp, SMS and Telegram with one AI agent**. TODO(link: template)

The workflow has four steps: one trigger per channel, a check that the reply can be sent, an AI agent, and a reply in the same conversation.

### 1. Messaging (Photon) Triggers and Incoming

Add one **Messaging (Photon) Trigger** per channel, then one node named **Incoming** that they all feed.

1. Add **Messaging (Photon) Trigger**. Pick your credential and project.
2. Leave **Trigger On** set to **New Message**.
3. Pick the **Channel**, then choose the **Lines** to listen to. The trigger only runs for messages to or from those lines.
4. Click **Listen for test event** and send a message to one of the lines.
5. Add one more **Messaging (Photon) Trigger** for each other channel you answer (steps 1 to 3). n8n names them **Messaging (Photon) Trigger1**, **Messaging (Photon) Trigger2** and so on.
6. Add a **No Operation, do nothing** node after the triggers, and rename it **Incoming**. Connect every Messaging (Photon) Trigger to it.

Each run starts from the one trigger that fired. Later nodes can't read the other triggers, because those didn't run. **Incoming** is the one node that always ran, so the steps below read the message from `$('Incoming')`. The rest of the workflow is the same for every channel.

The trigger only lists your project's own lines. It can't listen to a shared iMessage line: use the **iMessage Trigger** for that.

The output has a `channel` field: `imessage`, `whatsapp_business`, `sms` or `telegram`. The rest is the same on every channel. See [Output](#output).

Keep **Trigger On** at **New Message** only. **Delivered** and **Failed** also run for the replies this workflow sends, so the workflow would answer its own replies again and again. If you need them, branch on `{{ $json.event }}` before the agent.

### 2. Skip Telegram groups and edits

Telegram bots can only reply in private chats, but the trigger also runs for messages in groups your bot is in. A reply there always fails. Skip them before the agent:

1. Add an **If** node after **Incoming**.
2. Add two conditions, combined with **OR**:
   - `{{ $json.channel }}` (String) **is not equal to** `telegram`.
   - `{{ $json.isGroup }}` (Boolean) **is false**.
3. Leave the **false** output empty.
4. Telegram edits also run **New Message**, with `isEdit` set to `true` and the edited text. To answer each message only once, add a second **If** node on the first one's **true** output, with the condition `{{ $json.isEdit }}` (Boolean) **is false**, and connect its **true** output to the AI agent. On other channels `isEdit` is always `false`.

`isGroup` is `true` for every conversation that is not a one-to-one chat, on every channel. iMessage and SMS groups pass this check because dedicated lines can reply there. A shared iMessage line can't reply in groups, but this trigger can't listen to a shared line, so the check above is enough here. If you listen to a shared line with the **iMessage Trigger**, check `{{ $json.isGroup }}` **is false** instead.

If your project has no Telegram bot, you can leave this step out, and connect **Incoming** to the AI agent.

### 3. AI Agent, with Messaging (Photon) as a tool

1. Add an **AI Agent** after the If nodes from step 2 (or after **Incoming**, if you left step 2 out). Connect a chat model.
2. Set the prompt source to **Define below**, and the prompt to `{{ $json.text }}`.
3. Optional: tell the model which channel it is on in **Options** > **System Message**, for example `You answer customer messages. This conversation is on {{ $json.channel }}. Keep answers short.`
4. Under **Tool**, add **Messaging (Photon) Tool** so the agent can read the conversation:
   - **Resource**: **Message**. **Operation**: **Get Many**.
   - **Channel**: `{{ $('Incoming').item.json.channel }}`.
   - **Limit**: `20`.
   - **Filters** > **Conversation ID**: `{{ $('Incoming').item.json.conversationId }}`.
   - **Tool Description**: **Set Manually**, and **Description**: `Gets the latest messages in this conversation, newest first.`
     With **Set Automatically**, the model only sees the operation's action, here "Get many messages, newest first in Messaging (Photon)". When you switch to **Set Manually**, n8n fills **Description** with that same text, so replace it. For a tool that sends, the [README](https://www.npmjs.com/package/@photon-ai/n8n-nodes-photon#ai-agent-tools) suggests a description with the valid **Channel** values (`imessage`, `whatsapp_business`, `sms`, `telegram`) and each channel's limits.
5. Optional: connect a **Simple Memory**. Set **Session ID** to **Define below** and **Key** to `{{ $('Incoming').item.json.conversationId }}`.

Let the last step send the reply. If the agent also has a tool that sends, the person can get two answers.

On self-hosted n8n, community nodes only show up as tools when `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE` is `true`. Set it if **Messaging (Photon) Tool** is missing.

### 4. Reply with Send To = This Conversation

1. Add **Messaging (Photon)** after the agent.
2. **Resource**: **Message**. **Operation**: **Send**.
3. **Send To**: **This Conversation**.
4. **Conversation ID**: `{{ $('Incoming').item.json.conversationId }}`.
5. Leave **From** on **Line in the Conversation (Automatic)**.
6. **Message**: `{{ $json.output }}`.

You don't set **Channel** or **From**. The reply goes out on the channel and line the message came in on. Activate the workflow.

## How replies pick the channel and line

With **Send To** = **This Conversation**, the node looks up the conversation:

- **Channel**: the conversation's channel. The **Channel** field is ignored.
- **From**: your project's line in the conversation, the one that received the message. This works for shared and dedicated lines. Leave **From** on **Line in the Conversation (Automatic)**.

So one Send node answers every channel. A WhatsApp message gets a WhatsApp reply from the same WhatsApp number. A Telegram message gets a reply from the same bot.

If you do set **From**, it must be a line of that conversation's channel. A line that isn't in the conversation fails with "This conversation is with your line +1..., not the line in "From"." (on Telegram: "This Telegram chat is not with the selected bot.").

Each channel still has its own rules. A reply that breaks one fails with a clear error, or later with a **Failed** event:

| Channel | Rule for replies | More |
| --- | --- | --- |
| iMessage | On a shared line, the contact must be added with **Contact** > **Add** in the iMessage node, and must have texted first. Direct chats only. | [iMessage](imessage.md#shared-lines-and-dedicated-lines) |
| WhatsApp | Free-form messages only within 24 hours of the person's last message. | [WhatsApp](whatsapp.md) |
| SMS | The number needs an approved SMS campaign. | [SMS](sms.md) |
| Telegram | Bots can only reply in private chats that the person started. | [Telegram](telegram.md) |

## Messaging (Photon) node reference

The node has **Message** > **Send**, **Get** and **Get Many**, **Contact** > **Find** and **Conversation** > **Find**. To add contacts to a shared line, use the channel node (**iMessage** > **Contact** > **Add**).

### Common fields

| Field | Description |
| --- | --- |
| **Channel** | **iMessage**, **WhatsApp Business**, **SMS** or **Telegram**. Default: **iMessage**. Used to list lines in **From**, to start new conversations, and for **Get Many**. Ignored when replying in a conversation. Accepts an expression, for example `{{ $json.channel }}`. The expression must give `imessage`, `whatsapp_business`, `sms` or `telegram`; anything else, or nothing, stops with "Channel must be one of imessage, whatsapp_business, sms, telegram (got ...)." |
| **Project Name or ID** | The Photon project. |

### Message > Send

| Field | Shown when | Description |
| --- | --- | --- |
| **Send To** | Always | **This Conversation**, plus what the **Channel** can do: **Contact** and **Group** on iMessage and SMS, **Contact** on WhatsApp. Telegram bots can only reply, so Telegram offers **This Conversation** only. Default: **This Conversation**. |
| **From** | Always | A line of the chosen **Channel**. Required for **Contact** and **Group**. For **This Conversation**, leave it on **Line in the Conversation (Automatic)**; a line that isn't in the conversation is refused. |
| **To** | **Send To** = **Contact** | A phone number. iMessage also takes an email address. |
| **Recipients** | **Send To** = **Group** | Phone numbers or emails, separated by commas or new lines. Only on channels with groups. |
| **Conversation ID** | **Send To** = **This Conversation** | Default: `{{ $json.conversationId }}`. |
| **Content** | Always | For **Contact** and **Group**, what the **Channel** can send: **Text**, **Image or File** and **Voice Note** on iMessage and SMS, **Text** on WhatsApp. For **This Conversation**, every kind (**Text**, **Image or File**, **Voice Note**, **Album**), because the conversation's channel is only known when the node runs: it then stops with an error if that channel can't send the content. |
| **Message** | **Content** = **Text** | The text. |
| **Input Binary Field** | **Image or File**, **Voice Note** | Binary field with the file. Default: `data`. |
| **Input Binary Fields** | **Album** | 2 to 10 binary field names, separated by commas. |
| **Caption** | **Content** = **Image or File** or **Album**. With **Send To** = **This Conversation**, on every channel. With **Contact** or **Group**, only on iMessage and SMS (WhatsApp sends text only, and **Album** is only for **This Conversation**) | Text under the file. On Telegram it is shown with the file. On SMS it is the text of the MMS, sent in the same message as the file, up to 1,600 characters. On iMessage, which has no captions, it is sent as a separate text message right after the file, up to 10,000 characters. Both lengths are checked before the file is sent. |
| **Options** > **Idempotency Key** | Optional | See [Retries and idempotency](imessage.md#retries-and-idempotency). |
| **Options** > **Reply to Message ID** | Not for SMS **Contact** or **Group** | Shows the message as a reply to an earlier one. SMS can't reply to a message, so a reply in an SMS conversation stops with an error. |
| **Options** > **Send as File (Telegram)** | **This Conversation** | Sends photos and videos as files, without compression. Needed for photos over 10 MB. |
| **Options** > **Text Format** | Optional | **Plain Text** or **Markdown**. Applies to the text and to a caption, except on SMS, where captions are plain text. |

When **Channel** is an expression that the editor can't work out yet (for example `{{ $json.channel }}` before the previous node has run), **Send To**, **Content** and **Options** offer every channel's choices, and the node checks them when it runs.

**From** lists the dedicated lines of the chosen **Channel**. For **iMessage** it also offers **Shared Line (Automatic)**, which works as in the [iMessage node](imessage.md#message--send). Other channels have no shared-line choice.

Output:

```json
{
  "messageId": "pho_msg_...",
  "conversationId": "pho_spc_...",
  "channel": "whatsapp_business",
  "from": "+14155550100",
  "status": "sent",
  "sentAt": "2026-07-01T12:00:00.000Z"
}
```

`to` lists the recipients: the **To** or **Recipients** you entered, or for **This Conversation** the other people in it (left out for groups of more than 10). When a caption went out as its own text message (iMessage), `captionMessageId` is that message's ID.

### Message > Get

**Message ID** (default `{{ $json.messageId }}`). Works on any channel. Same output as [iMessage > Get](imessage.md#message--get).

### Message > Get Many

Lists the messages of one channel, the one in **Channel**, newest first. Same fields as [iMessage > Get Many](imessage.md#message--get-many): **Return All**, **Limit**, and **Filters** > **Conversation ID**, **Direction**, **Created After**.

### Contact > Find and Conversation > Find

Look up a contact, or the conversations they are in, by phone number or email on the channel in **Channel**. Same fields and output as [iMessage > Contact > Find](imessage.md#contact--find) and [iMessage > Conversation > Find](imessage.md#conversation--find). Telegram has no Find: its chats can't be looked up by phone number or email.

## Messaging (Photon) Trigger reference

Each trigger listens to one **Channel** and the **Lines** you pick on it. To listen to several channels, add one trigger per channel. Coming from the `n8n-nodes-photon` 0.1.x trigger, which had an optional **Channels** filter? See [Triggers with a Channels filter](https://github.com/photon-hq/n8n/tree/main/packages/n8n-nodes-photon#triggers-with-a-channels-filter).

| Field | Description |
| --- | --- |
| **Project Name or ID** | The project to listen to. |
| **Channel** | Required. The channel to listen to: **iMessage**, **WhatsApp Business**, **SMS** or **Telegram**. With **Telegram**, the node shows a notice that Telegram group messages can't be answered. |
| **Lines Names or IDs** | Required. The lines to listen to. The trigger runs for messages to or from these lines only. The list shows your project's own lines on **Channel**; shared lines aren't listed. Activating the workflow fails if a line was removed from the project, a line isn't on the chosen **Channel**, or a line has no phone number or username yet. |
| **Trigger On** | **New Message**, **Delivered**, **Failed**. Default: **New Message**. A workflow that replies should trigger on **New Message** only, or check `event` first: **Delivered** and **Failed** also run for its own replies. The node shows a notice when **New Message** is chosen together with **Delivered** or **Failed**. |
| **Options** > **Ignore Messages Sent by This Project** | Default on. Skips **New Message** events for messages sent by your project's dedicated lines. It does not skip messages sent from a shared line, which can't be told apart from other projects' shared lines, and it never skips **Delivered** or **Failed**. |
| **Options** > **Include Raw Event** | Default off. Adds the full Photon event under `raw`. |

Like the channel triggers, it registers its own webhook, checks signatures and drops duplicates. See [iMessage Trigger reference](imessage.md#imessage-trigger-reference).

### Output

```json
{
  "event": "message.received",
  "channel": "telegram",
  "conversationId": "pho_spc_00000000000000000000000001",
  "messageId": "pho_msg_00000000000000000000000001",
  "from": "123456789",
  "to": "7000000001",
  "text": "Hello",
  "attachments": [],
  "isGroup": false,
  "receivedAt": "2026-07-01T12:00:00.000Z",
  "status": "received",
  "isEdit": false
}
```

Every field is described in [iMessage Trigger output](imessage.md#output). `from` and `to` are phone numbers, emails (iMessage) or Telegram IDs. A Telegram edit runs **New Message** again with `isEdit` `true` and `editedMessageId`; see [Telegram](telegram.md).

One trigger listens to one channel. To answer several channels in one workflow, add a trigger per channel, and use one Messaging (Photon) node to reply on all of them. Connect them all to one No Operation node; see [the recipe](#1-messaging-photon-triggers-and-incoming). To handle a channel differently after that, add a **Switch** node on `{{ $json.channel }}`.

`failureReason` on a **Failed** event includes channel advice. For example, on WhatsApp `recipient_unreachable` says the number is not on WhatsApp or the 24-hour window has closed. On Telegram it explains that the person has to open the bot and press **Start** first.

## Messaging (Photon) and channel nodes

| | Channel nodes | Messaging (Photon) |
| --- | --- | --- |
| Channels | One each | All four. The trigger listens to one channel; add one per channel. |
| Reply in the conversation | Yes | Yes, on any channel |
| Get, Get Many | Yes | Yes. **Get Many** is per channel. |
| **Contact** > **Add**, **Remove** (shared lines) | Yes | No |
| Channel-only actions, like **Mark as Read** | Yes | No |
| **Shared Line (Automatic)** in **From** | Yes | iMessage only |
| Trigger: lines | Optional (**Only These Lines**). Leave it empty to include shared lines. | Required (**Lines**). One channel per trigger. Shared lines can't be listened to. |

A channel node can't reply to a conversation from another channel. The iMessage node, given a WhatsApp conversation, fails with "This conversation is on WhatsApp Business. Use the WhatsApp Business node or Messaging (Photon) to reply."
