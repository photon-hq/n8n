# Migrate from the Photon v1 nodes (n8n-nodes-imessage 0.3.x and n8n-nodes-spectrum)

This guide moves workflows from the Photon v1 nodes to the Photon v2 nodes:

- `n8n-nodes-imessage` up to 0.3.6: nodes **iMessage by Photon** and **iMessage by Photon Trigger** (**On iMessage Event**), credential **iMessage by Photon API** (**Server URL** and **API Key**).
- `n8n-nodes-spectrum`: nodes **Spectrum by Photon** and **Spectrum Message Trigger** (**On Spectrum Message**), credential **Spectrum Cloud API**.

Both v1 packages use Photon's v1 API: `n8n-nodes-imessage` 0.3.6 talks to your Photon iMessage server with a **Server URL** and **API Key**, and `n8n-nodes-spectrum` uses Spectrum. The v2 nodes, **iMessage** and **iMessage Trigger** in `@photon-ai/n8n-nodes-imessage`, use Photon's v2 API with an OAuth credential. Facts about Spectrum below are labelled **Spectrum**; everything about `n8n-nodes-imessage` 0.3.6 comes from that version's nodes.

## Should you switch now?

Switch if your workflows reply to texts, send text, files or voice notes, or start conversations from a dedicated line.

Stay on v1 for now if you rely on any of these. v2 doesn't have them yet (all of them are in `n8n-nodes-imessage` 0.3.6):

- tapbacks (**React to Message**);
- polls (**Create Poll**, **Vote**, **Unvote**, **Add Option**);
- message effects (**Effect**, under **Additional Fields** on **Send Message**);
- typing indicators (**Start Typing**, **Stop Typing**), **Edit Message** and **Unsend Message**;
- scheduled messages (**Create**, **List** and **Delete Scheduled Message**);
- **Search Messages**, **Download Attachment**, **Create Chat** and **List Chats**;
- **Share Contact Card** and **Check iMessage Availability**;
- trigger events beyond a new message, such as typing, group changes, FaceTime calls and scheduled-message events.

Spectrum users: v2 also has no rich link cards, contact cards or chat backgrounds (Spectrum actions).

The v1 and v2 packages install side by side, with different node types and credentials, so you can move one workflow at a time.

What you get in v2:

- A trigger for **New Message**, **Delivered** and **Failed**, with signature checks and duplicate dropping.
- Received files and voice notes listed in the trigger output.
- Replies that pick the line from the conversation.
- **Get**, **Get Many** and **Mark as Read** for messages, and **Contact** > **Add** / **Remove** for shared lines.
- WhatsApp, SMS and Telegram nodes, each with its own **Photon (...) OAuth2 API** credential, in `@photon-ai/n8n-nodes-whatsapp`, `@photon-ai/n8n-nodes-sms` and `@photon-ai/n8n-nodes-telegram`, and all channels in one node with **Messaging (Photon)** in `@photon-ai/n8n-nodes-photon`.
- **Retry on Fail** that never sends twice.

## 1. Install @photon-ai/n8n-nodes-imessage

You need n8n 1.123 or later. Keep `n8n-nodes-imessage` installed for now: your v1 workflows keep running on it while you move them.

1. Go to **Settings** > **Community Nodes**.
2. Click **Install a community node**.
3. Enter `@photon-ai/n8n-nodes-imessage` and click **Install**.

On n8n Cloud you can also search for **iMessage** in the nodes panel. TODO(confirm: available once n8n has verified `@photon-ai/n8n-nodes-imessage`.)

## 2. Connect the Photon credential

The v1 credentials don't carry over: **iMessage by Photon API** (**Server URL** and **API Key**) and, for Spectrum, **Spectrum Cloud API**. Create a new **Photon (iMessage) OAuth2 API** credential:

1. Add any new node, for example **iMessage**, and choose **Create new credential**.
2. Click **Connect** and sign in to Photon. On the consent page, pick your organization and projects, and approve.

Choose **All projects** on the consent page. The **Project Name or ID** list shows every project in the organization, and a project you didn't approve fails with a permission error.

The project is no longer part of the credential. Each node has a **Project Name or ID** field. Pick the project you used in v1.

If you also install other Photon packages, each one has its own credential and its own sign-in.

## 3. Swap the nodes

