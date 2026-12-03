# 2. A member opens a box later

[← All documents](README.md) · [Word list](README.md#the-words-in-these-documents)

## In short

Tiger comes back the next day. He selects **Open a box with passkey**. His phone shows his passkeys, one for each box. He selects "Finance 2026" and uses Face ID. The box opens.

There is no sign-in. The passkey does not talk to the server. It only gives the key that unlocks Tiger's envelope.

## What Tiger sees

1. Open Vault Box.
2. Select **Open a box with passkey**.
3. The phone shows a list: "Finance 2026", "HR 2027". Select "Finance 2026".
4. Confirm with Face ID.
5. The box "Finance 2026" opens on the **Items** tab. The members are on the **People** tab.

## What happens, in plain words

1. The browser asks the phone for a passkey of this site. It sends the same PRF input as before.
2. Tiger selects a passkey and uses Face ID.
3. The passkey gives three things: its credential ID, its user ID and the PRF output. The user ID is the box ID.
4. The browser asks the server for the envelope of this passkey in this box. The server needs no proof for this, because only the passkey can unlock the envelope.
5. The PRF output is the passkey private key. It unlocks the envelope. The browser gets the box private key.
6. The browser calculates the access key from the box private key.
7. With the access key, the browser gets the box from the server. The box private key unlocks the names and labels. The box shows.

## Who talks to whom

```mermaid
sequenceDiagram
  actor T as Tiger
  participant P as Passkey on phone
  participant B as Browser
  participant S as Server
  T->>B: Open a box with passkey
  B->>P: O1. Use a passkey of this site. PRF input
  P->>T: List: Finance 2026, HR 2027
  T->>P: Select Finance 2026, Face ID
  P-->>B: Credential ID, user ID (box ID), PRF output
  Note over B: O2. Passkey key
  B->>S: O3. GET /api/boxes/BOX_ID/envelopes/CREDENTIAL_ID
  S-->>B: The envelope
  Note over B: O4. Unlock the envelope. O5. Access key
  B->>S: O6. GET /api/boxes/BOX_ID with the access key
  Note over S: SHA-256 of the access key = the access hash? Yes
  S-->>B: Box public key, name files, labels
  Note over B: Check the public key. Unlock the names and labels
```

## How the keys flow

```mermaid
flowchart TD
  O1["O1. Passkey + Face ID"] -->|user ID| ID["Box ID"]
  O1 -->|PRF output| O2["O2. Passkey private key"]
  O1 -->|credential ID| O3["O3. Get the envelope"]
  ID --> O3
  O3 --> O4["O4. Unlock the envelope"]
  O2 --> O4
  O4 -->|box private key| O5["O5. Access key"]
  O4 -->|box private key| O7["O7. Unlock names and labels"]
  O5 --> O6["O6. Get the box"]
  O6 --> O7
```

## Steps: input, method, output

| Step | Input | Method | Output | Goes to |
|---|---|---|---|---|
| O1. Use a passkey | The PRF input `secretbox passkey key v1`. No list of passkeys: the phone shows all passkeys of the site. | WebAuthn `navigator.credentials.get` with the PRF extension. Tiger selects a passkey and uses Face ID. | Credential ID `evJp8TgEpnXykSlFN45Y5w`. User ID `VqaQgwKerVQ6Ev1yw4Mckg`. PRF output `04711bdb9c7e44f2…` | O2, O3 |
| O2. Passkey key | The PRF output (O1). | The same as step C4 in [scenario 1](01-create-box.md). | Passkey private key `AGE-SECRET-KEY-PQ-1Q3C3HKU…`. It is the same key as in scenario 1, because the passkey and the input are the same. | O4 |
| O3. Get the envelope | The box ID and the credential ID (O1). | `GET /api/boxes/:id/envelopes/:credentialId`. This request needs no access key. | Tiger's envelope, 1,736 bytes. | O4 |
| O4. Unlock the envelope | The envelope (O3). The passkey private key (O2). | The age recipe backwards: ML-KEM-768 + X25519 with the encapsulated key `TAd8yU5dojyIEurF…` gives the shared secret `6bbabfc708d5529a…`. HPKE gives the key `cff21e4f53af6bc0…`. ChaCha20-Poly1305 unlocks the file key `7fbcefcf…`. Then the header check and the payload. | Box private key `AGE-SECRET-KEY-PQ-10LWAH8E…` | O5, O7. It stays in tab memory. |
| O5. Access key | The box private key (O4). | HMAC-SHA-256 with the text `secretbox access key v1`, as in step C6. | `Clx0HDsNxI9tw1pPCflgfRPMAXYlHu0eFrQIEPIe2u8`. The same value as in scenario 1. | O6 |
| O6. Get the box | The box ID. The access key (O5). | `GET /api/boxes/:id` with `Authorization: Bearer` and the access key. The server calculates SHA-256 of the key and looks for a box with that ID and that hash. | The box public key, the box name file, the member name files, the item labels and the open invites. | O7 |
| O7. Check and unlock | The answer (O6). The box private key (O4). | The browser calculates the public key from the box private key. It must be the same as the box public key from the server. Then the box private key unlocks each name file and label. | "Finance 2026". The members and the items. | The screen |

**Why the server can give the envelope to anybody.** The envelope opens only with the passkey private key. That key comes from the passkey and Face ID. The server never sees it. A person who copies the envelope cannot unlock it.

**Why the server cannot give a false envelope.** To make an envelope that Tiger's passkey key unlocks, the server needs Tiger's passkey **public** key. The server never gets it. The envelope does not show it either.

**Why the browser checks the public key (O7).** Members lock new data with the box public key from the server. If the server gave a different public key, new data could go to the wrong person. The browser has the box private key, so it can find this. Then it shows an error and adds nothing.

## Lock, reload and close

The box private key and the access key stay in tab memory only. Only a closure inside `keys.ts` holds the box private key, so no reference leads to it. But it is no longer a key object that cannot be exported, as the old X25519 key was: browsers have no ML-KEM in WebCrypto yet, so JavaScript unlocks the files itself. A script that runs in the page can change JavaScript's built-in functions and catch the key during an unlock. See [flaw 13](08-security.md#13-an-open-box-can-be-used-by-code-in-the-tab). The keys go away when:

- Tiger selects **Lock**,
- nobody uses the tab for 5 minutes,
- the tab is hidden for 2 minutes: another tab, a minimized window, or another app on a phone,
- Tiger reloads the page, goes to another site, or closes the tab.

Then the box page shows "This box is locked" and **Open with passkey**. One Face ID opens it again.

Lock also removes everything else that the tab got from the box: the screen, the last message (it can name an item) and the download links. The **Lock** button also clears text that Vault Box copied to the clipboard. An automatic lock tries to do this too, but browsers often block it. The page tells the browser not to keep a copy of itself (`Cache-Control: no-store`), so the **Back** button shows the page locked.

## If the passkey was removed

A member can remove Tiger. Then the server deletes his envelope. At step O3, the server answers "This passkey can't open this box anymore". Tiger's passkey stays on his phone, but it opens nothing. See [flaw 2](08-security.md#2-removal-deletes-only-the-envelope).

## A box made before post-quantum keys

Boxes made before Vault Box used post-quantum keys have X25519 keys: `age1…` and `AGE-SECRET-KEY-1…`. The first member who opens such a box upgrades it, with no extra Face ID:

| Step | What happens |
|---|---|
| U1. Unlock | The PRF output is the same 32 bytes as before. As an X25519 key, it unlocks the old envelope and gives the old box private key. |
| U2. New box key | A new post-quantum box key pair, and its access key. |
| U3. Upgrade | `POST /api/boxes/:id/upgrade`, with the **old** access key. In one transaction, the server stores the new public key and access hash, the box name locked again, and this member's envelope and name locked again to the new keys. It **removes every other member**, and deletes the open invites. It also keeps the old box private key, locked to the new public key. |
| U4. Lock the items again | The browser unlocks each item with the old key, locks it to the new public key, and sends it with `PUT /api/boxes/:id/items/:itemId`. After the last one, the server deletes the stored old key. If the tab closes halfway, the next member who opens the box finishes this step. |

**Why the other members are removed.** Their envelopes are locked to their own passkey keys. Nobody knows the post-quantum public keys of those passkeys, so nobody can make them new envelopes. The person who upgrades sees their names, and sends each one a new link with **Share**. Old invite links show "This link is out of date".

**What doesn't change.** The add key stays. Outside systems need the new public key from the **Integration** tab, and age v1.3.0 or later. The server refuses files locked to the old key. Files that somebody copied before the upgrade stay locked only with X25519.

## Result

| Where | What |
|---|---|
| Server | Nothing changes. (For a box made before post-quantum keys: see above.) |
| Browser tab memory | The box private key and the access key, until the box locks. |

| Action | Face ID |
|---|---|
| Open a box | 1 |
| Read, add, remove while the box is open | 0 |
| Make an invite link | 1 |
| Open the box again after it locks | 1 |

## Technical details

- [Passkey PRF and the passkey list (step O1)](technical/passkey-prf.md)
- [The access key and how the server checks it (steps O5 and O6)](technical/passkeys-and-access-keys.md)
- [API calls and database statements](technical/api-and-sql.md)

[← Previous](01-create-box.md) · [Next: a member adds an item →](03-add-item.md)
