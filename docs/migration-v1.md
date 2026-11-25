# Migrate from n8n-nodes-imessage and n8n-nodes-spectrum

This guide moves workflows from the v1 packages to `n8n-nodes-photon`:

- `n8n-nodes-imessage`: nodes **iMessage by Photon** and **iMessage by Photon Trigger** (**On iMessage Event**), credential **Photon iMessage API**.
- `n8n-nodes-spectrum`: nodes **Spectrum by Photon** and **Spectrum Message Trigger** (**On Spectrum Message**), credential **Spectrum Cloud API**.

Both v1 packages use Photon's v1 API with a **Project ID** and **API Key**. `n8n-nodes-photon` uses Photon's v2 API with an OAuth credential.

## Should you switch now?

Switch if your workflows reply to texts, send text, files or voice notes, or start conversations from a dedicated line.

Stay on v1 for now if you rely on any of these. v2 doesn't have them yet:

- tapbacks (**React to Message**);
- polls (**Create Poll**);
- message effects (**Effect**, under **Show Expert Options**);
- typing indicators, editing sent messages, rich link cards, contact cards and chat backgrounds.

You can keep both packages installed and move one workflow at a time.

What you get in v2:

- A trigger for **New Message**, **Delivered** and **Failed**, with signature checks and duplicate dropping.
- Received files and voice notes listed in the trigger output.
- Replies that pick the line from the conversation.
- Email addresses as iMessage recipients.
- **Get**, **Get Many** and **Mark as Read** for messages, and **Contact** > **Add** / **Remove** for shared lines.
- WhatsApp, SMS and Telegram nodes on the same credential.
- **Retry on Fail** that never sends twice.

## 1. Install n8n-nodes-photon

You need n8n 1.123 or later.

1. Go to **Settings** > **Community Nodes**.
2. Click **Install a community node**.
3. Enter `n8n-nodes-photon` and click **Install**.

On n8n Cloud you can also search for **iMessage** in the nodes panel. TODO(confirm: available once n8n verifies the package.)

## 2. Connect the Photon credential

The v1 **Project ID** and **API Key** don't carry over. Create a new credential:

1. Add any new node, for example **iMessage**, and choose **Create new credential**.
2. Enter the **Client ID** and **Client Secret** of an OAuth client registered with Photon. TODO(link: where to register a client in the Photon Dashboard)
3. Leave **Environment** on **Production**.
4. Add the credential's **OAuth Redirect URL** to your OAuth client in the Photon Dashboard. TODO(confirm, with link)
5. Click **Connect** and approve access to your project.

One-click **Connect**, without a Client ID, is coming soon.

The project is no longer part of the credential. Each node has a **Project Name or ID** field. Pick the project you used in v1.

## 3. Swap the nodes

