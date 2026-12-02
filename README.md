# Photon for n8n

`n8n-nodes-photon` connects [n8n](https://n8n.io) to [Photon](https://photon.codes), so your workflows and AI agents can send and receive **iMessage**, **WhatsApp Business**, **SMS** and **Telegram** messages.

Add the **iMessage Trigger**, connect an **AI Agent**, and reply in the same conversation. Every Photon project comes with a shared iMessage line, so you can answer your first text in about five minutes.

- **One account for every channel.** Sign in to Photon once. There's no Meta app, bot token or phone provider to set up in n8n.
- **Triggers that set themselves up.** Activating a workflow registers its webhook with Photon. Every event is signature-checked, and duplicates are dropped.
- **Safe retries.** **Retry on Fail** never sends a message twice.
- **Built for AI agents.** Every action node also works as an **AI Agent** tool.

The nodes use the Photon v2 API (Photon's Beta 2.0 platform), so they need a v2 project.

## Nodes

| Node | What it does |
| --- | --- |
| [**iMessage**](https://photon.codes/docs/beta/integrations/n8n/imessage) and **iMessage Trigger** | Send iMessages and reply in conversations, get and list messages, find contacts and conversations, and manage the contacts on your shared line. The trigger starts a workflow when an iMessage arrives, is delivered or fails. |
| [**WhatsApp Business**](https://photon.codes/docs/beta/integrations/n8n/whatsapp) and trigger | Reply on WhatsApp Business within Meta's 24-hour window, without creating a Meta app. |
| [**SMS**](https://photon.codes/docs/beta/integrations/n8n/sms) and trigger | Send texts and MMS from US numbers, for example as a fallback when iMessage can't be delivered. |
| [**Telegram (Photon)**](https://photon.codes/docs/beta/integrations/n8n/telegram) and trigger | Reply, edit, delete and show typing as your Telegram bot. |
| [**Messaging (Photon)**](https://photon.codes/docs/beta/integrations/n8n/messaging) and trigger | Every channel in one node, so one workflow or AI agent can answer on all of them. |

## Requirements

- n8n 1.123 or later, on n8n Cloud or self-hosted.
- A **Photon v2 project**, created in the [Photon v2 dashboard](https://app.beta.photon.codes). Projects on Photon v1 (Stable) don't work with these nodes. If your workflows use `n8n-nodes-imessage` or `n8n-nodes-spectrum`, see [Migrate from v1](https://photon.codes/docs/beta/integrations/n8n/migrate-from-v1).
- **Self-hosted n8n only:** a public `https` address for the triggers. Set `WEBHOOK_URL` to it. For local testing, use a tunnel such as `ngrok http 5678`.

## Install

**n8n Cloud:** once n8n has verified the package, open the nodes panel, search for **iMessage** (or **WhatsApp**, **SMS**, **Telegram**) and click **Install**.

**Self-hosted n8n:**

1. Go to **Settings** > **Community Nodes**.
2. Click **Install a community node**.
3. Enter `n8n-nodes-photon` and click **Install**.

Without the UI, run `npm install n8n-nodes-photon` in your n8n custom nodes folder (usually `~/.n8n/nodes`), then restart n8n.

To use the nodes as AI Agent tools on self-hosted n8n, set `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true`.

## Connect your Photon account

All nodes share one **Photon OAuth2 API** credential.

1. In n8n, create a **Photon OAuth2 API** credential.
2. Click **Connect** and sign in to Photon. There's no client ID or secret to enter.
3. On the consent page, pick your organization, choose **All projects**, and approve.

Each node then has a **Project** field to pick the Photon project.

## Quick start: reply to an iMessage

1. Add an **iMessage Trigger**, then pick the credential and your project.
2. Add your own number as a contact: add an **iMessage** node with **Contact** > **Add** and run it once. The output's `lineNumber` is the number to text.
3. On the trigger, click **Listen for test event**, then text `lineNumber` from your phone.
4. After the trigger, add an **iMessage** node: **Message** > **Send**, **Send To**: **This Conversation**, and type a **Message**.
5. Run it. The reply arrives on your phone. Activate the workflow to answer every text.

Shared lines can only reply to contacts who texted first, and only in direct chats. To start conversations or message groups, get a dedicated line. For the full walkthrough, including an AI Agent version, see the [iMessage guide](https://photon.codes/docs/beta/integrations/n8n/imessage).

## AI Agent tools

The model learns what a tool does from its **Tool Description**. **Set Automatically** (the default) only gives the operation and node name, for example "Reply in a Telegram conversation in Telegram (Photon)". For a tool that sends, choose **Set Manually** and describe what the channel allows. Starting points:

| Tool | Suggested description |
| --- | --- |
| **iMessage Tool**, Send | `Sends an iMessage. To answer someone, reply in their conversation using its conversationId. To start a conversation, use a phone number in international format, such as +14155550123, or an email address. A shared line can only reply to people who texted it first, and can't message groups.` |
| **WhatsApp Business Tool**, Send | `Sends a WhatsApp text message. To answer someone, reply in their conversation using its conversationId. WhatsApp only allows messages within 24 hours of the contact's last message, so don't message people who haven't written in the last 24 hours.` |
| **SMS Tool**, Send | `Sends an SMS. To answer someone, reply in their conversation using its conversationId. To start a conversation, use a US phone number in international format, such as +14155550123.` |
| **Telegram (Photon) Tool**, Send | `Replies in a Telegram chat. The bot can only reply in private chats that people started with it, using the chat's conversationId. It can't start conversations or message groups.` |
| **Telegram (Photon) Tool**, Delete | `Deletes a message the bot sent, by its messageId. Telegram can't delete messages older than 48 hours.` |
| **Messaging (Photon) Tool**, Send | `Sends a message. To answer someone, reply in their conversation using its conversationId: the reply goes out on that conversation's channel. To start a conversation, set channel to imessage, whatsapp_business or sms and use a phone number in international format, such as +14155550123. Telegram can only reply. WhatsApp only allows messages within 24 hours of the contact's last message. An iMessage shared line can only reply to people who texted it first.` |

## Documentation

- [Overview](https://photon.codes/docs/beta/integrations/n8n)
- Channels: [iMessage](https://photon.codes/docs/beta/integrations/n8n/imessage), [WhatsApp Business](https://photon.codes/docs/beta/integrations/n8n/whatsapp), [SMS](https://photon.codes/docs/beta/integrations/n8n/sms), [Telegram](https://photon.codes/docs/beta/integrations/n8n/telegram)
- [Messaging (Photon)](https://photon.codes/docs/beta/integrations/n8n/messaging): every channel in one workflow
- [Migrate from n8n-nodes-imessage or n8n-nodes-spectrum](https://photon.codes/docs/beta/integrations/n8n/migrate-from-v1)

## Support

- Bugs and feature requests: [GitHub issues](https://github.com/photon-hq/n8n/issues)
- Photon account, lines and billing: [support@photon.codes](mailto:support@photon.codes)

## Development

```bash
npm install
npm run dev      # n8n with this package loaded, rebuilt on change
npm run verify   # lint, typecheck, tests, community-package scan, English check (what CI runs)
```

## License

[MIT](LICENSE)
