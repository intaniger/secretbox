# 7. What the database keeps

[← All documents](README.md) · [Word list](README.md#the-words-in-these-documents)

## In short

The database has four tables: `boxes`, `members`, `items` and `invites`. Each private value is an age file, locked with age's post-quantum `mlkem768x25519` recipient type (ML-KEM-768 + X25519). The server refuses any other type. It cannot unlock any of them.

The server keeps no accounts, no passwords, no email addresses, no passkey public keys and no sessions. It keeps the hash of each access key and each add key, not the keys.

## The tables

```mermaid
erDiagram
  boxes ||--o{ members : "has"
  boxes ||--o{ items : "has"
  boxes ||--o{ invites : "has"
  boxes {
    text id PK "box ID = passkey user ID"
    text public_key "age1pq1..."
    bytea name_locked "age file"
    text access_hash "SHA-256"
    text add_hash "SHA-256 or empty"
    bytea old_key_locked "age file or empty"
    bigint created_at
  }
  members {
    text box_id PK
    text credential_id PK "passkey ID"
    bytea envelope "age file"
    bytea name_locked "age file"
    bigint created_at
  }
  items {
    text id PK
    text box_id
    bytea label_locked "age file or empty"
    bytea data_locked "age file"
    bigint created_at
  }
  invites {
    text id PK
    text box_id
    bytea invite_file "age file"
    bytea name_locked "age file"
    bigint expires_at
  }
```

Every column with a name that ends in `_locked` holds an age file. The box public key locked it, so only members can unlock it.

## Example rows

The values come from scenarios 1 to 5.

### `boxes`

| Column | Example | Locked? | What it is |
|---|---|---|---|
| `id` | `VqaQgwKerVQ6Ev1yw4Mckg` | No | The box ID. Also the user ID of each passkey for this box. |
| `public_key` | `age1pq1ce9sxlyg8ez50dmf7…` (1,959 characters) | No | The box public key. Anybody may lock data with it. |
| `name_locked` | age file, 1,671 bytes | **Yes** | "Finance 2026". |
| `access_hash` | `bf83b8b8d2ade8d1…` | Hash | SHA-256 of the access key. |
| `add_hash` | `50bf6bacb077ffe8…` or empty | Hash | SHA-256 of the add key, if a member made one. |
| `old_key_locked` | empty | **Yes** | Only while an old (X25519) box is being upgraded: its old private key, locked to the new public key. Deleted when every item is locked again. See [2. Open a box](02-open-box.md#a-box-made-before-post-quantum-keys). |
| `created_at` | `1795683600000` | No | The time, in milliseconds. |

### `members`

| `box_id` | `credential_id` | `envelope` | `name_locked` |
|---|---|---|---|
| `VqaQgwKerVQ6Ev1yw4Mckg` | `evJp8TgEpnXykSlFN45Y5w` | age file, 1,736 bytes: the box private key, for Tiger's passkey key | age file, 1,687 bytes: `{"name":"","invitedBy":null}` |
| `VqaQgwKerVQ6Ev1yw4Mckg` | `XHi_t7kX4y7FoPbODRZPjQ` | age file, 1,736 bytes: the box private key, for Nok's passkey key | age file, 1,688 bytes: `{"name":"Nok","invitedBy":""}` |

### `items`

| `id` | `label_locked` | `data_locked` |
|---|---|---|
| `…` | age file, 1,721 bytes: `{"name":"note.txt",…,"addedBy":""}` | age file, 1,680 bytes: the note |
| `…` | empty | age file from an outside system |

### `invites`

| `id` | `invite_file` | `name_locked` | `expires_at` |
|---|---|---|---|
| `6fn36_2QiWbVVUKl0R01MA` | age file, 1,777 bytes: the box private key and the names, for the one-time key | age file, 1,688 bytes: `{"name":"Nok","invitedBy":""}` | `1795770000000` |

When Nok opened the link, the server deleted this row.

## What the server can see

| The server can see | The server cannot see |
|---|---|
| How many boxes, members, items and open invites there are. | Box names, person names, item names, item types. |
| The size of each age file, so about how large each item is. | The data. |
| The time of each change. | Who added an item. The label holds this. |
| Which passkey (credential ID) opens which box. | Which person has which passkey. |
| The access key, in each request. | Private keys, PRF outputs, passkey public keys. |
| The IP address of each request. | The part of an invite link after `#`. |

**The access key in each request.** The server calculates its hash and then forgets it. But a person who controls the server can record it. With the access key, that person can use the API like a member: get the locked files, delete items, remove members. The access key cannot unlock anything. See [flaw 5](08-security.md#5-the-access-key-works-like-a-password-for-the-box).

## What a database thief gets

A person steals the database or a backup. They get:

- the age files, which they cannot unlock,
- the box public keys, which can lock but cannot unlock,
- the hashes, which do not give the keys back,
- the counts, sizes, times and credential IDs from the table above.

To unlock a box, they also need one of these:

- a member's passkey and Face ID,
- an unused invite link, and a copy of the database from before somebody used the link,
- the box private key from a member's browser.

## Old tables in the live database

The first versions of Vault Box (then called Secretbox) had accounts. The live database on Vercel still has their tables (`users`, `passkeys`, `sessions`, `webauthn_flows`, `memberships`, `ingest_tokens`) and some old columns. The new version does not read them. A later cleanup can delete them. See [technical/api-and-sql.md](technical/api-and-sql.md#upgrade-from-the-first-version).

## Technical details

- [API calls and database statements](technical/api-and-sql.md)

[← Previous](06-invite-expired-or-reused.md) · [Next: security flaws and limits →](08-security.md)