Replace each v1 node with its v2 node. Then fix the expressions that read trigger fields: see [Trigger output](#trigger-output).

### Nodes

| v1 node | v2 node |
| --- | --- |
| **iMessage by Photon Trigger** (**On iMessage Event**) | **iMessage Trigger** |
| **Spectrum Message Trigger** (**On Spectrum Message**) | **iMessage Trigger**, or **Messaging (Photon) Trigger** for several channels |
| **iMessage by Photon** | **iMessage** |
| **Spectrum by Photon** | **iMessage**, or **Messaging (Photon)** for several channels |
| **Photon iMessage API** / **Spectrum Cloud API** credential | **Photon OAuth2 API** credential |

### Actions

All sending actions become **Message** > **Send** in v2. Pick the recipient with **Send To** and the kind of message with **Content**.

| v1 action | v2 |
| --- | --- |
| **Send Message** | **Message** > **Send**. **Send To**: **Contact** (one person) or **Group** (several). **Content**: **Text**. Set **From**. |
| **Send Attachment** | **Message** > **Send**. **Content**: **Image or File**. The file must be an n8n binary field. For a file on disk, add a **Read/Write Files from Disk** node first. |
| **Reply to Message** (Spectrum: **Reply in thread**) | **Message** > **Send**. **Send To**: **This Conversation**. **Conversation ID**: `{{ $json.conversationId }}`. To quote a message, set **Options** > **Reply to Message ID**. |
| **Send Voice Note** | **Message** > **Send**. **Content**: **Voice Note**. Binary field only. |
| **Send Rich Link** | Not available. Send the URL as **Text**. |
| **React to Message** | Not available. Stay on v1. |
| **Create Poll** | Not available. Stay on v1. |
| **Typing Indicator** | Not available on iMessage. |
| **Edit Message** | Not available on iMessage. |
| **Share Contact Card** | Not available. |
| **Set Chat Background** | Not available. |
| **Effect** (expert option) | Not available. Stay on v1. |
| - | New: **Message** > **Get**, **Get Many**, **Mark as Read**. |
| - | New: **Contact** > **Add**, **Remove**, for shared lines. |

### Fields

| v1 field | v2 field |
| --- | --- |
| **Recipients** | **To** (one person), or **Recipients** with **Send To** = **Group**. |
| **Send From Line** (iMessage) / **Line**: **Auto** or **Dedicated Line** (Spectrum) | **From**. Pick a dedicated line, or **Shared Line (Automatic)**. Leave it empty for **This Conversation**. |
| **Conversation With** + **Message ID** (Reply to Message) | **Conversation ID** + **Options** > **Reply to Message ID**. |
| **Message Text**, **Reply Text** | **Message**. |
| **Source**: **Binary Property** | **Input Binary Field**. |
| **Source**: **File Path** | Not available. Read the file into a binary field first. |
| **Show Expert Options** | Removed. v2 has no expert mode. |

Shared lines: on v2, each contact must be added with **Contact** > **Add** before the shared line can reply to them. The contact must text the line first. See [Shared lines and dedicated lines](imessage.md#shared-lines-and-dedicated-lines).

### Trigger output

| v1 field | v2 field | Notes |
| --- | --- | --- |
| `text` | `text` | |
| `sender` | `from` | |
| `linePhone` (iMessage), `phone` (Spectrum) | `to` | Your line, on new messages. |
| `spaceId` | `conversationId` | v2 IDs look like `pho_spc_...`. v1 IDs don't work in v2. |
| `spaceType` (`dm` or `group`) | `isGroup` (`true` or `false`) | |
| `messageId` | `messageId` | v2 IDs look like `pho_msg_...`. |
| `timestamp` | `receivedAt` | |
| `platform` (Spectrum) | `channel` | `imessage`, `whatsapp_business`, `sms` or `telegram`. |
| `event` (Spectrum) | `event` | `message.received`, `message.delivered` or `message.failed`. |
| `direction`, `senderPlatform`, `webhookId`, `eventHeader` (Spectrum) | - | Removed. Use **Trigger On** instead of `direction`. Duplicates are dropped for you. |
| - | `attachments` | New: files and voice notes. |
| - | `status`, `failureCode`, `failureReason`, `replyToMessageId`, `isEdit`, `editedMessageId` | New. |

For example, `{{ $json.sender }}` becomes `{{ $json.from }}`, and `{{ $json.spaceType === 'group' }}` becomes `{{ $json.isGroup }}`.

Spectrum trigger filters on sender, space or chat type become an **If** node after the trigger. The line filter becomes **Options** > **Only These Lines**.

Stored IDs from v1, such as space IDs saved in a sheet or database, don't work in v2. Use the IDs from the v2 trigger.

## 4. Re-activate the triggers

1. Deactivate the v1 workflow. Otherwise both workflows answer the same message.
2. Activate the v2 workflow. The **iMessage Trigger** registers its own webhook with Photon. You don't copy any URL.
3. Text your line and check the execution.

Self-hosted n8n needs public `https`. If you used `npm run dev:tunnel` with v1, see [Self-hosted n8n and https](imessage.md#self-hosted-n8n-and-https).

When every workflow runs on v2, uninstall `n8n-nodes-imessage` or `n8n-nodes-spectrum` from **Settings** > **Community Nodes**.
