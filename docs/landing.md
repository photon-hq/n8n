# Landing page draft: n8n on photon.codes

Outline and copy for an n8n page on photon.codes. TODO(link: final URL, for example photon.codes/n8n)

Audience: n8n builders who searched for a channel, usually "iMessage". Most have never heard of Photon. They want a first message working in about 5 minutes.

Notes for the page:

- Lead with the outcome and the channel. Photon comes second.
- Lead with replies (AI agents, support bots). They work on the shared line every project gets. Sending first needs a dedicated line, which comes with a business plan.
- Use the user's words: conversation, contact, channel, line.
- Don't name other node packages. Refer to them as "other iMessage nodes".

---

## 1. Hero

**Headline:** Reply to iMessages with an AI agent in n8n

**Subhead:** Add the iMessage Trigger, connect your AI Agent, and answer every text. Works on n8n Cloud and self-hosted. No Mac required. TODO(confirm "No Mac required")

**Primary button:** Get started free. TODO(link: sign-up)

**Secondary button:** Use the template. TODO(link: "Reply to iMessages with an AI agent" template)

**Visual:** an n8n canvas with three nodes: **iMessage Trigger** > **AI Agent** > **iMessage** (**Send To**: **This Conversation**). Next to it, a phone showing a text and the agent's answer. TODO(design)

**Under the hero:** Also on WhatsApp, SMS and Telegram.

## 2. How it works

Three steps, with one screenshot each. TODO(screenshots)

1. **Install `@photon-ai/n8n-nodes-imessage`.** Search "iMessage" in the n8n nodes panel, or install it from **Settings** > **Community Nodes**.
2. **Connect Photon.** Create the **Photon (iMessage) OAuth2 API** credential and click **Connect**. Your project comes with a shared iMessage line.
3. **Text your line.** Add your number as a contact, text the line, and watch the trigger fire. Add a reply step and you're live.

Link: Read the 5-minute guide. TODO(link: https://photon.codes/docs/beta/integrations/n8n/imessage)

## 3. Why Photon

Three cards.

**A trigger that just works**
The iMessage Trigger registers its own webhook when you activate the workflow, and removes it when you stop. It checks every delivery's signature and drops duplicates, so a retried delivery never runs your workflow twice. Other iMessage nodes have no trigger at all.

**Nodes named by channel**
Search "iMessage", "WhatsApp", "SMS" or "Telegram" and you'll find a node with that name. Each speaks n8n: **Send To** a contact, a group, or **This Conversation** to reply. Errors tell you what to do next, in plain English.

**One account for every channel**
One Photon account covers iMessage, WhatsApp, SMS and Telegram. Each package has its own credential, so you sign in to Photon once per package you install. Use **Messaging (Photon)** to answer all four with one AI agent. Replies go out on the channel and line the message came in on.

Optional fourth card:

**Safe to retry**
Turn on **Retry on Fail** without worrying. A retried send is never delivered twice.

## 4. The four channels

A row of four tiles. Each links to its guide.

| Channel | Tile copy | Link |
| --- | --- | --- |
| iMessage | Blue bubbles from your workflow. Reply on the shared line every project gets, or send first from a dedicated line. | TODO(link: imessage guide) |
| WhatsApp | Answer WhatsApp messages from your business number. | TODO(link: whatsapp guide) |
| SMS | Text US numbers from n8n, with delivery and failure events. | TODO(link: sms guide) |
| Telegram | Run a Telegram bot from n8n. | TODO(link: telegram guide) |

TODO(confirm with the channel owners: each tile's copy matches what the WhatsApp, SMS and Telegram nodes ship with.)

## 5. Templates

Cards with a **Use template** button. TODO(links for each)

- **Reply to iMessages with an AI agent.** iMessage Trigger > AI Agent > iMessage reply. Works on the shared line.
- **Answer iMessage, WhatsApp, SMS and Telegram with one AI agent.** One Messaging (Photon) Trigger per channel > one **Incoming** node (No Operation) > AI Agent with Messaging (Photon) as a tool > reply in the same conversation. One reply node answers every channel.

TODO(decide: more templates, for example "Get notified when a message fails", built on the trigger's **Failed** event.)

## 6. Shared and dedicated lines

Short section, two columns.

**Shared line, on every project**
Reply to people who text you first. Add each contact in n8n with **Contact** > **Add**; they text the number they're given, and your workflow can answer. Direct chats only.

**Dedicated line, with a business plan**
Your own number. Start conversations, message groups, and send reminders and alerts. TODO(link: pricing)

## 7. FAQ

**Does it work on n8n Cloud?**
Yes. Search "iMessage" in the nodes panel and install it. TODO(confirm: n8n Cloud lists only verified community nodes; this needs n8n to verify `@photon-ai/n8n-nodes-imessage`; until then the nodes panel doesn't offer it.)

**Does it work on self-hosted n8n?**
Yes, on n8n 1.123 or later. Install `@photon-ai/n8n-nodes-imessage` from **Settings** > **Community Nodes** (or `@photon-ai/n8n-nodes-whatsapp`, `-sms`, `-telegram`, or `@photon-ai/n8n-nodes-photon` for every channel in one node). n8n must be reachable over public https so Photon can deliver messages to the trigger. For local testing, a tunnel such as ngrok works.

**What's the difference between a shared line and a dedicated line?**
Every project gets a shared iMessage line. It can reply to contacts who texted it first, in direct chats. A dedicated line is your own number: it can start conversations and message groups. Dedicated lines come with a business plan.

**Can my workflow text someone first?**
Yes, from a dedicated line. On the shared line, the contact has to text first.

**How much does it cost?**
TODO(pricing: short answer, then a link to the pricing page.)

**Do I need a Mac or an Apple ID?**
TODO(confirm, then answer.)

**Can an AI agent use it as a tool?**
Yes. The iMessage and Messaging (Photon) nodes can be added as tools to n8n's AI Agent. On self-hosted n8n, set `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true`.

**Will a retry send my message twice?**
No. Every send carries an idempotency key, so n8n's **Retry on Fail** never delivers the same message twice.

**I use the old iMessage or Spectrum nodes. Should I switch?**
If you reply to texts, send text, files or voice notes, yes. If you rely on tapbacks, polls or message effects, stay on the old nodes for now. TODO(link: migration guide)

**Where do I get help?**
TODO(link: support or community)

## 8. Final call to action

**Headline:** Your first iMessage reply, in 5 minutes.

**Button:** Get started free. TODO(link)

**Secondary link:** Read the docs. TODO(link)

---

## SEO

- **Title:** Reply to iMessages with an AI agent in n8n | Photon
- **Meta description:** Send and receive iMessages in n8n. Add the iMessage Trigger, connect an AI Agent and reply on the shared line every Photon project gets. Also WhatsApp, SMS and Telegram.
- **Keywords to cover in copy:** n8n iMessage, iMessage node, iMessage trigger, n8n AI agent iMessage, n8n WhatsApp, n8n SMS, n8n Telegram.
