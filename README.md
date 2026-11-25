# n8n-nodes-photon

Send and receive iMessage, WhatsApp, SMS and Telegram messages in n8n. Add the **iMessage Trigger**, connect an **AI Agent**, and reply in the same conversation: every Photon project comes with a shared iMessage line, so you can answer your first text in about 5 minutes. The triggers register their own webhooks, check signatures and drop duplicates. **Retry on Fail** never sends a message twice. One Photon account covers every channel.

## Nodes

| Node | What it does | Guide |
| --- | --- | --- |
| **iMessage** | Send iMessages, reply in a conversation, get messages, add contacts to your shared line. | [docs/imessage.md](docs/imessage.md) |
| **iMessage Trigger** | Starts a workflow when an iMessage arrives, is delivered or fails. | [docs/imessage.md](docs/imessage.md) |
| **WhatsApp**, **WhatsApp Trigger** | The same for WhatsApp. | [docs/whatsapp.md](docs/whatsapp.md) |
| **SMS**, **SMS Trigger** | The same for SMS. | [docs/sms.md](docs/sms.md) |
| **Telegram**, **Telegram Trigger** | The same for Telegram bots. | [docs/telegram.md](docs/telegram.md) |
| **Messaging (Photon)**, **Messaging (Photon) Trigger** | Every channel in one node, for multi-channel workflows and AI agents. | [docs/messaging-photon.md](docs/messaging-photon.md) |

The action nodes can also be used as tools by n8n's **AI Agent**. See [AI Agent tools](#ai-agent-tools) for what the model is told about each tool.

## Install

You need n8n 1.123 or later.

**n8n Cloud:** open the nodes panel, search for **iMessage** (or **WhatsApp**, **SMS**, **Telegram**) and click **Install**. TODO(confirm: n8n Cloud lists only verified community nodes.)

**Self-hosted n8n:**

1. Go to **Settings** > **Community Nodes**.
2. Click **Install a community node**.
3. Enter `n8n-nodes-photon` and click **Install**.

Without the UI, install the package in your n8n custom nodes folder, usually `~/.n8n/nodes`:

```bash
npm install n8n-nodes-photon
```

Then restart n8n.

Triggers need n8n to be reachable over public `https`. Set `WEBHOOK_URL` to that address. For local testing, use a tunnel such as `ngrok http 5678`.

To use the nodes as AI Agent tools on self-hosted n8n, set `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true`.

## Credential

All nodes use one **Photon OAuth2 API** credential.

1. Register an OAuth client with Photon in the Photon Dashboard. TODO(link)
2. In n8n, create a **Photon OAuth2 API** credential.
3. Enter the client's **Client ID** and **Client Secret**.
4. Choose the **Environment**: **Production**, or **Staging** if Photon gave you a staging account.
5. Add the credential's **OAuth Redirect URL** to your OAuth client. TODO(confirm, with link)
6. Click **Connect**, sign in to Photon and approve access to your project.

One-click **Connect**, without a Client ID or Client Secret, is coming soon.

Each node then has a **Project Name or ID** field to pick the Photon project.

## Quick start

Reply to every iMessage your line receives:

1. Add **iMessage Trigger**. Pick the credential and your project.
2. Add your own number as a contact: an **iMessage** node with **Contact** > **Add**. Run it once. The output's `lineNumber` is the number to text.
3. On the trigger, click **Listen for test event**. Text `lineNumber` from your phone.
4. Add an **iMessage** node after the trigger: **Message** > **Send**, **Send To**: **This Conversation**, and a **Message**. Leave **From** on **Line in the Conversation (Automatic)**.
5. Run it. The reply arrives on your phone. Activate the workflow.

Shared lines can only reply to contacts who texted first, in direct chats. To start conversations or message groups, get a dedicated line (business plan).

The full walkthrough, with an AI Agent variant: [docs/imessage.md](docs/imessage.md).

## AI Agent tools

Each tool node does one operation. The model learns what it does from the tool's **Tool Description**:

- **Set Automatically** (the default): the operation's action and the node's name, for example "Reply in a Telegram conversation in Telegram (Photon)". It says nothing about the channel's limits.
- **Set Manually**: exactly what you type in **Description**. n8n fills the field with the same action text when you switch, so replace it.

For a tool that sends, tell the model what the channel allows. Starting points, to adapt to the fields you let the model fill:

| Tool | Suggested description |
| --- | --- |
| **iMessage Tool**, Send | `Sends an iMessage. To answer someone, reply in their conversation using its conversationId. To start a conversation, use a phone number in international format, such as +14155550123, or an email address. A shared line can only reply to people who texted it first, and can't message groups.` |
| **WhatsApp Business Tool**, Send | `Sends a WhatsApp text message. To answer someone, reply in their conversation using its conversationId. WhatsApp only allows messages within 24 hours of the contact's last message, so don't message people who haven't written in the last 24 hours.` |
| **SMS Tool**, Send | `Sends an SMS. To answer someone, reply in their conversation using its conversationId. To start a conversation, use a US phone number in international format, such as +14155550123.` |
| **Telegram (Photon) Tool**, Send | `Replies in a Telegram chat. The bot can only reply in private chats that people started with it, using the chat's conversationId. It can't start conversations or message groups.` |
| **Telegram (Photon) Tool**, Delete | `Deletes a message the bot sent, by its messageId. Telegram can't delete messages older than 48 hours.` |
| **Messaging (Photon) Tool**, Send | `Sends a message. To answer someone, reply in their conversation using its conversationId: the reply goes out on that conversation's channel. To start a conversation, set channel to imessage, whatsapp_business or sms and use a phone number in international format, such as +14155550123. Telegram can only reply. WhatsApp only allows messages within 24 hours of the contact's last message. An iMessage shared line can only reply to people who texted it first.` |

## Docs

- [iMessage](docs/imessage.md)
- [WhatsApp](docs/whatsapp.md)
- [SMS](docs/sms.md)
- [Telegram](docs/telegram.md)
- [Messaging (Photon)](docs/messaging-photon.md): every channel in one workflow
- [Migrate from n8n-nodes-imessage and n8n-nodes-spectrum](docs/migration-v1.md)

## Development

```bash
npm install
npm run dev      # starts n8n with this package loaded, rebuilds on change
npm test         # unit tests
npm run verify   # lint, typecheck, tests, community package scan, English check
```

Tests run with one worker (`--maxWorkers=1`) on purpose. More workers can run the machine out of memory.

`npm run verify` is what CI runs. Run it before you open a pull request.

## License

[MIT](LICENSE)
