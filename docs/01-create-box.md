# 1. A person makes a box

[← All documents](README.md) · [Word list](README.md#the-words-in-these-documents)

## In short

Tiger makes the box "Finance 2026". He makes no account and types no email address.

His phone makes a new passkey for this box only. The passkey gives a key that locks the box private key in an **envelope**. The server keeps the envelope, but only Tiger's passkey can unlock it.

Tiger uses Face ID one time. Some devices ask two times.

## What Tiger sees

1. Open Vault Box.
2. Type a box name ("Finance 2026"). There is no name to type for yourself: in the box, the person who made it is "You".
3. Select **Create box**.
4. The phone asks to save a passkey with the name "Finance 2026". Confirm with Face ID.
5. The box opens. It is empty.

## What happens, in plain words

1. The browser makes a new key pair for the box: the **box key**.
2. The browser makes a random **box ID**.
3. The phone makes a new passkey. The box ID becomes the passkey's user ID.
4. With the same Face ID, the passkey gives its **PRF output**. This output is the private key of Tiger's **passkey key**.
5. The browser locks the box private key with the passkey public key. The result is Tiger's **envelope**.
6. The browser calculates the **access key** from the box private key.
7. The browser locks the box name with the box public key. It also locks Tiger's name file. The name in it is empty: nobody has named the person who made the box. The app shows Tiger as "You".
8. The browser sends all of this to the server. The server keeps only the hash of the access key.

## Who talks to whom

```mermaid
sequenceDiagram
  actor T as Tiger
  participant P as Passkey on phone
  participant B as Browser
  participant S as Server
  T->>B: Finance 2026, Create box
  Note over B: C1. Make box key pair. C2. Make box ID
  B->>P: C3. Make a passkey. User ID = box ID. PRF input
  T->>P: Face ID
  P-->>B: Credential ID and PRF output
  Note over B: C4. Passkey key. C5. Envelope. C6. Access key. C7. Name files
  B->>S: C8. POST /api/boxes with the access key
  Note over S: Keep SHA-256 of the access key. Keep the box and the envelope
  S-->>B: OK
  Note over B: The box is open in this tab
```

The phone keeps the passkey. The browser keeps the box private key and the access key in tab memory only.

## How the keys flow

```mermaid
flowchart TD
  C1["C1. Box key pair"] -->|box private key| C5["C5. Envelope"]
  C1 -->|box private key| C6["C6. Access key"]
  C1 -->|box public key| C7["C7. Name files"]
  C2["C2. Box ID"] -->|user ID| C3["C3. New passkey + Face ID"]
  C3 -->|PRF output| C4["C4. Passkey key pair"]
  C4 -->|passkey public key| C5
  C5 --> C8["C8. Send to the server"]
  C6 --> C8
  C7 --> C8
  C3 -->|credential ID| C8
```

## Steps: input, method, output

| Step | Input | Method | Output | Goes to |
|---|---|---|---|---|
| C1. Box key pair | Random bytes. | Post-quantum key generation (`age.generateHybridIdentity`): 32 random bytes are the private key. ML-KEM-768 and X25519 calculate the public key (1,216 bytes) from them. | Box private key `AGE-SECRET-KEY-PQ-10LWAH8E…`. Box public key `age1pq1ce9sxlyg8ez50…` | C5, C6, C7, C8 |
| C2. Box ID | Random bytes. | 16 random bytes, in base64url. | `VqaQgwKerVQ6Ev1yw4Mckg` | C3, C8 |
| C3. Make the passkey | The box ID (C2) as the user ID. The label "Finance 2026". The PRF input `secretbox passkey key v1`. | WebAuthn `navigator.credentials.create` with the PRF extension. Tiger confirms with Face ID. | Credential ID `evJp8TgEpnXykSlFN45Y5w`. PRF output `04711bdb9c7e44f2…` | C4, C8 |
| C4. Passkey key pair | The PRF output (C3), 32 bytes. | The 32 bytes are the post-quantum private key. Bech32 writes it as text. ML-KEM-768 and X25519 calculate the public key. | Private key `AGE-SECRET-KEY-PQ-1Q3C3HKU…`. Public key `age1pq1dtpgkj8ur7sgd…` | C5. The private key stays in tab memory. |
| C5. Envelope | The box private key (C1). The passkey public key (C4). | The age recipe with an mlkem768x25519 stanza: file key `7fbcefcf…`, encapsulated key `TAd8yU5dojyIEurF…` (1,120 bytes), shared secret `6bbabfc708d5529a…`, HPKE key `cff21e4f53af6bc0…`. | The envelope, 1,736 bytes. Its payload holds the box private key (77 characters). | C8 |
| C6. Access key | The box private key (C1), as 32 bytes `7fdddb9f38d5927d…`. | HMAC-SHA-256 with the box private key as the key, and the text `secretbox access key v1`. Then base64url. | `Clx0HDsNxI9tw1pPCflgfRPMAXYlHu0eFrQIEPIe2u8` | C8 |
| C7. Name files | The text `Finance 2026`. The text `{"name":"","invitedBy":null}` (an empty name). The box public key (C1). | The age recipe with an mlkem768x25519 stanza, one time for each text. | The box name file, 1,671 bytes. Tiger's name file, 1,687 bytes. | C8 |
| C8. Send | All the outputs above. | `POST /api/boxes`. The header `Authorization: Bearer` holds the access key. | The server calculates SHA-256 of the access key: `bf83b8b8d2ade8d1…`. It keeps that hash, the box row and the member row. | [Scenario 2](02-open-box.md) |

Tiger's envelope, as the server keeps it:

```
age-encryption.org/v1
-> mlkem768x25519 TAd8yU5dojyIEurFLaXUOY5fWuaaIHbHQNk44hSa…
+483C62fMHuh9yJQeP+9JAUuG+qlwwJa6LkJShyfFTA
--- uAglXB1h5pm9Um+Ae5b5rl0osrtSNLhrs8zMQXgQQoY
[109 bytes: the box private key, locked]
```

The `-> mlkem768x25519` line holds 1,494 characters (the 1,120-byte encapsulated key, in base64); it is cut short here. The envelope does not show the passkey public key. age does not write the recipient in the file. So the server cannot know which passkey key unlocks an envelope.

**Two Face IDs on some devices.** Some phones and password managers give the PRF output only when a person **uses** a passkey, not when they **make** it. Then the browser asks for the new passkey one more time, right after step C3. The result is the same.

## The keys in this part

| Key | Secret? | Where it lives | What it does |
|---|---|---|---|
| Passkey | Yes | In the phone or password manager. Apple and Google sync it to the person's other devices. | Gives the PRF output after Face ID. |
| Passkey key pair | Yes (private part) | Nowhere. The browser calculates it again from the PRF output each time. | Locks and unlocks the envelope. |
| Box key pair | Yes (private part) | In each envelope, locked. In tab memory while the box is open. | Locks and unlocks items and names. Gives the access key. |
| Access key | Yes | In tab memory. The server keeps only its hash. | Lets the browser use the box on the server. |

## A second box

Later, Tiger makes the box "HR 2027". The steps are the same. Each value is new:

| Value | Finance 2026 | HR 2027 |
|---|---|---|
| Box ID (the passkey user ID) | `VqaQgwKerVQ6Ev1yw4Mckg` | `09fdA3rlgj5vPy_83vS-eA` |
| Passkey label | Finance 2026 | HR 2027 |
| PRF input | `secretbox passkey key v1` | `secretbox passkey key v1` (the same) |
| PRF output | `04711bdb9c7e44f2…` | `727ca151133fdf78…` (different passkey, different output) |
| Passkey public key | `age1pq1dtpgkj8ur7sgd…` | `age1pq1vkr97wy6r9ucj…` |
| Box public key | `age1pq1ce9sxlyg8ez50…` | `age1pq1d8qydn550c784…` |
| Access key | `Clx0HDsNxI9tw1pP…` | `LwaAkIFQCJTmsj4I…` |

Now Tiger's phone shows two passkeys for Vault Box:

```
vlt.i7r.tech
  ├─ Finance 2026    (user ID VqaQgwKerVQ6Ev1yw4Mckg)
  └─ HR 2027         (user ID 09fdA3rlgj5vPy_83vS-eA)
```

**Why one passkey for each box?**

- There is no account. The passkey list on the phone is the list of Tiger's boxes.
- When Tiger opens a box, the passkey that he selects tells the browser which box to open. See [scenario 2](02-open-box.md).
- A phone keeps one passkey for each user ID on a site. A new passkey with the same user ID replaces the old one. So each box must have its own user ID, and the box ID is a good choice.

## Result

| Where | What |
|---|---|
| Phone or password manager | The passkey "Finance 2026". |
| Server | The box ID, the box public key, the box name file, the access hash. One member row: the credential ID, the envelope, Tiger's name file. |
| Browser tab memory | The box private key and the access key, until the box locks (see [Lock, reload and close](02-open-box.md#lock-reload-and-close)). Only a closure inside `keys.ts` holds the box private key (see [flaw 13](08-security.md#13-an-open-box-can-be-used-by-code-in-the-tab)). |

| Action | Face ID |
|---|---|
| Make a box | 1 (2 on some devices) |

## Technical details

- [Passkey PRF: from a passkey to a passkey key (steps C3 and C4)](technical/passkey-prf.md)
- [The mlkem768x25519 stanza, step by step (steps C5 and C7)](technical/age-format.md)
- [The access key (step C6)](technical/passkeys-and-access-keys.md)
- [API calls and database statements (step C8)](technical/api-and-sql.md)

[← All documents](README.md) · [Next: a member opens a box later →](02-open-box.md)
