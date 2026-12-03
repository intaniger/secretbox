# 3. A member adds an item, and a member reads it

[← All documents](README.md) · [Word list](README.md#the-words-in-these-documents)

## In short

Tiger adds a note to "Finance 2026": `Salary sheet: Nok 50k`.

**Adding** needs only the box **public** key. The browser locks the note and its name before it sends them. The server keeps two age files: the **label** and the **data**.

**Reading** needs the box **private** key. When the box is open, the browser has it in memory. So reading needs no Face ID.

## What Tiger sees

To add:

1. Open the box "Finance 2026". The **Items** tab shows.
2. Select **New note**. Type a title and the note. Select **Save note**.
3. The note shows in the list, with its title, size, "you" and the date. Other members see "the box creator" in place of "you".

To add a file, select **Upload file** and choose the file. The upload starts immediately.

To read:

1. Select the note in the list.
2. The note shows below its title.

## Part A: add the item

### What happens, in plain words

1. The browser makes the label: the name `note.txt`, the type, the size and Tiger's name in the box. That name is empty, because nobody named the box creator.
2. The browser locks the label with the box public key.
3. The browser locks the note with the box public key. Each lock makes a new random file key.
4. The browser sends the two age files with the access key. The server keeps them, but cannot open them.

### Who talks to whom

```mermaid
sequenceDiagram
  actor T as Tiger
  participant B as Browser
  participant S as Server
  Note over B: The box is open. The browser has the box public key and the access key
  T->>B: Title, note text, Save note
  Note over B: A1–A6. Lock the label. Lock the note
  B->>S: A7. POST /api/boxes/BOX_ID/items with the access key. Two age files
  Note over S: Check the access key. Check that both parts are age files. Keep them
  S-->>B: Item ID
```

### How the keys flow

The browser does the same recipe two times: for the label and for the note. This diagram shows the note.

```mermaid
flowchart TD
  BP["Box public key<br/>checked in scenario 2"] --> EK["A2. Encapsulate<br/>ML-KEM-768 + X25519"]
  EK --> SS["A3. Shared secret"]
  SS --> WK["A4. HPKE key and nonce"]
  FK["A1. File key<br/>random 16 bytes"] --> ST["A4. Stanza<br/>file key, locked"]
  WK --> ST
  FK --> MAC["A5. Header check"]
  FK --> PK["A6. Payload key"]
  N["The note"] --> PL["A6. Payload<br/>note, locked"]
  PK --> PL
  ST --> F["The data file"]
  MAC --> F
  PL --> F
```

### Steps: input, method, output

| Step | Input | Method | Output | Goes to |
|---|---|---|---|---|
| A0. Label | The name, the type, the size and Tiger's name in the box (empty). | JSON text. | `{"name":"note.txt","type":"text/plain","size":21,"addedBy":""}` | The same recipe as A1–A6. The result is the label file, 1,721 bytes. Then A7. |
| A1. File key | Random bytes. | Random 16 bytes. | `a2e10f94887fc69898b9c0f1bfc054db` | A4, A5, A6 |
| A2. Encapsulate | The box public key `age1pq1ce9sxlyg8ez50…` (1,216 bytes: 1,184 for ML-KEM-768, 32 for X25519). Random bytes. | The ML-KEM-768 + X25519 hybrid KEM: an ML-KEM-768 encapsulation and an X25519 exchange with a temporary key pair. | Encapsulated key `GWQVeK/gz+yDEx3J…` (1,120 bytes) | A3, and the stanza line |
| A3. Shared secret | The two secrets of A2 (ML-KEM-768 and X25519). | SHA3-256 combines them into one. To find it, an attacker must break both. | `5549ec20e1c249e1…` | A4 |
| A4. Lock the file key | The shared secret (A3). The file key (A1). | HPKE (HKDF-SHA-256, with the label `age-encryption.org/mlkem768x25519`) makes the key `95de916198b04929…` and the nonce `6f6f4de7…`. ChaCha20-Poly1305 locks the file key. | Stanza body `QLimvynuJvaLQ/0e…` | The header |
| A5. Header check | The file key (A1). The header. | HKDF-SHA-256 makes the MAC key `296a000283fb9998…`. HMAC-SHA-256 makes the MAC. | MAC `HeDrxJzajLhvSdnK…` | The header |
| A6. Payload | The file key (A1). The note (21 bytes). | HKDF-SHA-256 with a random nonce `29d833cb21d03ca4…` makes the payload key `e7f3999eeaeaed1c…`. ChaCha20-Poly1305 locks the note. | 53 bytes: a 16-byte nonce, 21 locked bytes, a 16-byte tag. | The data file |
| A7. Send | The label file (A0) and the data file (1,680 bytes). The access key. | `POST /api/boxes/:id/items`, as two parts of a form: `label` and `data`. | The server checks the access key. It checks that each part is an age file whose only recipient type is `mlkem768x25519`. Then it keeps them. | Part B |

The data file, as the server keeps it:

```
age-encryption.org/v1
-> mlkem768x25519 GWQVeK/gz+yDEx3Jwd5gOmSXD3d4awM8ruDxrQnq…
QLimvynuJvaLQ/0exZ62EyBxryXHAuX1tT8xCaBQTp4
--- HeDrxJzajLhvSdnKgARdOoGzmvTntVjm5QoLa4CA0jo
[53 bytes: the note, locked]
```

The label file looks the same, with different values. The server cannot see the name `note.txt`.

### The keys in this part

| Key | Secret? | Where it comes from | What it does here |
|---|---|---|---|
| Box public key | No | The server. The browser checked it against the box private key. | Locks the two file keys (A2–A4). |
| Encapsulation secrets | Yes, but only for a moment | Made in A2 | Make the shared secret. The browser then forgets them. |
| File key | Yes | Made in A1 | Locks the note, through the payload key. |
| Access key | Yes | Calculated when the box opened | Shows the server that a member sends the item. |
| Passkey | Not used | | Adding needs no Face ID. |

### Another system adds an item

A form tool or a script can add items too. A member makes an **add key** for it on the **Integration** tab of the box. The server keeps only the SHA-256 hash of the add key, for example `50bf6bacb077ffe8…`.

The other system needs the box public key and the add key. It cannot read, list or delete items, because it has no private key and no access key. It needs [age](https://github.com/FiloSottile/age) v1.3.0 or later (or another tool with `age1pq1…` keys). The file must have the box key as its only recipient: the server refuses a file that is also locked to an X25519 key or any other key.

```
age -r age1pq1ce9sxlyg8ez50dmf7… answer.txt \
  | curl --data-binary @- -H "Authorization: Bearer vlt_…" \
    "https://vlt.i7r.tech/api/ingest/VqaQgwKerVQ6Ev1yw4Mckg"
```

The public key is about 2,000 characters; it is cut short here. The age command does steps A1 to A6. It sends only the data file, with no label. So the members see the item as "From another app". A member can make a new add key. Then the old add key stops working.

## Part B: read the item

### What happens, in plain words

1. The browser gets the data file from the server. It sends the access key.
2. The box private key unlocks the data file. The browser shows the note.

The browser unlocked the label before, when it showed the list.

### Who talks to whom

```mermaid
sequenceDiagram
  actor T as Tiger
  participant B as Browser
  participant S as Server
  T->>B: Select the item
  B->>S: B1. GET /api/boxes/BOX_ID/items/ITEM_ID with the access key
  S-->>B: The data file, 1,680 bytes
  Note over B: B2. Unlock it with the box private key
  B->>T: The note
```

### Steps: input, method, output

| Step | Input | Method | Output | Goes to |
|---|---|---|---|---|
| B1. Get the data file | The item ID. The access key. | `GET /api/boxes/:id/items/:itemId` | The data file, 1,680 bytes. | B2 |
| B2. Unlock | The data file (B1). The box private key, from tab memory. | ML-KEM-768 + X25519 with the encapsulated key `GWQVeK/gz+yDEx3J…` gives the same shared secret `5549ec20e1c249e1…`. HPKE gives the key `95de9161…`. ChaCha20-Poly1305 unlocks the file key `a2e10f94…`. The payload key `e7f3999e…` unlocks the payload. | `Salary sheet: Nok 50k` | The screen |

**Why the shared secret is the same in A3 and B2.** A KEM (key encapsulation mechanism) gives one value two ways:

- from the box public key and random bytes (when Tiger locks), with the encapsulated key as a side result,
- from the box private key and the encapsulated key (when a member unlocks).

ML-KEM-768 and X25519 each do this, and SHA3-256 combines their two values. Only a person who has the box private key can calculate the value from the encapsulated key.

## Result

| Where | What |
|---|---|
| Server | The label file and the data file. The date. The size of each file. |
| Browser tab memory | While reading: the box private key and the note. |

| Action | Face ID |
|---|---|
| Add an item (box open) | 0 |
| Read an item (box open) | 0 |
| A locked box | 1 to open it first ([scenario 2](02-open-box.md)) |

## Technical details

- [The mlkem768x25519 stanza, header check and payload, step by step](technical/age-format.md)
- [The add key](technical/passkeys-and-access-keys.md#the-add-key)
- [API calls and database statements](technical/api-and-sql.md)

[← Previous](02-open-box.md) · [Next: a member makes an invite link →](04-create-invite.md)
