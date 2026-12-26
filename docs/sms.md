# Send and receive SMS in n8n

The SMS node sends texts, MMS pictures, files and voice notes from your Photon number. The SMS Trigger starts a workflow when a text arrives on your number, or when a message you sent is delivered or fails.

Minimum n8n version: 1.123.

## Set it up in 5 minutes

1. **Get a number.** In the Photon Dashboard, open your project and go to Platforms > SMS (https://app.beta.photon.codes/project/platforms/sms). Buy a number.
2. **Register a campaign.** US carriers only deliver business texts from numbers with an approved 10DLC campaign. Register one under 10DLC (https://app.beta.photon.codes/organization/10dlc) and assign it to the number. Approval can take a few days; until then sends fail with a campaign error.
3. **Install the nodes.** In n8n, go to Settings > Community Nodes, choose Install, and enter `@photon-ai/n8n-nodes-sms`.
4. **Connect Photon.** Add an **SMS Trigger** node to a new workflow. Under Credential, create a new **Photon (SMS) OAuth2 API** credential and sign in to Photon. Approve every permission it asks for.
5. **Receive a text.** In the trigger, pick your project, keep **Trigger On** at New Message, and click **Listen for test event**. On self-hosted n8n, Photon needs an `https` webhook URL first: see [Self-hosted n8n and https](imessage.md#self-hosted-n8n-and-https). Text your Photon number from your own phone. The message appears in the trigger output.
6. **Reply.** Add an **SMS** node after the trigger. Keep **Send To** at This Conversation (the Conversation ID is filled in from the trigger), type a reply in **Message**, and run the node. The reply arrives on your phone.
7. **Activate** the workflow so it runs for every incoming text.

## SMS node

### Message > Send

| Field | What it does |
| --- | --- |
| Project | Your Photon project. |
| Send To | **Contact** (one number), **Group** (group MMS with several people) or **This Conversation** (reply in a conversation, for example the one the trigger received). |
| From | The number to send from. If the project has no SMS number yet, the list links to buying one in the Photon Dashboard. Leave empty when replying in a conversation to use its number; a number that isn't in the conversation is refused. |
| To | One US mobile number. `+14155550123`, `(415) 555-0123` and `415-555-0123` all work; numbers without a country code are read as US numbers. |
| Recipients | For Group: up to 8 US or Canadian numbers, separated by commas or new lines. |
| Conversation ID | For This Conversation: the conversation to reply in. Triggers output it as `conversationId`. |
| Content | **Text**, **Image or File** (sent as MMS) or **Voice Note** (sent as an MMS audio file). |
| Message | The text to send. |
| Input Binary Field | For Image or File and Voice Note: the name of the input binary field that holds the file, usually `data`. |

Options:

- **Idempotency Key**: sends with the same key are delivered once. By default the node builds one from the execution, node and item, so Retry on Fail never sends twice.
- **Text Format**: Plain Text or Markdown. Markdown is converted to plain text, since SMS has no formatting.

SMS does not support replying to a specific message, so **Reply to Message ID** is not offered. In the Messaging (Photon) node, setting it on an SMS conversation stops the send with an error.

MMS limits: up to 600 KB (600,000 bytes) of media per message. Supported types: JPEG, PNG, GIF, BMP, TIFF, WebP, MP4, 3GP, QuickTime video, MP3, WAV, AMR, OGG, PDF, vCard, iCalendar and plain text (`image/jpeg`, `image/png`, `image/gif`, `image/bmp`, `image/tiff`, `image/webp`, `video/mp4`, `video/3gpp`, `video/quicktime`, `audio/mpeg`, `audio/wav`, `audio/amr`, `audio/ogg`, `application/pdf`, `text/vcard`, `text/calendar`, `text/plain`). Voice notes are sent as audio files, so they need one of the audio types: an M4A recording is refused. Common alternative names are accepted and sent under the standard name, for example `image/jpg`, `audio/mp3`, `audio/x-wav` and `text/x-vcard`. A file without a type, or with `application/octet-stream` (common for files from cloud storage), gets its type from the file name's extension. The node checks the size and type before uploading anything.

The node outputs `messageId`, `conversationId`, `channel`, `from`, `to`, `status` and `sentAt`. When replying in a conversation, `to` lists the other people in it.

### Message > Get

Gets one message by **Message ID**. Outputs `messageId`, `conversationId`, `channel`, `status`, `direction`, `from`, `text`, `contentType`, `isEdit`, `failureCode` and `createdAt`.

### Message > Get Many

Lists SMS messages, newest first. Turn on **Return All** or set a **Limit**. Filters: **Conversation ID**, **Direction** (Received or Sent) and **Created After**.

Mark as Read is not offered: SMS has no read receipts.

### Contact > Find

Looks up a contact by **Phone Number**. Read-only, so only contacts with a conversation in the project are found. Outputs `found`, `contactId`, `handle`, `channel` and `latestConversationId`; when nothing is found, `found` is `false`.

### Conversation > Find

Lists the SMS conversations a **Phone Number** is in, direct and group, most recently active first. Turn on **Return All** or set a **Limit** (default 50). Each item has `conversationId`, `channel`, `isGroup`, `contacts`, `lines`, `createdAt` and `updatedAt`. See [iMessage > Conversation > Find](imessage.md#conversation--find).

## SMS Trigger

| Field | What it does |
| --- | --- |
| Project | The Photon project to listen to. |
| Trigger On | **New Message** (someone texted one of your numbers), **Delivered** (a message you sent was delivered) and **Failed** (a message you sent could not be delivered). |

Options:

- **Ignore Messages Sent by This Project** (on by default): skips **New Message** events for messages your project's numbers sent. It never skips **Delivered** or **Failed**, so a workflow that replies should trigger on **New Message** only, or check `event` first.
- **Include Raw Event**: adds the full Photon event under `raw`.
- **Only These Lines**: only trigger for messages to or from these numbers. If a chosen number can't be found when the workflow is activated, activation fails.

Each item has `event`, `channel`, `conversationId`, `messageId`, `from`, `to`, `text`, `attachments`, `isGroup`, `receivedAt`, `status` and `isEdit` (always `false` here: this trigger has no Edited event). Failed events add `failureCode` and `failureReason`.

### Some texts never reach the trigger

Photon filters some inbound texts before they are delivered, so a missing message does not mean the trigger is broken:

- **WhatsApp verification codes** (texts containing "WhatsApp code:") are filtered.
- **Texts from short codes and alphanumeric sender IDs** are filtered. Most automated verification codes, such as bank and sign-in codes, come from these.

Texts from ordinary phone numbers are delivered. To test the trigger, text your number from a personal phone.

## Errors

| Error | What to do |
| --- | --- |
| This number can't send SMS until it has an approved campaign. | Register a 10DLC campaign at https://app.beta.photon.codes/organization/10dlc, assign it to the number and wait for approval. |
| SMS can only be sent to US mobile numbers. | One-to-one SMS goes to US numbers only. Check the country code of the To number. |
| Group MMS can only include US and Canadian mobile numbers. | Remove the numbers listed in the error from Recipients. |
| Group MMS can include at most 8 people. | Split the recipients into groups of 8 or fewer. |
| Sending is paused because of a billing problem on your Photon account. | Pay the overdue invoices in the Photon Dashboard billing page to resume sending. |
| This project has no SMS number yet. Buy one in the Photon Dashboard. | Shown in the From list. Buy a number at https://app.beta.photon.codes/project/platforms/sms. |
| SMS messages can't be sent as a reply to another message. | Remove Reply to Message ID from the options (Messaging (Photon) node only). |
| The file in "data" is 3 MB. SMS sends up to 600 KB of media per message. | Send a smaller or compressed file. |
| SMS can't send audio/x-m4a files. | Convert the file to a supported type (see MMS limits above). |
| This conversation is with your line +1..., not the line in "From". | Leave From on Line in the Conversation (Automatic) when replying, or pick the number in the conversation. |
| This message is on iMessage, not SMS. | Get was given the Message ID of another channel's message. Use that channel's node, or Messaging (Photon). |

The checks on To and Recipients run in n8n before anything is sent. When you reply in a conversation, Photon checks the numbers when it sends instead, and an unsupported group fails with "Photon can't send messages to this conversation."

## Why use this instead of n8n's built-in SMS nodes

n8n's built-in SMS nodes each connect to one provider, for one channel. Photon gives you one account for iMessage, SMS, WhatsApp and Telegram, with one trigger per channel and, with Messaging (Photon) from `@photon-ai/n8n-nodes-photon`, one reply node for all of them. That makes cross-channel workflows simple:

- **Fall back from iMessage to SMS.** A text to someone without iMessage fails after it is sent, with the failure code `recipient_unreachable`. This needs `@photon-ai/n8n-nodes-imessage` with a **Photon (iMessage) OAuth2 API** credential (for the iMessage Trigger and the iMessage node), alongside `@photon-ai/n8n-nodes-sms` and its credential. With one package and one credential instead, use `@photon-ai/n8n-nodes-photon` (credential **Photon OAuth2 API**): a Messaging (Photon) Trigger with **Channel** set to **iMessage** (your own dedicated lines only, not a shared line) and a Messaging (Photon) node with **Channel** set to **SMS** and **Send To** set to **Contact**. Add the iMessage Trigger (or that Messaging (Photon) Trigger) on **Failed**, then an If node with these conditions, all of which must be true:
  - `{{ $json.failureCode }}` is equal to `recipient_unreachable`;
  - `{{ $json.isGroup }}` is false, because group MMS needs its own recipients list and `to` is empty for groups;
  - `{{ $json.to }}` matches the regular expression `^\+1\d{10}$`, because SMS only goes to US numbers, and an iMessage `to` can also be an email address or a number from another country.

  Connect the If node's true output to an SMS node (or the Messaging (Photon) node, set as above) that sends the same `text` to the `to` number. `+1` also covers Canada and the Caribbean, which the SMS node still refuses ("SMS can only be sent to US mobile numbers."). To keep those out of the run too, set the SMS node's Settings > On Error to "Continue (using error output)" and handle that output, for example with a node that reports the `error`: with plain "Continue", a failed SMS (a refused number, but also a billing problem) only leaves an item with `error`, and the run still ends as successful. To also catch sends that the iMessage node (or the Messaging (Photon) node, set as above) itself reports as failed, set its Settings > On Error to "Continue (using error output)" and connect that output to a second SMS node, behind its own check that the number is a US number. Know the risk: the error output can also fire after Photon accepted the iMessage, for example when the connection drops before the answer arrives, so the person can get the text twice, once by iMessage and once by SMS. That output carries only `error`, not the message, so set the SMS node's **To** and **Message** from the node that fed the iMessage node, not from the iMessage node itself (its output is the error). For example, if an **Edit Fields** node prepared `to` and `text`, use `{{ $('Edit Fields').item.json.to }}` and `{{ $('Edit Fields').item.json.text }}`.
- **One inbox.** Add one Messaging (Photon) Trigger per channel, feed them all into one No Operation node named **Incoming** (see the [recipe](messaging-photon.md#1-messaging-photon-triggers-and-incoming)), and one Messaging (Photon) node replies on whichever channel the conversation is on.
- **One bill and one dashboard** for numbers, campaigns and delivery logs.
