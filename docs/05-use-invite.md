# 5. A person uses an invite link

[← All documents](README.md) · [Word list](README.md#the-words-in-these-documents)

## In short

Nok gets the link from Tiger. She opens it and selects **Open invite**. The server gives the invite file one time, and then deletes it. Nok's browser unlocks it with the key from the link. Now it has the box private key.

Nok sees the box name, and her name in the box. She types nothing. She selects **Accept and save passkey**. Her phone makes a passkey for this box, and her browser locks her own envelope.

Nok uses Face ID one time. Some devices ask two times.

## What Nok sees

1. Open the link from Tiger. The page says "You're invited to a box".
2. Select **Open invite**.
3. The page says: "You're invited to “Finance 2026”. You will appear as Nok in this box." It does not name Tiger: nobody gave the box creator a name, and Nok knows who sent the link. There is nothing to fill in.
4. Select **Accept and save passkey**.
5. The phone asks to save a passkey with the name "Finance 2026 – Nok". Confirm with Face ID.
6. The box opens. Nok can read the note. The member list shows "Nok (you)", invited by the box creator.

## What happens, in plain words

1. The page loads. The browser reads the one-time private key from the part after `#`, and at once removes that part from the address. The key is then only in tab memory. The server gets nothing yet.
2. **Open invite** asks the server for the invite. The server deletes the row and gives the invite file, in one step. Nobody can get it again.
3. The browser keeps the invite only in tab memory, not in storage. A reload or a closed tab loses it. Most desktop browsers ask first; phones often do not.
4. The one-time private key unlocks the invite file. The browser gets the box private key and the two names.
5. The browser calculates the access key. With it, the browser gets the box name and shows it.
6. **Accept** makes Nok's passkey for this box. The passkey gives its PRF output: Nok's passkey key.
7. The browser locks the box private key with Nok's passkey public key. This is her envelope. It also locks her name file.
8. The browser sends the envelope and the name file. The server adds Nok as a member. The browser forgets the invite and keeps the box key as it does after [Open a box](02-open-box.md#lock-reload-and-close).

## Who talks to whom

```mermaid
sequenceDiagram
  actor N as Nok
  participant P as Passkey on phone
  participant B as Browser
  participant S as Server
  N->>B: Open the link
  B->>S: J1. GET /join/ID (the page only, no # part)
  Note over B: Read the one-time private key from the # part. Remove the # part from the address
  N->>B: Open invite
  B->>S: J2. POST /api/invites/ID/claim
  Note over S: DELETE the row and return it, in one statement
  S-->>B: Box ID and invite file
  Note over B: J3. Keep it in tab memory only. J4. Unlock it. J5. Access key
  B->>S: J6. GET /api/boxes/BOX_ID with the access key
  S-->>B: Box public key, box name file
  B->>N: You're invited to Finance 2026. You will appear as Nok
  N->>B: Accept and save passkey
  B->>P: J7. Make a passkey. User ID = box ID. PRF input
  N->>P: Face ID
  P-->>B: Credential ID and PRF output
  Note over B: J8. Passkey key. J9. Envelope and name file
  B->>S: J10. POST /api/boxes/BOX_ID/members with the access key
  S-->>B: OK
  Note over B: Forget the invite. The box is open
```

## How the keys flow

```mermaid
flowchart TD
  L["The link"] -->|invite ID| J2["J2. Claim: the server deletes<br/>the row and gives the file"]
  L -->|one-time private key| J4["J4. Unlock the invite file"]
  J2 -->|invite file| J4
  J4 -->|box private key| J5["J5. Access key"]
  J4 -->|names| J9["J9. Envelope and name file"]
  J4 -->|box private key| J9
  J5 --> J6["J6. Get the box name"]
  J5 --> J10["J10. Add Nok as a member"]
  J7["J7. New passkey + Face ID"] -->|PRF output| J8["J8. Nok's passkey key"]
  J8 -->|passkey public key| J9
  J7 -->|credential ID| J10
  J9 --> J10
```

## Steps: input, method, output

| Step | Input | Method | Output | Goes to |
|---|---|---|---|---|
| J1. Open the page | The link. | The browser asks for the page `/join/6fn36_2QiWbVVUKl0R01MA`. It does not send the part after `#`. The page reads that part, then removes it with `history.replaceState`. | The one-time private key `AGE-SECRET-KEY-PQ-1ZQXZY5V…`, in tab memory only. It is not in the address bar, in **Back**, or in a reopened tab. | J4 |
| J2. Claim | The invite ID. | `POST /api/invites/:id/claim`. The server runs `DELETE … WHERE id = ? AND expires_at > now RETURNING …`. | Box ID `VqaQgwKerVQ6Ev1yw4Mckg`. The invite file, 1,777 bytes. The row is gone. | J3, J4 |
| J3. Keep it in memory | The box ID and the invite file (J2). | A variable in the page. Nothing goes to `sessionStorage` or other storage: the address and the storage together would give the box private key to the next person at the device. | A canceled Face ID can try again. A reload cannot. | J4 |
| J4. Unlock the invite file | The invite file (J2). The one-time private key (J1). | The age recipe backwards: ML-KEM-768 + X25519 with the encapsulated key `GR1bpgsLK5Y/PV+h…` gives the shared secret `c0ce0345e35ace16…`. HPKE gives the key `aedcd10d…`. ChaCha20-Poly1305 unlocks the file key `1382d561…`. Then the payload. | Box private key `AGE-SECRET-KEY-PQ-10LWAH8E…`. The name "Nok". The name of the person who invited: empty (Tiger, the box creator). | J5, J9 |
| J5. Access key | The box private key (J4). | HMAC-SHA-256 with the text `secretbox access key v1`. | `Clx0HDsNxI9tw1pPCflgfRPMAXYlHu0eFrQIEPIe2u8`. The same value as Tiger's. | J6, J10 |
| J6. Box name | The box ID. The access key (J5). | `GET /api/boxes/:id`. The browser checks the box public key against the box private key. Then it unlocks the box name file. | "Finance 2026". The box public key `age1pq1ce9sxlyg8ez50…` | The screen, J9 |
| J7. Make the passkey | The box ID as the user ID. The label "Finance 2026 – Nok". The PRF input `secretbox passkey key v1`. | WebAuthn `navigator.credentials.create` with the PRF extension. Nok confirms with Face ID. | Credential ID `XHi_t7kX4y7FoPbODRZPjQ`. PRF output `fe10c8727bd92dd2…` | J8, J10 |
| J8. Nok's passkey key | The PRF output (J7). | The 32 bytes are the post-quantum private key, as in step C4. | Private key `AGE-SECRET-KEY-PQ-1LCGVSUN…`. Public key `age1pq1dl58qf6v36v3w…` | J9 |
| J9. Envelope and name file | The box private key (J4). Nok's passkey public key (J8). The text `{"name":"Nok","invitedBy":""}` and the box public key (J6). | The age recipe with an mlkem768x25519 stanza, two times. Envelope: file key `034ebcee…`, shared secret `96daf6d7f23addae…`. | Nok's envelope, 1,736 bytes. Nok's name file, 1,688 bytes. | J10 |
| J10. Join | The credential ID (J7). The envelope and the name file (J9). The access key (J5). | `POST /api/boxes/:id/members` | The server adds the member row. The browser forgets the invite and the one-time private key. | [Scenario 2](02-open-box.md) next time |

Nok's envelope, as the server keeps it:

```
age-encryption.org/v1
-> mlkem768x25519 GJOpRvE7i3MpmSy6yCqISifPxB2yB3wSHHW2IeUn…
hPADH3+Rz1NnCocbWqXwU/JI20HmQLTCfzA8qKdICmA
--- 4H6y4uYftIOpyf3RE2+LrWXNr822oRf6GNxltVmsY2o
[109 bytes: the box private key, locked]
```

Nok's envelope holds the same box private key as Tiger's envelope. But Tiger's passkey key cannot unlock Nok's envelope, and Nok's passkey key cannot unlock Tiger's. The script [example-data.mjs](technical/example-data.mjs) checks this.

## Why opening the page changes nothing

Chat apps (LINE, Slack, iMessage) load a link to show a preview. They send `GET` requests. Only the **Open invite** button sends the `POST` that uses the invite. So a link preview does not use up the invite.

## If Nok stops halfway

| Nok stops… | What happens |
|---|---|
| Before **Open invite** | Nothing changed. The link still works. |
| After **Open invite**, and she cancels Face ID | She selects **Accept and save passkey** again. |
| After **Open invite**, and she reloads or closes the tab | Most desktop browsers ask first. Then the invite is gone: the claim used up the link, and the tab kept nothing. Nobody joined. A member must make a new link. |
| After **Open invite**, and she waits 10 minutes | The page closes the invite, as above. |

## Result

| Where | What |
|---|---|
| Phone or password manager | The passkey "Finance 2026 – Nok". |
| Server | A new member row: Nok's credential ID, her envelope, her name file. The invite row is gone. |
| Browser tab memory | The box private key and the access key, until the box locks (see [Lock, reload and close](02-open-box.md#lock-reload-and-close)). |

| Action | Face ID |
|---|---|
| Join with an invite link | 1 (2 on some devices) |

## Technical details

- [Passkey PRF (steps J7 and J8)](technical/passkey-prf.md)
- [The mlkem768x25519 stanza (steps J4 and J9)](technical/age-format.md)
- [API calls and database statements (steps J2, J6 and J10)](technical/api-and-sql.md)

[← Previous](04-create-invite.md) · [Next: an expired or used link →](06-invite-expired-or-reused.md)
