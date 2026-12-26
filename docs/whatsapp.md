# Send and receive WhatsApp messages in n8n

The **WhatsApp Business** node and the **WhatsApp Business Trigger** connect n8n to your WhatsApp Business number through Photon. The trigger starts a workflow when someone messages your number, and the node replies in that conversation, sends to a contact, or reads messages back.

## Before you start

- n8n **1.123 or later**, with the `@photon-ai/n8n-nodes-whatsapp` community package installed (Settings > Community Nodes > Install).
- A Photon account and project.
- A WhatsApp Business number connected to that project in the Photon Dashboard: open **Project > Platforms > WhatsApp Business** at <https://app.beta.photon.codes/project/platforms/whatsapp-business>. Connecting runs Meta's sign-up popup, which can't run inside n8n, so this one step happens in the dashboard. Photon keeps the Meta access for you after that.

## 5-minute walkthrough

1. **Connect.** Add a **WhatsApp Business Trigger** to a new workflow. Under **Credential to connect with**, create a **Photon (WhatsApp) OAuth2 API** credential and click **Connect**. Sign in to Photon and allow access.
2. **Pick a project.** In **Project**, choose the Photon project that has your WhatsApp Business number.
3. **Set up the trigger.** **Trigger On** is already set to **New Message**. Click **Listen for test event**, then send a WhatsApp message from your phone to your WhatsApp Business number. The trigger outputs one item with `conversationId`, `messageId`, `from`, `to` and `text`.
4. **Reply in this conversation.** Add a **WhatsApp Business** node after the trigger. Keep **Resource** on Message, **Operation** on Send and **Send To** on **This Conversation**. **Conversation ID** already reads `{{ $json.conversationId }}` from the trigger. Leave **From** on **Line in the Conversation (Automatic)**: the reply goes out from the number that received the message. Type a **Message** and click **Test step**. The reply arrives on your phone.
5. **Go live.** Save and activate the workflow. Every new message to your number now runs it.

Reply within 24 hours of the contact's last message: see [The 24-hour window](#the-24-hour-window).

## Fields

### WhatsApp Business node

| Field | Operations | Notes |
| --- | --- | --- |
| Project | All | The Photon project to use. |
| Operation | | **Message**: **Send**, **Get** or **Get Many**. **Contact**: **Find**. **Conversation**: **Find**. |
| Send To | Send | **This Conversation** (default) replies in an existing conversation, such as the one the trigger received. **Contact** sends to one phone number. WhatsApp Business has no group messages. |
| From | Send | The WhatsApp Business number to send from. Leave empty when replying in a conversation to use the number in it; a number that isn't in the conversation is refused. If the list is empty, the project has no number yet: connect one in the Photon Dashboard. |
| To | Send (Contact) | One phone number, with `+` and the country code, for example `+14155550123` or `+447700900123`. WhatsApp is used worldwide, so a number without a country code is refused rather than guessed. |
| Conversation ID | Send (This Conversation) | Defaults to `{{ $json.conversationId }}`. |
| Content | Send | Text. |
| Message | Send | The text to send, up to 4096 characters after formatting. |
| Options > Text Format | Send | **Plain Text** sends the text exactly as typed. **Markdown** turns bold, italic, strikethrough, code, lists and quotes into WhatsApp formatting; headings, links and tables become readable plain text. |
| Options > Reply to Message ID | Send | Shows your message as a reply to an earlier message in the same conversation. |
| Options > Idempotency Key | Send | Sends with the same key are sent only once; it prevents duplicates, it doesn't guarantee delivery. By default the node builds one from the execution, node and item, so **Retry on Fail** never sends twice. |
| Message ID | Get | Defaults to `{{ $json.messageId }}`. |
| Return All, Limit | Get Many | Messages come back newest first. |
| Filters | Get Many | **Conversation ID**, **Direction** (Received or Sent) and **Created After**. |
| Phone Number | Contact > Find, Conversation > Find | The contact to look up. Read-only: only contacts with a conversation in the project are found. |
| Return All, Limit | Conversation > Find | Conversations come back most recently active first. Default limit: 50. |

Contact > Find returns `found`, `contactId`, `handle`, `channel` and `latestConversationId`; `found` is `false` when there is no match. Conversation > Find returns one item per conversation with `conversationId`, `channel`, `isGroup`, `contacts`, `lines`, `createdAt` and `updatedAt`.

Send returns `messageId`, `conversationId`, `channel` (`whatsapp_business`), `from`, `to` (the contact, also when replying in a conversation), `status` and `sentAt`. A `status` of `sent` means Photon accepted the message; delivery is reported later by the trigger.

### WhatsApp Business Trigger

| Field | Notes |
| --- | --- |
| Project | The Photon project to listen to. |
| Trigger On | **New Message** (someone messaged your number), **Delivered** (a message you sent was delivered) and **Failed** (a message you sent could not be delivered). |
| Options > Ignore Messages Sent by This Project | On by default. Skips **New Message** events for messages your project's numbers sent. It never skips **Delivered** or **Failed**, so a workflow that replies should trigger on **New Message** only, or check `event` first. |
| Options > Include Raw Event | Adds the full Photon event under `raw`. |
| Options > Only These Lines | Only trigger for these WhatsApp Business numbers. If a chosen number can't be found when the workflow is activated, activation fails. |

