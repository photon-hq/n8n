# Photon Messaging for n8n

`@photon-ai/n8n-nodes-photon` connects [n8n](https://n8n.io) to [Photon](https://photon.codes), so your workflows and AI agents can send and receive iMessage, WhatsApp Business, SMS and Telegram messages. It has the **Messaging (Photon)** and **Messaging (Photon) Trigger** nodes.

One node for every channel, so one workflow or AI agent can answer on all of them. The trigger listens to the lines you pick on one channel; add one trigger per channel.

- **Sign in with Photon.** There's no Meta app, bot token or phone provider to set up in n8n.
- **A trigger that sets itself up.** Activating a workflow registers its webhook with Photon. Every event is signature-checked, and duplicates are dropped.
- **Safe retries.** **Retry on Fail** never sends a message twice.
- **Built for AI agents.** The action node also works as an **AI Agent** tool.

The nodes use the Photon v2 API (Photon's Beta 2.0 platform), so they need a v2 project.

## Nodes

| Node                                                                                            | What it does                                                                      |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| [**Messaging (Photon)**](https://photon.codes/docs/beta/integrations/n8n/messaging) and trigger | Every channel in one node, so one workflow or AI agent can answer on all of them. |

## Requirements

- n8n 1.123 or later, on n8n Cloud or self-hosted.
- A **Photon v2 project**, created in the [Photon v2 dashboard](https://app.beta.photon.codes). Projects on Photon v1 (Stable) don't work with these nodes. If your workflows use `n8n-nodes-imessage` 0.3.x or `n8n-nodes-spectrum`, see [Migrate from v1](https://photon.codes/docs/beta/integrations/n8n/migrate-from-v1).
- **Self-hosted n8n only:** a public `https` address for the trigger. Set `WEBHOOK_URL` to it. For local testing, use a tunnel such as `ngrok http 5678`.

## Install

**n8n Cloud:** once n8n has verified this package, open the nodes panel, search for **Messaging** and click **Install**.

**Self-hosted n8n:**

1. Go to **Settings** > **Community Nodes**.
2. Click **Install a community node**.
3. Enter `@photon-ai/n8n-nodes-photon` and click **Install**.

Without the UI, run `npm install @photon-ai/n8n-nodes-photon` in your n8n custom nodes folder (usually `~/.n8n/nodes`), then restart n8n.

To use the node as an AI Agent tool on self-hosted n8n, set `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true`.

## Connect your Photon account

The nodes use the **Photon OAuth2 API** credential, the same credential type as `n8n-nodes-photon`, so credentials you made with it keep working. Each Photon package has its own credential, so if you install more than one package, sign in to Photon once for each.

1. In n8n, create a **Photon OAuth2 API** credential.
2. Click **Connect** and sign in to Photon. There's no client ID or secret to enter.
3. On the consent page, pick your organization, choose **All projects**, and approve.

Each node then has a **Project Name or ID** field to pick the Photon project.

## Coming from an earlier package

Before 1.0.0 the Photon packages were published without the `@photon-ai` scope. The scoped packages have the same nodes, and each declares the same credential type as the package it replaces:

| Earlier package             | Now                             |
| --------------------------- | ------------------------------- |
| `n8n-nodes-photon`          | `@photon-ai/n8n-nodes-photon`   |
| `n8n-nodes-photon-imessage` | `@photon-ai/n8n-nodes-imessage` |
| `n8n-nodes-photon-whatsapp` | `@photon-ai/n8n-nodes-whatsapp` |
| `n8n-nodes-photon-sms`      | `@photon-ai/n8n-nodes-sms`      |
| `n8n-nodes-photon-telegram` | `@photon-ai/n8n-nodes-telegram` |

The node types changed with the package name (for example, `n8n-nodes-photon.photonMessaging` became `@photon-ai/n8n-nodes-photon.photonMessaging`), so each node in your workflows must be replaced. n8n won't install two packages that declare the same credential type, so for each package:

1. Note the settings of the nodes that use it.
2. Uninstall the earlier package. Workflows that use it stop working until their nodes are replaced.
3. Install the `@photon-ai` package. Your saved credentials work again, because the credential type is the same.
4. Replace each node with the new one and set it up as before.

### From n8n-nodes-photon 0.1.x

Up to 0.1.x, `n8n-nodes-photon` also had the iMessage, WhatsApp Business, SMS and Telegram (Photon) nodes. n8n allows one node and one trigger per package, so each now has its own package: `@photon-ai/n8n-nodes-imessage`, `-whatsapp`, `-sms` and `-telegram`. Their credential types differ from 0.1.x, so you can install them next to 0.1.x, rebuild those workflows with them, and create the credential each needs (for example **Photon (iMessage) OAuth2 API**). Then move to `@photon-ai/n8n-nodes-photon` as above. Your 0.1.x **Photon OAuth2 API** credential works with it.

### Triggers with a Channels filter

The 0.1.x **Messaging (Photon) Trigger**, which `n8n-nodes-photon` 2.0.0 kept as version 1, had an optional **Channels** filter, and an empty filter meant every channel. These triggers can't be set up as before. Now each trigger has a required **Channel** and required **Lines**: the project's own lines on that channel. Shared lines can't be chosen, and activation fails if a chosen line isn't on that channel or was removed. To listen to a shared iMessage line, use the **iMessage Trigger**. Add one trigger per channel if the workflow answered several. If the workflow references the trigger by name (`$('Messaging (Photon) Trigger')`), connect all triggers to one No Operation node and reference that node instead.

## AI Agent tools

The model learns what a tool does from its **Tool Description**. **Set Automatically** (the default) only gives the operation and node name. For a tool that sends, choose **Set Manually** and describe what the channel allows. A starting point:

| Tool                              | Suggested description                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Messaging (Photon) Tool**, Send | `Sends a message. To answer someone, reply in their conversation using its conversationId: the reply goes out on that conversation's channel. To start a conversation, set channel to imessage, whatsapp_business or sms and use a phone number in international format, such as +14155550123. Telegram can only reply. WhatsApp only allows messages within 24 hours of the contact's last message. An iMessage shared line can only reply to people who texted it first.` |

## Other Photon packages

- [`@photon-ai/n8n-nodes-imessage`](https://www.npmjs.com/package/@photon-ai/n8n-nodes-imessage): **iMessage** and **iMessage Trigger**
- [`@photon-ai/n8n-nodes-whatsapp`](https://www.npmjs.com/package/@photon-ai/n8n-nodes-whatsapp): **WhatsApp Business** and **WhatsApp Business Trigger**
- [`@photon-ai/n8n-nodes-sms`](https://www.npmjs.com/package/@photon-ai/n8n-nodes-sms): **SMS** and **SMS Trigger**
- [`@photon-ai/n8n-nodes-telegram`](https://www.npmjs.com/package/@photon-ai/n8n-nodes-telegram): **Telegram (Photon)** and **Telegram (Photon) Trigger**

## Documentation

- [Messaging (Photon) guide](https://photon.codes/docs/beta/integrations/n8n/messaging)
- [Photon for n8n overview](https://photon.codes/docs/beta/integrations/n8n)

## Support

- Bugs and feature requests: [GitHub issues](https://github.com/photon-hq/n8n/issues)
- Photon account, lines and billing: [support@photon.codes](mailto:support@photon.codes)

## License

[MIT](https://github.com/photon-hq/n8n/blob/main/LICENSE)