Replace each v1 node with its v2 node: add the v2 node from the nodes panel and delete the old one. Then fix the expressions that read trigger fields: see [Trigger output](#trigger-output).

"Not available. Stay on v1" below means keeping your existing v1 nodes for that step.

### Nodes

| v1 node | v2 node |
| --- | --- |
| **iMessage by Photon Trigger** (**On iMessage Event**) | **iMessage Trigger** |
| **Spectrum Message Trigger** (**On Spectrum Message**) | **iMessage Trigger**, or one **Messaging (Photon) Trigger** per channel (connect them to one No Operation node; see [the recipe](messaging-photon.md#1-messaging-photon-triggers-and-incoming)) for other channels (dedicated lines only) |
| **iMessage by Photon** | **iMessage** |
| **Spectrum by Photon** | **iMessage**, or **Messaging (Photon)** for several channels |
| **iMessage by Photon API** / **Spectrum Cloud API** credential | **Photon (iMessage) OAuth2 API** credential (**Photon OAuth2 API** for **Messaging (Photon)**) |

### Actions

All sending actions become **Message** > **Send** in v2. Pick the recipient with **Send To** and the kind of message with **Content**.

| v1 action | v2 |
| --- | --- |
| **Send Message** (iMessage), **Send Message** (Spectrum) | **Message** > **Send**. **Send To**: **Contact** (one person) or **Group** (several). **Content**: **Text**. Set **From**. |
| **Send Attachment** (iMessage): **File Path** | **Message** > **Send**. **Content**: **Image or File**. The file must reach n8n as binary data. v1 read **File Path** on the Photon server Mac, so get the file into n8n first: for example, fetch it with an **HTTP Request** node, or use **Read/Write Files from Disk** if it is on the n8n host. |
| **Send Attachment** with **Send as Voice Message** (iMessage), **Send Voice Note** (Spectrum) | **Message** > **Send**. **Content**: **Voice Note**. Binary field only. |
| **Send Message** with **Additional Fields** > **Reply to Message GUID** (iMessage), **Reply to Message** (Spectrum: **Reply in thread**) | **Message** > **Send**. **Send To**: **This Conversation**. **Conversation ID**: `{{ $json.conversationId }}`. To quote a message, set **Options** > **Reply to Message ID**. |
| **Get Messages** (iMessage) | **Message** > **Get Many** (**Filters** > **Conversation ID**), or **Message** > **Get** for one message. |
| **List Chats**, **Create Chat** (iMessage) | Not available. Use **Conversation** > **Find**, and send to a **Contact** or **Group** to start one. |
| **Mark Chat Read** (iMessage) | **Message** > **Mark as Read**, which takes a message ID, not a chat. Direct conversations only. |
| **React to Message** | Not available. Stay on v1. |
| **Create Poll**, **Vote**, **Unvote**, **Add Option** | Not available. Stay on v1. |
| **Start Typing**, **Stop Typing** (iMessage), **Typing Indicator** (Spectrum) | Not available. Stay on v1. |
| **Edit Message**, **Unsend Message** (iMessage) | Not available. Stay on v1. |
| **Create**, **List**, **Delete Scheduled Message** (iMessage) | Not available. Stay on v1. |
| **Search Messages**, **Download Attachment** (iMessage) | Not available. Stay on v1. |
| **Share Contact Card** (iMessage and Spectrum) | Not available. Stay on v1. |
| **Check iMessage Availability** (iMessage) | Not available. Stay on v1. |
| **Effect** (iMessage: **Additional Fields**; Spectrum: expert option) | Not available. Stay on v1. |
| **Send Rich Link** (Spectrum) | Not available. Send the URL as **Text**. |
| **Set Chat Background** (Spectrum) | Not available. |
| - | New: **Message** > **Get**, **Get Many**. |
| - | New: **Contact** > **Add**, **Remove**, for shared lines, and **Contact** > **Find**. |

### Fields

| v1 field | v2 field |
| --- | --- |
| **Chat GUID** (iMessage), for example `iMessage;-;+14155550123` | **To** (one person), or **Recipients** with **Send To** = **Group**. To reply, **Send To** = **This Conversation** with **Conversation ID**. v1 chat GUIDs don't work in v2. |
| **Recipients** (Spectrum) | **To** (one person), or **Recipients** with **Send To** = **Group**. |
| **Line** (Spectrum): **Auto** or **Dedicated Line** | **From**. Pick a dedicated line, or **Shared Line (Automatic)**. For **This Conversation**, leave it on **Line in the Conversation (Automatic)**. |
| **Reply to Message GUID** (iMessage), **Conversation With** + **Message ID** (Spectrum) | **Conversation ID** + **Options** > **Reply to Message ID**. |
| **Message Text** (iMessage), **Message Text**, **Reply Text** (Spectrum) | **Message**. |
| **File Path** (iMessage) | Not available. Read the file into a binary field first, then use **Input Binary Field**. |
| **Source**: **Binary Property** (Spectrum) | **Input Binary Field**. |
| **Source**: **File Path** (Spectrum) | Not available. Read the file into a binary field first. |
| **Send as Voice Message**, **File Name** (iMessage **Additional Fields**) | **Content**: **Voice Note**. The file name comes from the binary field. |
| **Subject**, **Send Method** (iMessage **Additional Fields**) | Not available. |
| **Show Expert Options** (Spectrum) | Removed. v2 has no expert mode. |

Shared lines: on v2, each contact must be added with **Contact** > **Add** before the shared line can reply to them. The contact must text the line first. See [Shared lines and dedicated lines](imessage.md#shared-lines-and-dedicated-lines).

### Trigger output

The columns show the **iMessage by Photon Trigger** (0.3.6) and the **Spectrum Message Trigger**.

| iMessage 0.3.6 field | Spectrum field | v2 field | Notes |
| --- | --- | --- | --- |
| `text` | `text` | `text` | |
| `sender` | `sender` | `from` | |
| - | `phone` | `to` | Your line, on new messages. |
| `chatGuid` | `spaceId` | `conversationId` | v2 IDs look like `pho_spc_...`. v1 IDs don't work in v2. |
| - | `spaceType` (`dm` or `group`) | `isGroup` (`true` or `false`) | |
| `guid` | `messageId` | `messageId` | v2 IDs look like `pho_msg_...`. |
| `dateCreated` | `timestamp` | `receivedAt` | |
| - | `platform` | `channel` | `imessage`, `whatsapp_business`, `sms` or `telegram`. |
| `event` (for example `new-message`) | `event` | `event` | v2: `message.received`, `message.delivered`, `message.failed`, and on iMessage and Telegram `message.updated` or `message.deleted`. |
| `isFromMe` | - | - | Use **Options** > **Ignore Messages Sent by This Project** (on by default). |
| `hasAttachments` | - | `attachments` | v2 lists the files and voice notes. |
| `rawData` | - | **Options** > **Include Raw Event** adds `raw` | |
| - | `direction`, `senderPlatform`, `webhookId`, `eventHeader` | - | Removed. Use **Trigger On** instead of `direction`. Duplicates are dropped for you. |
| - | - | `status`, `failureCode`, `failureReason`, `replyToMessageId`, `isEdit`, `editedMessageId`, `editedAt`, `deletedAt` | New. |

For example, `{{ $json.sender }}` becomes `{{ $json.from }}`, `{{ $json.chatGuid }}` becomes `{{ $json.conversationId }}`, and (Spectrum) `{{ $json.spaceType === 'group' }}` becomes `{{ $json.isGroup }}`.

The v1 trigger options also change. **Filter by Chat GUID** (iMessage) and the Spectrum filters on sender, space or chat type become an **If** node after the trigger. The Spectrum line filter becomes **Options** > **Only These Lines** on the **iMessage Trigger**, or the required **Lines** field on the **Messaging (Photon) Trigger**. The v1 trigger's **Events** list has no v2 equivalent beyond **Trigger On**: **New Message**, **Delivered** and **Failed**, plus **Edited** and **Deleted** on iMessage and Telegram. The v1 **Signing Secret** field is gone: v2 verifies signatures for you.

Stored IDs from v1, such as chat GUIDs or space IDs saved in a sheet or database, don't work in v2. Use the IDs from the v2 trigger.

## 4. Re-activate the triggers

1. Deactivate the v1 workflow. Otherwise both workflows answer the same message.
2. If you used the **iMessage by Photon Trigger** (0.3.6), you registered its webhook by hand at [webhook.photon.codes](https://webhook.photon.codes). Open that page and remove the webhook that points to the v1 trigger's URL, so Photon stops calling it.
3. Activate the v2 workflow. The **iMessage Trigger** registers its own webhook with Photon. You don't copy any URL.
4. Text your line and check the execution.

Self-hosted n8n needs public `https`. See [Self-hosted n8n and https](imessage.md#self-hosted-n8n-and-https).

When every workflow runs on v2, uninstall `n8n-nodes-imessage` and `n8n-nodes-spectrum` from **Settings** > **Community Nodes**.
