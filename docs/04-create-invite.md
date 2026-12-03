# 4. A member makes an invite link

[← All documents](README.md) · [Word list](README.md#the-words-in-these-documents)

## In short

Tiger invites Nok to "Finance 2026". He types her name, "Nok". The browser puts a copy of the box private key in an **invite file**, and locks it with a new **one-time key**. The one-time private key goes into the link, after the `#` sign. The server gets the invite file, but never the `#` part.

Any member can make an invite link. It needs one Face ID, also when the box is open: the link gives the box private key to the person who opens it.

## What Tiger sees

1. In the box, select **Share** (next to the box name). On the **People** tab, **Invite someone** does the same.
2. Type "Nok". The link works for 24 hours. To change this, choose another time under **Link works for**.
3. Select **Create link**. Confirm with Face ID.
4. Select **Copy link**, or **Share…** on a phone. Send the link to Nok in a private chat. Then select **Done**: the link is shown only this one time.
5. On the **People** tab, "Nok" shows under **Invites not used yet**, with **Cancel**.

## What happens, in plain words

0. Tiger's passkey unlocks his envelope again. This gives the box private key, for this invite only.
1. The browser makes a new key pair: the **one-time key**.
2. The browser writes the invite contents: the box private key, the name "Nok" and Tiger's name in the box. Tiger's name is empty, because nobody named the box creator.
3. The one-time public key locks the contents. The result is the **invite file**.
4. The box public key locks the names again. The result is a **name file** for the list of open invites.
5. The browser sends the invite file and the name file. The server gives back an invite ID.
6. The browser writes the link: the invite ID, then `#`, then the one-time private key.

## Who talks to whom

```mermaid
sequenceDiagram
  actor T as Tiger
  participant B as Browser
  participant S as Server
  T->>B: Nok, 24 hours, Create link
  B->>T: Face ID
  B->>S: GET /api/boxes/BOX_ID/envelopes/CREDENTIAL_ID
  S-->>B: Tiger's envelope
  Note over B: I0. Unlock the envelope: the box private key, for this invite only
  Note over B: I1. One-time key pair. I2. Contents. I3. Invite file. I4. Name file
  B->>S: I5. POST /api/boxes/BOX_ID/invites with the access key
  Note over S: Keep the invite file, the name file and the time limit
  S-->>B: Invite ID
  Note over B: I6. Link = /join/ID#one-time private key
  B->>T: The link
```

## How the keys flow

```mermaid
flowchart TD
  I1["I1. One-time key pair"] -->|public key| I3["I3. Invite file"]
  BK["I0. Box private key<br/>from the envelope, with Face ID"] --> I2["I2. Contents"]
  NM["Nok, and Tiger's empty name"] --> I2
  I2 --> I3
  NM --> I4["I4. Name file"]
  BP["Box public key"] --> I4
  I3 --> I5["I5. Send"]
  I4 --> I5
  I5 -->|invite ID| I6["I6. The link"]
  I1 -->|private key| I6
```

## Steps: input, method, output

| Step | Input | Method | Output | Goes to |
|---|---|---|---|---|
| I0. The box private key again | Tiger's passkey of this box, and Face ID. His envelope from the server. | WebAuthn `navigator.credentials.get` with the PRF extension, for this one passkey. Then the envelope is unlocked as in [step O4](02-open-box.md). The browser checks that the key gives the box public key. | The box private key `AGE-SECRET-KEY-PQ-10LWAH8E…` | I2 |
| I1. One-time key pair | Random bytes. | Post-quantum key generation (ML-KEM-768 + X25519), as in step C1. | Private key `AGE-SECRET-KEY-PQ-1ZQXZY5V…`. Public key `age1pq1cf520ajy37urj…` | I3 (public key), I6 (private key) |
| I2. Contents | The box private key (I0). The name "Nok". Tiger's name in the box, from Tiger's name file: empty. | JSON text. | `{"boxKey":"AGE-SECRET-KEY-PQ-10LWAH8E…","name":"Nok","invitedBy":""}` (118 bytes) | I3 |
| I3. Invite file | The contents (I2). The one-time public key (I1). | The age recipe with an mlkem768x25519 stanza: file key `1382d561…`, encapsulated key `GR1bpgsLK5Y/PV+h…`, shared secret `c0ce0345e35ace16…`, HPKE key `aedcd10d0fa5be51…`. | The invite file, 1,777 bytes. | I5 |
| I4. Name file | The text `{"name":"Nok","invitedBy":""}`. The box public key. | The age recipe with an mlkem768x25519 stanza. | The name file, 1,688 bytes. | I5 |
| I5. Send | The invite file (I3). The name file (I4). The time limit. The access key. | `POST /api/boxes/:id/invites` | The server keeps one row. It gives back the invite ID `6fn36_2QiWbVVUKl0R01MA`. | I6 |
| I6. The link | The site address. The invite ID (I5). The one-time private key (I1). | Join them: `/join/` + ID + `#` + private key. | The link (below). | Tiger sends it to Nok. [Scenario 5](05-use-invite.md) |

The link. The one-time private key is short: it is a 32-byte seed. Only the public key is long.

```
https://vlt.i7r.tech/join/6fn36_2QiWbVVUKl0R01MA#AGE-SECRET-KEY-PQ-1ZQXZY5V0SXD484JMC80QYSHNW3GVJX5KSXL78W7YVMF80DR23GTSUSRZ9A
```

| Part of the link | What it is | Does the server get it? |
|---|---|---|
| `https://vlt.i7r.tech/join/` | The join page. | Yes |
| `6fn36_2QiWbVVUKl0R01MA` | The invite ID. It finds the row in the database. | Yes |
| `#` | The start of the "fragment". | No |
| `AGE-SECRET-KEY-PQ-1ZQXZY5V…` | The one-time private key. It unlocks the invite file. | **No.** Browsers never send the part after `#`. |

The invite file, as the server keeps it:

```
age-encryption.org/v1
-> mlkem768x25519 GR1bpgsLK5Y/PV+hipyVw5JREh14um3LABvwxheO…
GuYi00fnx1GLYcOMRRtIyJwzulQCugZ3nyzVdI4nuPA
--- 7oJVMuWbVERs+dbTJj4hwei/rZyCAQyTplJwER/zXYM
[150 bytes: the box private key and the names, locked]
```

**Why two parts.** The server has the invite file, but not the key. The link has the key, but not the invite file. A person needs both parts to get the box private key.

**Why Face ID for each link.** A link gives the box private key to the person who opens it first, and nobody can take that key back ([flaw 2](08-security.md#2-removal-deletes-only-the-envelope)). So a person who finds Tiger's box open on his phone must not make a link for themselves. Also, the open box keeps its key only inside a closure, not as text. To put the key into an invite file, the browser unlocks the envelope again.

**Why the browser forgets the one-time private key.** The link is the only copy. Tiger's browser shows the link one time. The browser cannot show a lost link again. Tiger then makes a new link.

## Cancel an invite

Under **Invites not used yet**, any member can select **Cancel**. The server deletes the row, with the invite file. The link then opens nothing.

## Time limit

The member selects 1 hour, 24 hours, 3 days or 7 days. The server stops the claim after this time. It deletes the expired rows when somebody makes or opens an invite. See [scenario 6](06-invite-expired-or-reused.md).

## Result

| Where | What |
|---|---|
| Server | One row: the invite ID, the box ID, the invite file, the name file and the time limit. |
| The link (in Tiger's chat with Nok) | The invite ID and the one-time private key. |
| Tiger's browser | Nothing. It forgets the one-time private key and this copy of the box private key. |

| Action | Face ID |
|---|---|
| Make an invite link (box open) | 1 |

## Technical details

- [The mlkem768x25519 stanza, step by step (step I3)](technical/age-format.md)
- [API calls and database statements (step I5)](technical/api-and-sql.md)

[← Previous](03-add-item.md) · [Next: a person uses an invite link →](05-use-invite.md)
