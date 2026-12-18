# iMessage for n8n (Photon)

`@photon-ai/n8n-nodes-imessage` connects [n8n](https://n8n.io) to [Photon](https://photon.codes), so your workflows and AI agents can send and receive iMessage messages. It has the **iMessage** and **iMessage Trigger** nodes.

Add the **iMessage Trigger**, connect an **AI Agent**, and reply in the same conversation. Every Photon project comes with a shared iMessage line, so you can answer your first text in about five minutes.

- **Sign in with Photon.** There's no Meta app, bot token or phone provider to set up in n8n.
- **A trigger that sets itself up.** Activating a workflow registers its webhook with Photon. Every event is signature-checked, and duplicates are dropped.
- **Safe retries.** **Retry on Fail** never sends a message twice.
- **Built for AI agents.** The action node also works as an **AI Agent** tool.

The nodes use the Photon v2 API (Photon's Beta 2.0 platform), so they need a v2 project. Using the Photon v1 nodes from `n8n-nodes-imessage` 0.3.x? See [Coming from n8n-nodes-imessage](#coming-from-n8n-nodes-imessage).

## Nodes

| Node                                                                                              | What it does                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [**iMessage**](https://photon.codes/docs/beta/integrations/n8n/imessage) and **iMessage Trigger** | Send iMessages and reply in conversations, get and list messages, find contacts and conversations, and manage the contacts on your shared line. The trigger starts a workflow when an iMessage arrives, is delivered or fails. |

## Requirements

- n8n 1.123 or later, on n8n Cloud or self-hosted.
- A **Photon v2 project**, created in the [Photon v2 dashboard](https://app.beta.photon.codes). Projects on Photon v1 (Stable) don't work with these nodes.
- **Self-hosted n8n only:** a public `https` address for the trigger. Set `WEBHOOK_URL` to it. For local testing, use a tunnel such as `ngrok http 5678`.

## Install

**n8n Cloud:** once n8n has verified this package, open the nodes panel, search for **iMessage** and click **Install**.

**Self-hosted n8n:**

1. Go to **Settings** > **Community Nodes**.
2. Click **Install a community node**.
3. Enter `@photon-ai/n8n-nodes-imessage` and click **Install**.

Without the UI, run `npm install @photon-ai/n8n-nodes-imessage` in your n8n custom nodes folder (usually `~/.n8n/nodes`), then restart n8n.

To use the node as an AI Agent tool on self-hosted n8n, set `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true`.

## Connect your Photon account

The nodes use the **Photon (iMessage) OAuth2 API** credential. Each Photon package has its own credential, so if you install more than one package, sign in to Photon once for each.

1. In n8n, create a **Photon (iMessage) OAuth2 API** credential.
2. Click **Connect** and sign in to Photon. There's no client ID or secret to enter.
3. On the consent page, pick your organization, choose **All projects**, and approve.

Each node then has a **Project Name or ID** field to pick the Photon project.

Coming from `n8n-nodes-photon-imessage`, this package's name before 1.0.0? It declares the same credential type, so your saved credentials keep working, but the two can't be installed together. Uninstall `n8n-nodes-photon-imessage` first, then replace its nodes: see [Coming from an earlier package](https://github.com/photon-hq/n8n/tree/main/packages/n8n-nodes-photon#coming-from-an-earlier-package).

## Quick start: reply to an iMessage

1. Add an **iMessage Trigger**, then pick the credential and your project.
2. Add your own number as a contact: add an **iMessage** node with **Contact** > **Add** and run it once. The output's `lineNumber` is the number to text.
3. On the trigger, click **Listen for test event**, then text `lineNumber` from your phone.
4. After the trigger, add an **iMessage** node: **Message** > **Send**, **Send To**: **This Conversation**, and type a **Message**.
5. Run it. The reply arrives on your phone. Activate the workflow to answer every text.

Shared lines can only reply to contacts who texted first, and only in direct chats. To start conversations or message groups, get a dedicated line. For the full walkthrough, including an AI Agent version, see the [iMessage guide](https://photon.codes/docs/beta/integrations/n8n/imessage).

## Coming from n8n-nodes-imessage

`n8n-nodes-imessage` 0.3.x has the Photon v1 nodes **iMessage by Photon** and **iMessage by Photon Trigger**, which use the Photon v1 API. This package doesn't replace them in place: the two packages can be installed side by side, and your v1 workflows keep running until you rebuild them with these nodes. [Migrate from v1](https://photon.codes/docs/beta/integrations/n8n/migrate-from-v1) maps every v1 action and field. When no workflow uses the v1 nodes, uninstall `n8n-nodes-imessage`. The same goes for `n8n-nodes-imessage` 1.0.0 and 1.0.1, whose nodes are built on Spectrum and use a **Photon Spectrum API** credential.

## AI Agent tools

The model learns what a tool does from its **Tool Description**. **Set Automatically** (the default) only gives the operation and node name. For a tool that sends, choose **Set Manually** and describe what the channel allows. A starting point:

| Tool                    | Suggested description                                                                                                                                                                                                                                                                               |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **iMessage Tool**, Send | `Sends an iMessage. To answer someone, reply in their conversation using its conversationId. To start a conversation, use a phone number in international format, such as +14155550123, or an email address. A shared line can only reply to people who texted it first, and can't message groups.` |

## Other Photon packages

- [`@photon-ai/n8n-nodes-whatsapp`](https://www.npmjs.com/package/@photon-ai/n8n-nodes-whatsapp): **WhatsApp Business** and **WhatsApp Business Trigger**
- [`@photon-ai/n8n-nodes-sms`](https://www.npmjs.com/package/@photon-ai/n8n-nodes-sms): **SMS** and **SMS Trigger**
- [`@photon-ai/n8n-nodes-telegram`](https://www.npmjs.com/package/@photon-ai/n8n-nodes-telegram): **Telegram (Photon)** and **Telegram (Photon) Trigger**
- [`@photon-ai/n8n-nodes-photon`](https://www.npmjs.com/package/@photon-ai/n8n-nodes-photon): **Messaging (Photon)** and **Messaging (Photon) Trigger**

## Documentation

- [iMessage guide](https://photon.codes/docs/beta/integrations/n8n/imessage)
- [Photon for n8n overview](https://photon.codes/docs/beta/integrations/n8n)

## Support

- Bugs and feature requests: [GitHub issues](https://github.com/photon-hq/n8n/issues)
- Photon account, lines and billing: [support@photon.codes](mailto:support@photon.codes)

## License

[MIT](https://github.com/photon-hq/n8n/blob/main/LICENSE)