Each item has `event`, `channel`, `conversationId`, `messageId`, `from`, `to`, `text`, `attachments`, `isGroup`, `receivedAt`, `status` and `isEdit` (always `false` here: this trigger has no Edited event). Failed events add `failureCode` and `failureReason`.

### Messaging (Photon)

The **Messaging (Photon)** node and trigger also offer WhatsApp Business as a channel, next to iMessage and the other Photon channels. Use them when one workflow handles several channels.

## Errors

### The 24-hour window

WhatsApp only allows messages within 24 hours of the contact's last message. This is Meta's rule for every WhatsApp Business number.

When you reply in a conversation (**Send To** = **This Conversation**), the node first looks up the contact's last message there. If it is older than 24 hours, the node stops with "WhatsApp only allows messages within 24 hours of the contact's last message. Their last message here was 30 hours ago." and nothing is sent. If the lookup fails or finds no message from the contact among the conversation's last 100 messages, the message is sent as usual.

Photon doesn't list some kinds of incoming messages yet: locations, contact cards, reactions and button replies. They reopen Meta's window but aren't counted here, so a reply right after one of them can be refused although Meta would deliver it. In that case send with **Send To** = **Contact** and the contact's phone number, which skips the check.

Sends to a **Contact** are not checked. Outside the window they succeed and return `status: sent`; Meta then refuses the message, and the trigger fires **Failed** with a `failureCode` such as `message_delivery_failed` and a `failureReason` that explains the window. To be told about these, select **Failed** in **Trigger On**.

To stay inside the window, reply from a workflow started by **New Message**. To reach the contact again after 24 hours, wait for them to message you first.

### Errors when you run the node

| Message | What to do |
| --- | --- |
| This project has no WhatsApp Business number yet. | Connect a number in the Photon Dashboard, then open the **From** list again. |
| Choose a line to send from in "From". | Pick a number in **From** when sending to a contact. |
| WhatsApp messages can go to one person at a time. | Send one message per recipient. |
| "name@example.com" is an email address. | WhatsApp needs a phone number with the country code. |
| "4155550123" has no country code. WhatsApp numbers need one. | Start the number with `+` and the country code, for example `+14155550123`. |
| WhatsApp only allows messages within 24 hours of the contact's last message. Their last message here was ... ago. | See [The 24-hour window](#the-24-hour-window). Wait for the contact to message you again. |
| This conversation is with your line +1..., not the line in "From". | Leave **From** on **Line in the Conversation (Automatic)** when replying, or pick the number in the conversation. |
| WhatsApp Business can't send this kind of content. | Only text can be sent. This appears in Messaging (Photon) when a reply in a WhatsApp conversation is a file or voice note. |
| This message is too long for this channel. | Shorten the text to 4096 characters or less. In Markdown, links count with their full address. |
| Photon can't send messages to this conversation. | The conversation is not a WhatsApp Business chat between your number and one contact. Check the Conversation ID. |
| This conversation is on iMessage. Use the iMessage node or Messaging (Photon) to reply. | The Conversation ID belongs to another channel. Use that channel's node or Messaging (Photon). |
| This message is on iMessage, not WhatsApp Business. | Get was given the Message ID of another channel's message. Use that channel's node or Messaging (Photon). |
| An error that says the sender is not authorized | Meta access for the number was removed or the number left the project. Reconnect the WhatsApp Business account in the Photon Dashboard. |

### Failure codes in the trigger

| failureCode | Meaning |
| --- | --- |
| `message_delivery_failed` | Meta did not deliver the message. Usually the 24-hour window has closed. |
| `message_rejected` | Meta refused the message when it was sent. Usually the 24-hour window, otherwise check the number and text. |
| `recipient_unreachable` | WhatsApp could not reach the person. Either the number is not on WhatsApp, or the 24-hour window has closed. Check the number; if it is on WhatsApp, wait for the contact to message you again. |
| `message_rate_limited` | Too many messages too quickly. Slow down before sending again. |
| `sender_not_authorized` | Meta no longer accepts this number's access. Reconnect it in the Photon Dashboard. |
| `message_submission_unknown` | Photon could not confirm whether Meta got the message. Check before resending. |
| `messaging_unavailable` | Photon could not reach WhatsApp. Contact Photon support if it keeps happening. |

## How this differs from n8n's WhatsApp Business Cloud node

n8n's built-in **WhatsApp Business Cloud** node talks to Meta's API directly. This node goes through Photon instead:

- **No Meta app to create.** You connect your number once in the Photon Dashboard. You don't create a Meta developer app, configure webhooks in Meta, or copy a phone number ID.
- **No expiring tokens.** Photon holds the Meta access and keeps it valid. n8n only stores a Photon sign-in.
- **One reply node for every channel.** The trigger registers its own webhook with Photon. With Messaging (Photon), you add one trigger per channel and one reply node that answers on WhatsApp, iMessage, SMS and Telegram, so the same workflow answers on every channel.
- **Replies without IDs.** Replying uses the trigger's `conversationId`, and the sending number is picked for you.

What it does not do yet: Photon does not send images, other media or approved template messages over WhatsApp Business, and this node has no Mark as Read or typing indicator. If you need media or templates today, use the built-in node.
