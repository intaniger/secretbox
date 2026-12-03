# How Vault Box works

These documents explain what Vault Box does in each situation. They show each key, each file, each lock method and each result. They also show how the result of one step goes into the next step.

The text uses [ASD-STE100 Simplified Technical English](https://www.asd-ste100.org/): short sentences, active voice, one meaning for each word.

## In short

Vault Box keeps shared data in locked boxes. A person opens a box with Face ID or a fingerprint, through a passkey on their phone. The server keeps the boxes, but it cannot open them.

There are no accounts. Each person has one passkey for each box. The phone shows a list of these passkeys, so the list is also the list of the person's boxes.

To give access, a member sends a link. The link works one time. Nobody types an email address.

There are no roles. Each member can read, add items, invite other people and remove members. The person who makes a box types only the box name: in the box, they are "You", and others see "the box creator". The person who invites types the name of the new member. The new member types nothing.

## Read this first: padlocks and keys

The system uses pairs of keys. Think of an **open padlock** and **the key that opens it**.

- The **public key** is the open padlock. You can give copies to anybody. Anybody can snap it shut on a box. Nobody can open the box with it.
- The **private key** is the key. Only the person who has it can open what the padlock locked.

In Vault Box, a public key starts with `age1pq1…`. A private key starts with `AGE-SECRET-KEY-PQ-1…`. The `pq` means **post-quantum**: each key is two keys in one, ML-KEM-768 and X25519. To open a file, an attacker must break both. A future quantum computer could break X25519, but not ML-KEM-768. So data that somebody copies today stays locked.

## The words in these documents

Each word has one meaning in all documents.

| Word | Meaning | Example |
|---|---|---|
| **Lock** | Encrypt. Make data that only the correct key can read. | |
| **Unlock** | Decrypt. Get the original data back with the correct key. | |
| **Public key** | The open padlock. It can lock. It cannot unlock. | `age1pq1ce9sxlyg8ez…` |
| **Private key** | The key that unlocks what its public key locked. | `AGE-SECRET-KEY-PQ-10LWAH8E…` |
| **Key pair** | A public key and its private key. | |
| **Passkey** | A key in a phone or a password manager. You use it with Face ID or a fingerprint. It has a hidden secret that never leaves the device. | |
| **PRF output** | 32 bytes that a passkey gives for an input, after Face ID. The same passkey and the same input always give the same output. Two passkeys give two different outputs. | `04711bdb9c7e44f2…` |
| **Passkey key** | A key pair that comes from one passkey. The PRF output is its private key (the 32-byte seed of a post-quantum key). | `age1pq1dtpgkj8ur7s…` (public part) |
| **Box key** | One key pair for each box. Each member has the box private key. | |
| **Box ID** | A random name for a box. It is also the user ID of each passkey for that box. | `VqaQgwKerVQ6Ev1yw4Mckg` |
| **age file** | A locked file in the [age](https://age-encryption.org) format. Every locked thing in Vault Box is an age file. | |
| **File key** | A random 16-byte key. The system makes a new one for each age file. | `a2e10f94887fc698…` |
| **Envelope** | An age file that holds the box private key. One passkey key unlocks it. Each member has their own envelope. | |
| **Access key** | A value that the browser calculates from the box private key. It shows the server that a request comes from a member. | `Clx0HDsNxI9tw1pP…` |
| **Access hash** | The SHA-256 hash of the access key. The server keeps only this. | `bf83b8b8d2ade8d1…` |
| **Name file** | An age file that holds a name: the box name, or a person's name and who invited them. The box public key locks it. | |
| **Item** | One piece of data in a box, for example a note or a file. It has two age files: the **label** (name, type, size, who added it) and the **data**. | |
| **Temporary key pair** | A key pair that age makes inside one file, to lock the file key to a public key. age forgets the private part immediately. | `GWQVeK/gz+yDEx3J…` (public part) |
| **One-time key** | A key pair that the system makes for one invite link. | |
| **Invite file** | An age file that holds the box private key and two names. The one-time private key unlocks it. | |
| **Add key** | A secret that lets another system add items to a box. It cannot read or delete. | `vlt_…` |

## The big picture

One Face ID starts a chain. Each step gives the key for the next step.

```mermaid
flowchart TD
  P["Passkey + Face ID<br/>(on the phone)"] -->|PRF output| K["Passkey private key<br/>(in the browser tab only)"]
  K -->|unlocks| E["Envelope<br/>(age file on the server)"]
  E -->|holds| B["Box private key<br/>(in the browser tab only)"]
  B -->|unlocks| I["Items, labels and names<br/>(age files on the server)"]
  B -->|calculates| A["Access key<br/>(sent with each request)"]
  A -->|lets the browser get| I
```

The server keeps the age files and the access hash. It never gets a private key, a PRF output or the data.

## How one age file is made

Every age file has the same four parts. This is the "recipe". The scenario documents show each part with real values.

```mermaid
flowchart LR
  FK["1. File key<br/>random 16 bytes"] --> ST["2. Stanza<br/>the file key, locked"]
  FK --> MAC["3. Header check<br/>finds changes"]
  FK --> PL["4. Payload<br/>the data, locked"]
  R["Public key"] --> ST
  D["Data"] --> PL
```

1. **File key.** The system makes a random 16-byte file key.
2. **Stanza.** The system locks the file key with the public key. The result is one line in the file header.
3. **Header check.** The system calculates a check value (MAC) from the header. If somebody changes the header, the check fails.
4. **Payload.** The system locks the data with a key that comes from the file key.

To unlock, the system goes back: unlock the stanza, get the file key, verify the header check, unlock the payload.

Details: [technical/age-format.md](technical/age-format.md).

## The example people

| Person | What they do |
|---|---|
| **Tiger** | Makes the box "Finance 2026". Later, he makes a second box, "HR 2027". |
| **Nok** | Gets an invite link from Tiger. Later, she invites Bee. |
| **Mallory** | Finds Nok's link after Nok used it. |

All example values are real outputs of the same methods that Vault Box uses. The script simulates one part: the passkeys. A real passkey never shows its hidden secret.

The script [technical/example-data.mjs](technical/example-data.mjs) makes the values. It verifies each file with the real age library, and it compares the keys with the app's own code. The values are in [technical/example-data.json](technical/example-data.json). Each run of the script makes new random values. The documents use the values in the JSON file of this commit.

Tables show long values in a short form. They end with `…`.

## How to read a scenario

Each scenario document has the same parts. The first three parts need no technical knowledge.

| Part | For whom | What it tells |
|---|---|---|
| **In short** | Everybody | The idea, in a few sentences. |
| **What … sees** | Everybody | The steps on the screen. |
| **What happens, in plain words** | Everybody | The steps behind the screen. |
| **Who talks to whom** | Technical readers | A diagram of the messages between the phone, the browser and the server. |
| **How the keys flow** | Technical readers | A diagram of which output goes into which step. |
| **Steps: input, method, output** | Technical readers | A table with real example values. The column "Goes to" shows where each output is used next. |
| **Result** | Everybody | What stays, where it stays, and how many Face IDs are necessary. |

## Scenarios

1. [A person makes a box](01-create-box.md)
2. [A member opens a box later](02-open-box.md)
3. [A member adds an item, and a member reads it](03-add-item.md)
4. [A member makes an invite link](04-create-invite.md)
5. [A person uses an invite link](05-use-invite.md)
6. [An invite link is expired, or another person opens a used link](06-invite-expired-or-reused.md)
7. [What the database keeps](07-storage.md)
8. [Security flaws and limits](08-security.md)

## Technical details

- [age file format: file key, stanzas, header check, payload](technical/age-format.md)
- [Passkey PRF: from a passkey to a passkey key](technical/passkey-prf.md)
- [Passkeys, access keys and add keys](technical/passkeys-and-access-keys.md)
- [API calls and database statements](technical/api-and-sql.md)
