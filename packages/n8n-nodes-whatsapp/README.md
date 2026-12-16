# WhatsApp Business for n8n (Photon)

`@photon-ai/n8n-nodes-whatsapp` connects [n8n](https://n8n.io) to [Photon](https://photon.codes), so your workflows and AI agents can send and receive WhatsApp Business messages. It has the **WhatsApp Business** and **WhatsApp Business Trigger** nodes.

Connect your WhatsApp Business number in the Photon Dashboard once. There is no Meta app to create, and Photon keeps the Meta access for you.

- **Sign in with Photon.** There's no Meta app, bot token or phone provider to set up in n8n.
- **A trigger that sets itself up.** Activating a workflow registers its webhook with Photon. Every event is signature-checked, and duplicates are dropped.
- **Safe retries.** **Retry on Fail** never sends a message twice.
- **Built for AI agents.** The action node also works as an **AI Agent** tool.

The nodes use the Photon v2 API (Photon's Beta 2.0 platform), so they need a v2 project.

## Nodes

| Node                                                                                          | What it does                                                                          |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| [**WhatsApp Business**](https://photon.codes/docs/beta/integrations/n8n/whatsapp) and trigger | Reply on WhatsApp Business within Meta's 24-hour window, without creating a Meta app. |

## Requirements

- n8n 1.123 or later, on n8n Cloud or self-hosted.
- A **Photon v2 project**, created in the [Photon v2 dashboard](https://app.beta.photon.codes). Projects on Photon v1 (Stable) don't work with these nodes. If your workflows use `n8n-nodes-imessage` 0.3.x or `n8n-nodes-spectrum`, see [Migrate from v1](https://photon.codes/docs/beta/integrations/n8n/migrate-from-v1).
- **Self-hosted n8n only:** a public `https` address for the trigger. Set `WEBHOOK_URL` to it. For local testing, use a tunnel such as `ngrok http 5678`.

## Install

**n8n Cloud:** once n8n has verified this package, open the nodes panel, search for **WhatsApp** and click **Install**.

**Self-hosted n8n:**

1. Go to **Settings** > **Community Nodes**.
2. Click **Install a community node**.
3. Enter `@photon-ai/n8n-nodes-whatsapp` and click **Install**.

Without the UI, run `npm install @photon-ai/n8n-nodes-whatsapp` in your n8n custom nodes folder (usually `~/.n8n/nodes`), then restart n8n.

To use the node as an AI Agent tool on self-hosted n8n, set `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true`.

## Connect your Photon account

The nodes use the **Photon (WhatsApp) OAuth2 API** credential. Each Photon package has its own credential, so if you install more than one package, sign in to Photon once for each.

1. In n8n, create a **Photon (WhatsApp) OAuth2 API** credential.
2. Click **Connect** and sign in to Photon. There's no client ID or secret to enter.
3. On the consent page, pick your organization, choose **All projects**, and approve.

Each node then has a **Project Name or ID** field to pick the Photon project.

Coming from `n8n-nodes-photon-whatsapp`, this package's name before 1.0.0? It declares the same credential type, so your saved credentials keep working, but the two can't be installed together. Uninstall `n8n-nodes-photon-whatsapp` first, then replace its nodes: see [Coming from an earlier package](https://github.com/photon-hq/n8n/tree/main/packages/n8n-nodes-photon#coming-from-an-earlier-package).

## AI Agent tools

The model learns what a tool does from its **Tool Description**. **Set Automatically** (the default) only gives the operation and node name. For a tool that sends, choose **Set Manually** and describe what the channel allows. A starting point:

| Tool                             | Suggested description                                                                                                                                                                                                                                    |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **WhatsApp Business Tool**, Send | `Sends a WhatsApp text message. To answer someone, reply in their conversation using its conversationId. WhatsApp only allows messages within 24 hours of the contact's last message, so don't message people who haven't written in the last 24 hours.` |

## Other Photon packages

- [`@photon-ai/n8n-nodes-imessage`](https://www.npmjs.com/package/@photon-ai/n8n-nodes-imessage): **iMessage** and **iMessage Trigger**
- [`@photon-ai/n8n-nodes-sms`](https://www.npmjs.com/package/@photon-ai/n8n-nodes-sms): **SMS** and **SMS Trigger**
- [`@photon-ai/n8n-nodes-telegram`](https://www.npmjs.com/package/@photon-ai/n8n-nodes-telegram): **Telegram (Photon)** and **Telegram (Photon) Trigger**
- [`@photon-ai/n8n-nodes-photon`](https://www.npmjs.com/package/@photon-ai/n8n-nodes-photon): **Messaging (Photon)** and **Messaging (Photon) Trigger**

## Documentation

- [WhatsApp Business guide](https://photon.codes/docs/beta/integrations/n8n/whatsapp)
- [Photon for n8n overview](https://photon.codes/docs/beta/integrations/n8n)

## Support

- Bugs and feature requests: [GitHub issues](https://github.com/photon-hq/n8n/issues)
- Photon account, lines and billing: [support@photon.codes](mailto:support@photon.codes)

## License

[MIT](https://github.com/photon-hq/n8n/blob/main/LICENSE)
