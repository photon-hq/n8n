# Send and receive iMessages in n8n

The **iMessage** and **iMessage Trigger** nodes let an n8n workflow answer iMessages and send them. They come in the `@photon-ai/n8n-nodes-imessage` package and run on Photon.

You can send your first reply in about 5 minutes.

- [What you need](#what-you-need)
- [Shared lines and dedicated lines](#shared-lines-and-dedicated-lines)
- [Quick start: reply to an iMessage](#quick-start-reply-to-an-imessage)
- [Reply with an AI agent](#reply-with-an-ai-agent)
- [Send first on a dedicated line](#send-first-on-a-dedicated-line)
- [iMessage node reference](#imessage-node-reference)
- [iMessage Trigger reference](#imessage-trigger-reference)
- [Errors](#errors)
- [Retries and idempotency](#retries-and-idempotency)

## What you need

- n8n 1.123 or later, on n8n Cloud or self-hosted.
- A Photon account with a project. Every project gets a shared iMessage line. Sign up in the Photon Dashboard. TODO(link)
- A phone with iMessage, to test.
- Self-hosted only: n8n must be reachable over public `https`. The trigger refuses `http` webhook URLs. See [Self-hosted n8n and https](#self-hosted-n8n-and-https).

## Shared lines and dedicated lines

A line is the phone number your workflow texts from.

| | Shared line | Dedicated line |
| --- | --- | --- |
| Who gets it | Every project | Business plan. TODO(link: pricing) |
| Reply to people who texted first | Yes | Yes |
| Start a conversation | No | Yes |
| Group conversations | No, direct chats only | Yes |
| Setup per contact | Add each contact with **Contact** > **Add** | None |

On a shared line:

1. Add each contact with the iMessage node's **Contact** > **Add** action. The output gives the line number they should text.
2. The contact texts that number first.
3. Only then can the line reply, and only in direct chats.

Each added contact uses one shared-line seat. **Contact** > **Remove** frees the seat.

## Quick start: reply to an iMessage

This builds a workflow that answers every iMessage your line receives.

### 1. Install the community node

On n8n Cloud:

1. Open the nodes panel and search for **iMessage**.
2. Pick **iMessage** from `@photon-ai/n8n-nodes-imessage` and click **Install**.

TODO(confirm): n8n Cloud only lists verified community nodes. This works once n8n has verified `@photon-ai/n8n-nodes-imessage`. Until then, the nodes panel only offers other iMessage nodes, such as the Photon v1 nodes in `n8n-nodes-imessage`.

On self-hosted n8n:

1. Go to **Settings** > **Community Nodes**.
2. Click **Install a community node**.
3. Enter `@photon-ai/n8n-nodes-imessage`, accept the risk notice and click **Install**.

### 2. Add iMessage Trigger and create the credential

1. Create a workflow. Add the **iMessage Trigger** node.
2. In **Credential to connect with**, choose **Create new credential**: **Photon (iMessage) OAuth2 API**.
3. Click **Connect** and sign in to Photon. On the consent page, pick your organization and projects, and approve.
4. Close the credential. Back on the trigger, pick your project in **Project Name or ID**.
5. Leave **Trigger On** set to **New Message**.

Choose **All projects** on the consent page. The **Project Name or ID** list shows every project in the organization, and a project you didn't approve fails with a permission error.

### 3. Add your phone number as a contact

Skip this step if your project has a dedicated line. In step 4, text the dedicated line instead.

1. Add an **iMessage** node after the trigger. Don't connect it yet. You only run it once.
2. Set **Resource** to **Contact** and **Operation** to **Add**.
3. Pick your project.
4. In **Phone Number or Email**, enter your own number, for example `+14155550123`.
5. Click **Execute step**.

The output tells you which number to text:

```json
{
  "contactId": "...",
  "handle": "+14155550123",
  "lineNumber": "+14155550100",
  "alreadyAdded": false,
  "waitingForFirstText": true,
  "instructions": "Text +14155550100 from +14155550123 to start the conversation."
}
```

You can now delete this node, or keep it disabled for the next contact.

### 4. Text the line and see the test event

1. Open the **iMessage Trigger** and click **Listen for test event**.
2. From your phone, text the `lineNumber` from step 3. Any text works, for example `Hi`.
3. The trigger shows the message. Note `conversationId`, `from` and `text`.

If nothing arrives, check that you texted from the same number you added in step 3.

### 5. Reply in the conversation

1. Add an **iMessage** node after the trigger and connect it.
2. Keep **Resource** on **Message** and **Operation** on **Send**.
3. Pick your project.
4. Set **Send To** to **This Conversation**. **Conversation ID** is already `{{ $json.conversationId }}`.
5. Leave **From** on **Line in the Conversation (Automatic)**. The reply then goes out from the line that received the message.
6. Set **Message**, for example `Thanks, we got your message: {{ $json.text }}`.
7. Click **Execute step**. The reply arrives on your phone.

Activate the workflow to answer every new message. Activating registers the trigger's webhook with Photon. Deactivating removes it.

## Reply with an AI agent

Template: **Reply to iMessages with an AI agent**. TODO(link: template)

Put an **AI Agent** between the trigger and the reply:

1. **iMessage Trigger**, as in the quick start.
2. **AI Agent**:
   - Set the prompt source to **Define below**, and the prompt to `{{ $json.text }}`.
   - Connect a chat model.
   - Optional: connect a **Simple Memory**. Set **Session ID** to **Define below** and **Key** to `{{ $('iMessage Trigger').item.json.conversationId }}`. Each conversation then gets its own memory.
3. **iMessage**, **Message** > **Send**:
   - **Send To**: **This Conversation**.
   - **Conversation ID**: `{{ $('iMessage Trigger').item.json.conversationId }}`. The AI Agent output has no `conversationId`, so point at the trigger.
   - **Message**: `{{ $json.output }}`.

Keep **Trigger On** at **New Message** only. **Delivered** and **Failed** run for the agent's replies too, so with them selected each reply starts the workflow again. If you need them, add an **If** node on `{{ $json.event }}` before the agent.

**Ignore Messages Sent by This Project** (on by default) skips **New Message**, **Edited** and **Deleted** events whose sender is one of your project's dedicated lines, for example when two of your dedicated lines are in the same group. It does not cover messages sent from a shared line, and it does not apply to **Delivered** or **Failed**. See [Trigger options](#options).

To answer on several channels with one agent, see [Messaging (Photon)](messaging-photon.md).

## Send first on a dedicated line

Starting a conversation, or messaging a group, needs a dedicated line. Dedicated lines come with a business plan. TODO(link: pricing)

1. Get a dedicated line in the Photon Dashboard. TODO(link)
2. Add an **iMessage** node with **Message** > **Send**.
3. Set **Send To**:
   - **Contact**: one person. Enter a phone number or email in **To**.
   - **Group**: several people. Enter them in **Recipients**, separated by commas or new lines. A group can have up to 999 people.
4. In **From**, pick your dedicated line.
5. Set **Message** and run the node.

No **Contact** > **Add** step is needed on a dedicated line.

## iMessage node reference

Every operation has a **Project Name or ID** field. It lists the projects your credential can see.

### Message > Send

Sends a message, or replies in a conversation.

| Field | Shown when | Description |
| --- | --- | --- |
| **Send To** | Always | **Contact**, **Group** or **This Conversation**. Default: **This Conversation**. |
| **From** | Always | For **Contact** and **Group** (required): **Shared Line (Automatic)**, or one of your dedicated lines. For **This Conversation**: **Line in the Conversation (Automatic)** (the default) uses the conversation's line. A line that isn't in the conversation is refused, and the error names the conversation's line. |
| **To** | **Send To** = **Contact** | A phone number or an email address. |
| **Recipients** | **Send To** = **Group** | Phone numbers or emails, separated by commas or new lines. Dedicated lines only. |
| **Conversation ID** | **Send To** = **This Conversation** | Default: `{{ $json.conversationId }}`. |
| **Content** | Always | **Text**, **Image or File**, or **Voice Note**. |
| **Message** | **Content** = **Text** | The text to send. |
| **Input Binary Field** | **Content** = **Image or File** or **Voice Note** | Name of the binary field that holds the file. Default: `data`. Up to 100 MB. A voice note must be M4A or CAF audio (`audio/m4a`, `audio/mp4`, `audio/x-m4a` or `audio/x-caf`). |
| **Options** > **Idempotency Key** | Optional | See [Retries and idempotency](#retries-and-idempotency). |
| **Options** > **Reply to Message ID** | Optional | Shows the message as a reply to an earlier message. Not with **Voice Note**: iMessage sends voice notes as audio messages, which can't be replies. |
| **Options** > **Text Format** | Optional | **Plain Text** (default) or **Markdown**. |

Voice notes are checked before anything is uploaded. An MP3, which is what most text-to-speech services return, is refused with "The voice note in "data" is audio/mpeg. iMessage voice notes must be M4A or CAF audio". Convert it to M4A first, or send it as **Image or File**.

Phone numbers can be in any common format. A number without `+` and a country code is read as a US number and needs 10 digits. Add the country code for other countries, for example `+447700900123`.

**From** set to **Shared Line (Automatic)** sends from the shared line the contact was added to. It works for **Send To** = **Contact** after the contact has texted the line. It never works for **Group**.

Output:

```json
{
  "messageId": "pho_msg_...",
  "conversationId": "pho_spc_...",
  "channel": "imessage",
  "from": "+14155550100",
  "to": ["+12025550101"],
  "status": "sent",
  "sentAt": "2026-07-01T12:00:00.000Z"
}
```

For **Contact** and **Group**, `to` lists the recipients. For **This Conversation**, it lists the other people in the conversation; it is left out for groups of more than 10 people. To know whether the message was delivered, use the trigger's **Delivered** and **Failed** events.

### Message > Get

Gets one message.

| Field | Description |
| --- | --- |
| **Message ID** | Default: `{{ $json.messageId }}`. |

Output:

```json
{
  "messageId": "pho_msg_...",
  "conversationId": "pho_spc_...",
  "channel": "imessage",
  "status": "received",
  "direction": "received",
  "from": "+12025550101",
  "text": "Hello",
  "contentType": "text",
  "isEdit": false,
  "createdAt": "2026-07-01T12:00:00.500Z"
}
```

Fields without a value are left out. A reply adds `replyToMessageId`. Edits now change the message itself. An older Telegram edit, stored as its own message, has `isEdit` `true`, `editedMessageId` instead of `replyToMessageId`, and the content after the edit in `text` and `contentType`. A failed message adds `failureCode`. `text` joins several text parts with new lines; a file with a caption and no text gives the caption.

### Message > Get Many

Lists iMessage messages in the project, newest first. Returns one item per message, in the same shape as **Get**.

| Field | Description |
| --- | --- |
| **Return All** | Whether to return every message. Default: off. |
| **Limit** | How many to return when **Return All** is off. Default: 50. |
| **Filters** > **Conversation ID** | Only this conversation. Useful to give an AI agent the conversation history. |
| **Filters** > **Direction** | **Received** or **Sent**. |
| **Filters** > **Created After** | Only messages created after this date. |

### Message > Mark as Read

Marks the conversation of a received message as read, up to its newest message, as the line that received it. The **Message ID** must be an iMessage message your project received. This works in direct conversations only: iMessage has no read receipts in groups, so a group message fails with "iMessage can only mark messages as read in direct conversations, not in groups." To skip group messages, put an **If** node on the trigger's `isGroup` before this step.

| Field | Description |
| --- | --- |
| **Message ID** | Default: `{{ $json.messageId }}`. |

Output: `{ "messageId": "pho_msg_...", "conversationId": "pho_spc_...", "read": true }`.

### Contact > Add

Adds a contact to your shared line, so the line can reply to them. Each contact uses one shared-line seat.

| Field | Description |
| --- | --- |
| **Phone Number or Email** | The contact. |
| **Additional Fields** > **Email Invite To** | Emails the contact an invite with the line number to text. |
| **Additional Fields** > **First Name**, **Last Name** | The contact's name. |

Output:

| Field | Description |
| --- | --- |
| `contactId` | ID of the contact on your shared line. |
| `handle` | The contact's phone number or email. |
| `lineNumber` | The shared line number the contact should text. |
| `alreadyAdded` | `true` when the contact was already on your shared line. The node then returns the existing contact instead of failing, so you can run it again to get `lineNumber` back. This also works when your plan's seats are full. |
| `waitingForFirstText` | `true` until the contact has texted the line. |
| `instructions` | A sentence you can send or show to the contact. |

### Contact > Remove

Removes a contact from your shared line and frees the seat.

| Field | Description |
| --- | --- |
| **Phone Number or Email** | The contact. |

Output: `{ "handle": "...", "removed": true, "contactId": "..." }`. If the contact wasn't on your shared line, `removed` is `false` and `reason` says why. The node doesn't fail.

### Contact > Find

Looks up a contact by phone number or email. Read-only: nothing is created, so only contacts who already have a conversation in the project are found.

| Field | Description |
| --- | --- |
| **Phone Number or Email** | The contact, in any common phone format. |

Output: `{ "found": true, "contactId": "...", "handle": "+14155550123", "channel": "imessage", "latestConversationId": "..." }`. When the contact isn't found, `found` is `false` and the node doesn't fail.

### Conversation > Find

Lists the conversations a phone number or email is in, direct and group, most recently active first. Returns one item per conversation, or no items when there are none.

| Field | Description |
| --- | --- |
| **Phone Number or Email** | The contact, in any common phone format. |
| **Return All** | Whether to return every conversation. Default: off. |
| **Limit** | How many to return when **Return All** is off. Default: 50. |

Each item has `conversationId`, `channel`, `isGroup`, `contacts` (the people in it), `lines` (your project's numbers in it), `createdAt` and `updatedAt`. Pass `conversationId` to **Message** > **Send** with **Send To** set to **This Conversation**, or to **Get Many** as a filter.

## iMessage Trigger reference

The trigger starts the workflow when a message arrives on one of your lines, or when a message you sent is delivered or fails.

When you activate the workflow, or click **Listen for test event**, the trigger registers its own webhook with Photon. You don't copy any URL. On every delivery it:

- checks the signature, and rejects deliveries that are unsigned, changed or more than 5 minutes old;
- drops duplicates, so a delivery Photon retries runs the workflow once;
- skips events you didn't ask for.

### Fields

| Field | Description |
| --- | --- |
| **Project Name or ID** | The project to listen to. |
| **Trigger On** | **New Message** (someone sent a message to one of your lines), **Delivered** (a message you sent was delivered), **Failed** (a message you sent could not be delivered), **Edited** (a message was edited; poll and vote changes don't count), **Deleted** (a message was unsent, or a reaction removed). Pick one or more. Default: **New Message**. A workflow that replies to messages should trigger on **New Message** only, or check `event` before replying: **Delivered** and **Failed** also run for its own replies. The node shows a notice when **New Message** is chosen together with **Delivered** or **Failed**. |

### Options

| Option | Default | Description |
| --- | --- | --- |
| **Ignore Messages Sent by This Project** | On | Skips **New Message**, **Edited** and **Deleted** events for messages sent by your project's dedicated lines, so a workflow that edits its own reply doesn't start itself again. It does not skip messages sent from a shared line (Photon can't tell your shared line from another project's), and it never skips **Delivered** or **Failed** events. |
| **Include Raw Event** | Off | Adds the full Photon event under `raw`. |
| **Only These Lines** | Every line | Only trigger for messages to or from these lines. Lists dedicated lines only. With only the shared line, leave it empty. The lines are looked up when the workflow is activated. If one can't be found, or has no phone number yet, activation fails with an error that names it. |

Changing **Project** or **Trigger On** re-registers the webhook the next time the workflow is activated.

### Output

A new message:

```json
{
  "event": "message.received",
  "channel": "imessage",
  "conversationId": "pho_spc_00000000000000000000000001",
  "messageId": "pho_msg_00000000000000000000000001",
  "from": "+12025550101",
  "to": "+14155550100",
  "text": "Hello",
  "attachments": [],
  "isGroup": false,
  "receivedAt": "2026-07-01T12:00:00.000Z",
  "status": "received",
  "isEdit": false
}
```

| Field | Description |
| --- | --- |
| `event` | `message.received`, `message.delivered`, `message.failed`, `message.updated` or `message.deleted`. |
| `channel` | `imessage`. |
| `conversationId` | Pass it to **Send To** = **This Conversation** to reply. |
| `messageId` | The message. |
| `from` | New message: the person who sent it. Delivered or failed: your line. |
| `to` | New message: your line. Delivered or failed: the person you sent to. |
| `text` | The text, or `null` when the message has none. Several text parts are joined with new lines. A file or album without text gives the captions of its files instead, joined with new lines. |
| `attachments` | Files and voice notes: `attachmentId`, `type` (`attachment` or `voice`), `contentType`, `filename`, `sizeBytes`. The last three can be `null`. |
| `isGroup` | `true` in any conversation that is not a one-to-one chat, such as a group. |
| `receivedAt` | When it happened: received, delivered or failed. On **Edited** and **Deleted** it is still the message's own time; see `editedAt` and `deletedAt`. |
| `status` | `received`, `delivered` or `failed`. |
| `replyToMessageId` | Only when the message is a reply to another message. |
| `isEdit` | `true` for an **Edited** event, which carries the message itself with `text` and `attachments` as they are after the edit. |
| `editedMessageId` | Only on **Edited** events: the message that was edited, the same as `messageId`. |
| `editedAt` | Only on **Edited** events: when the message was edited. |
| `deletedAt` | Only on **Deleted** events: when the message was deleted. The message keeps its content. |
| `failureCode`, `failureReason` | Only on failed messages. See below. |
| `raw` | Only with **Include Raw Event**. |

A failed message adds `failureCode` and a plain-English `failureReason`:

```json
{
  "event": "message.failed",
  "channel": "imessage",
  "conversationId": "pho_spc_00000000000000000000000001",
  "messageId": "pho_msg_00000000000000000000000002",
  "from": "+14155550100",
  "to": "+12025550101",
  "text": "Your order shipped",
  "attachments": [],
  "isGroup": false,
  "receivedAt": "2026-07-01T12:00:05.000Z",
  "status": "failed",
  "isEdit": false,
  "failureCode": "recipient_unreachable",
  "failureReason": "The recipient could not be reached. Check the address, that it can be reached, and that it supports this channel."
}
```

Common failure codes:

| `failureCode` | What to do |
| --- | --- |
| `recipient_invalid` | Correct the phone number or email. |
| `recipient_unreachable` | Check the address and that it can receive iMessages. |
| `recipient_opted_out` | Stop sending to this person until they opt back in. |
| `message_too_large` | Make the message or file smaller. |
| `message_rate_limited` | Slow down before trying again. |
| `message_submission_unknown` | Photon could not confirm the message was sent. Don't resend automatically. Check first. |
| `message_delivery_failed` | Not every recipient got it. Don't resend a whole group message automatically. |
| `sender_unavailable` | The line can't send right now. Contact Photon support if this keeps happening. |

### Self-hosted n8n and https

Photon only sends events to `https` URLs. On self-hosted n8n:

- Make n8n reachable over public `https` and set the `WEBHOOK_URL` environment variable to that address.
- For local testing, run a tunnel, for example `ngrok http 5678` or `cloudflared tunnel --url http://localhost:5678`, and set `WEBHOOK_URL` to the `https` address it prints.

n8n Cloud already uses `https`.

### The webhook signing secret

Each trigger creates its own Photon webhook destination, named `n8n [...]: <workflow> / <node>`, and keeps its signing secret. Photon never shows that secret again, so if you rotate it in Photon, the trigger can't check events once the old secret stops working, and answers them with `401`. To rotate it, deactivate and reactivate the workflow instead: n8n deletes the destination and creates a new one with a new secret.

## Errors

Error messages say what happened and what to do. Most also end with a code in brackets and a request ID. Send the request ID to Photon support if you need help.

| Message | Code | What to do |
| --- | --- | --- |
| This contact isn't added to your shared line yet. | `SHARED_LINE_NOT_ASSIGNED` | Add them with **Contact** > **Add**, then ask them to text the line. |
| Shared lines can only reply. This contact needs to text your line first. | `SHARED_LINE_INBOUND_REQUIRED` | Wait for the contact to text the line, or get a dedicated line to start conversations. |
| Shared lines can't send to groups. | `SHARED_LINE_GROUP_UNSUPPORTED` | Get a dedicated line to message groups. |
| Your plan's shared-line seats are full. | `SHARED_LINE_CAP_EXCEEDED` | Remove a contact with **Contact** > **Remove**, or upgrade your plan in the Photon Dashboard. **Contact** > **Add** shows this only for a new contact: a contact already on the line is returned with `alreadyAdded: true`. |
| This contact is already on your shared line. | `ASSIGNMENT_EXISTS` | Normally **Contact** > **Add** returns the existing contact with `alreadyAdded: true`. This error appears only if the contact could not be looked up; run the node again. |
| This project uses a dedicated iMessage line, so it has no shared line to add contacts to. | `IMESSAGE_MODE_DEDICATED` | Send from your dedicated line in **From**. Dedicated lines need no **Contact** > **Add**. |
| Photon has no free shared line for this contact right now. | `SHARED_LINE_POOL_EXHAUSTED` | Try again later. If it keeps happening, contact Photon support. |
| Billing for this Photon project isn't set up yet. | `BILLING_NOT_PROVISIONED` | Wait a minute and try again. If it keeps happening, check the project in the Photon Dashboard. |
| Photon is still applying this project's plan. | `BILLING_ENTITLEMENTS_PENDING` | Happens right after a project is created or its plan changes. Wait a minute and try again. |
| This file conflicts with an earlier upload that used the same idempotency key. | `ATTACHMENT_CONFLICT` | Make a custom **Idempotency Key** unique per message, or run the workflow again. |
| Sending is paused because of a billing problem on your Photon account. | `BILLING_SUSPENDED` | Update your billing details in the Photon Dashboard. |
| Your Photon connection has expired. | `NOT_AUTHENTICATED` | Open the Photon credential in n8n and click **Connect** again. |
| Your Photon connection doesn't have permission to do this. | `INSUFFICIENT_SCOPE` | Reconnect the credential and approve every permission, including access to this project. |
| Photon is receiving too many requests from this account. | `RATE_LIMITED` | Wait, or slow the workflow down. The node already retried. See below. |
| This message is too long for this channel. | `MESSAGE_TOO_LONG` | Shorten the text or split it. |
| This channel can't send this kind of content. | `UNSUPPORTED_CONTENT` | Send different content, for example plain text. |
| This message can't be marked as read. | `MESSAGE_NOT_READABLE` | **Mark as Read** takes a message your project received, not one it sent. |
| Photon can't send messages to this conversation. | `SPACE_NOT_SENDABLE` | Check that the conversation still exists and your line is still in it. |
| Photon rejected some of the values sent. | `VALIDATION_FAILED` | The fields at fault are listed under the message. |
| This idempotency key was already used for a different request. | `IDEMPOTENCY_KEY_REUSED` | Make a custom **Idempotency Key** unique per message. |
| An identical request is still being processed. | `IDEMPOTENCY_REQUEST_IN_PROGRESS` | Wait a moment, then try again. |

The node also checks some things before it calls Photon:

| Message | What to do |
| --- | --- |
| Choose a line to send from in "From". | **Send To** = **Contact** or **Group** needs **From**. |
| "..." is not a valid phone number. | Use the international format, for example `+14155550123`. |
| This conversation is on WhatsApp Business. Use the WhatsApp Business node or Messaging (Photon) to reply. | The conversation came from another channel's trigger. Use that channel's node, or [Messaging (Photon)](messaging-photon.md). |
| This conversation has no line from your project, so it can't be replied to. | Check the **Conversation ID**. |
| This conversation is with your line +1..., not the line in "From". | Leave **From** on **Line in the Conversation (Automatic)** to reply from the conversation's line, or pick that line. |
| The voice note in "data" is audio/mpeg. iMessage voice notes must be M4A or CAF audio... | Convert the audio to M4A, or send it as **Image or File**. |
| iMessage can't send a voice note as a reply to another message. | Remove **Reply to Message ID**, or send the audio as **Image or File**. |
| iMessage can only mark messages as read in direct conversations, not in groups. | Skip **Mark as Read** for group messages (`isGroup` is `true`). |
| This message is on WhatsApp Business, not iMessage. | **Get** or **Mark as Read** was given the **Message ID** of another channel's message. Use that channel's node, or [Messaging (Photon)](messaging-photon.md). |
| Photon can only send events to an https URL... | Self-hosted only. See [Self-hosted n8n and https](#self-hosted-n8n-and-https). |

With **Settings** > **On Error** > **Continue (using error output)** or **Continue**, a failed item outputs `{ "error": "<message>" }` and the next items still run.

## Retries and idempotency

**Retry on Fail** never sends a message twice.

Every send carries an idempotency key built from the execution, the node and the item. When n8n retries the node in the same execution, Photon sees the same key and doesn't deliver the message again. Uploads, **Contact** > **Add** and **Mark as Read** work the same way.

The node also retries on its own when Photon says it is busy: up to 3 times, waiting as long as Photon asks, at most 30 seconds each time.

Things to know:

- Running the workflow again, or retrying a failed execution from the **Executions** list, is a new execution with a new built-in key. Messages that were already sent are sent again.
- **Options** > **Idempotency Key** replaces the built-in key. Sends with the same key are delivered once, across executions too. To make re-running a failed execution safe, set it to an expression based on an ID in the input that is unique per message, for example `order-{{ $json.orderId }}`. A fixed value would deliver only the first message.
- Use visible ASCII characters, without spaces, and keep the key to at most 240 characters.
