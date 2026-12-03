# Technical details: the age file format

[← All documents](../README.md)

Vault Box locks everything with [age v1](https://age-encryption.org/v1), through the TypeScript library [Typage](https://github.com/FiloSottile/typage), with age's post-quantum recipient type `mlkem768x25519` (age v1.3.0 and later). This document shows each part of an age file, with real values. The example is the data file of the note from [scenario 3](../03-add-item.md).

The script [example-data.mjs](example-data.mjs) makes each value by hand with these formulas. Then it verifies that Typage unlocks each file. If a formula here were wrong, the script would fail.

## The methods

| Name | What it does | Used for |
|---|---|---|
| ML-KEM-768 + X25519 | A hybrid KEM (key encapsulation mechanism). With a public key, it makes a shared secret and an "encapsulated key". Only the private key gets the same secret back from the encapsulated key. ML-KEM-768 (FIPS 203) resists quantum computers; X25519 is the classic part. SHA3-256 combines the two secrets, so an attacker must break both. | Passkey keys, box keys, one-time keys |
| HPKE | RFC 9180: turns the KEM's shared secret into a key and a nonce, with HKDF-SHA-256. | Locking the file key in the stanza |
| HKDF-SHA-256 | Makes a new key from a secret, a salt and a label (`info`). | HPKE, the header MAC key, the payload key |
| HMAC-SHA-256 | Makes a check value (MAC) from a key and a message. | The header check. Also the access key and the passkey PRF, outside age. |
| ChaCha20-Poly1305 | Locks data with a 32-byte key and a 12-byte nonce. Adds a 16-byte tag that finds each change. | The stanza body, the payload |

## Keys

A post-quantum private key is a 32-byte seed. SHAKE256 expands it into an ML-KEM-768 key and an X25519 key. The public key is 1,216 bytes: 1,184 for ML-KEM-768 and 32 for X25519. age writes them in Bech32 text:

| Key | Bech32 prefix | Example (Finance 2026 box key) | Raw bytes |
|---|---|---|---|
| Private key | `AGE-SECRET-KEY-PQ-` (upper case) | `AGE-SECRET-KEY-PQ-10LWAH8EC6KF86N99CM9MQVD20VN459C22509YHUY32PWQKM7CU4QNTD3EU` | `7fdddb9f38d5927d4ca5c6cbb031aa7b275a170a551e525f848a82e05b7ec72a` (the seed) |
| Public key | `age1pq` | `age1pq1ce9sxlyg8ez50dmf79fc49glds9vxtx95…` (1,959 characters) | 1,216 bytes |

Vault Box makes box keys and one-time keys with `age.generateHybridIdentity()`. A passkey key uses the PRF output as the 32-byte seed. See [passkey-prf.md](passkey-prf.md). `age.identityToRecipient()` calculates each public key.

## The parts of a file

```mermaid
flowchart TD
  subgraph H["Header (text)"]
    V["age-encryption.org/v1"]
    S["Stanza: -> mlkem768x25519 ENCAPSULATED-KEY<br/>body: the file key, locked"]
    M["--- MAC"]
  end
  subgraph P["Payload (binary)"]
    N["16-byte nonce"]
    C["Chunks of up to 64 KiB, each locked, each with a 16-byte tag"]
  end
  H --> P
```

The data file of the note:

```
age-encryption.org/v1
-> mlkem768x25519 GWQVeK/gz+yDEx3Jwd5gOmSXD3d4awM8ruDxrQnq…
QLimvynuJvaLQ/0exZ62EyBxryXHAuX1tT8xCaBQTp4
--- HeDrxJzajLhvSdnKgARdOoGzmvTntVjm5QoLa4CA0jo
<16-byte nonce><37 bytes: 21 locked bytes + 16-byte tag>
```

The stanza line is 1,512 characters: the 1,120-byte encapsulated key in base64. It is cut short here.

Total: 1,627 bytes of header + 53 bytes of payload = 1,680 bytes. (An X25519 file was about 220 bytes: the post-quantum stanza adds about 1,450.)

## Step 1: the file key

```
file_key = 16 random bytes
         = a2e10f94887fc69898b9c0f1bfc054db
```

The browser uses `crypto.getRandomValues`. age makes a new file key for each file. The file key never leaves the browser in the clear.

## Step 2: the mlkem768x25519 stanza (lock the file key)

Input: the file key and the recipient's public key. For an item, the recipient is the box public key.

```
recipient       = the box public key: 1,216 bytes (ML-KEM-768 1,184 || X25519 32)

(encapsulated,  = MLKEM768-X25519.Encapsulate(recipient)
 shared_secret)   inside: ML-KEM-768 encapsulation → secret 1, ciphertext (1,088 bytes)
                          X25519 with a temporary key pair → secret 2, temporary public part (32 bytes)
                          shared_secret = SHA3-256(secret 1 || secret 2 || temporary public part
                                                   || X25519 public key || label)
encapsulated    = ciphertext || temporary public part                       (1,120 bytes)
                = GWQVeK/gz+yDEx3Jwd5gOmSXD3d4awM8ruDxrQnqvj+UyDiZ…
shared_secret   = 5549ec20e1c249e1ae524109a5f9a5487b07830d8e6b69d3b17830b3c99219d4

key, nonce      = HPKE key schedule (RFC 9180, base mode, KEM 0x647a, HKDF-SHA-256, ChaCha20-Poly1305)
                  with shared_secret and info = "age-encryption.org/mlkem768x25519"
key             = 95de916198b04929d4166cae5e30d6a9c6102ccf8b720989dbd09937257b3761
nonce           = 6f6f4de7f69465404d931dd5

body            = ChaCha20-Poly1305(key, nonce).seal(file_key)
                = QLimvynuJvaLQ/0exZ62EyBxryXHAuX1tT8xCaBQTp4   (32 bytes: 16 locked + 16 tag)
```

The stanza is two lines (the first one cut short here):

```
-> mlkem768x25519 GWQVeK/gz+yDEx3Jwd5gOmSXD3d4awM8ruDxrQnq…
QLimvynuJvaLQ/0exZ62EyBxryXHAuX1tT8xCaBQTp4
```

age forgets the encapsulation secrets after this step.

The stanza does not hold the recipient public key. So a person who has the file cannot see which public key locked it. Vault Box uses this: the server cannot know a member's passkey public key from their envelope.

### Unlock the stanza

The holder of the box **private** key calculates the same shared secret:

```
shared_secret = MLKEM768-X25519.Decapsulate(encapsulated, box_private)   ← same value as in Encapsulate
key, nonce    = HPKE key schedule, as above
file_key      = ChaCha20-Poly1305(key, nonce).open(body)
```

If the private key is wrong, the Poly1305 tag check fails, and the unlock stops with an error.

**Why hybrid.** A large quantum computer could break X25519: a person who copies files today could unlock them then ("harvest now, decrypt later"). ML-KEM-768 resists that. But it is newer, so age keeps X25519 next to it. To find the shared secret, an attacker must break both.

## Step 3: the header check (MAC)

```
mac_key = HKDF-SHA-256(ikm = file_key, salt = empty, info = "header", length = 32)
        = 296a000283fb9998d00e5dbd49c758f35390077d4beb1d4483d712afc52eac12

message = the header text from "age-encryption.org/v1" up to and including "---"
mac     = HMAC-SHA-256(mac_key, message)
        = HeDrxJzajLhvSdnKgARdOoGzmvTntVjm5QoLa4CA0jo   (base64)
```

The last header line is `--- ` and the MAC. When the library unlocks the file, it calculates the MAC again. If a person changed a stanza, the MAC does not agree, and the library stops.

## Step 4: the payload

```
payload_nonce = 16 random bytes
              = 29d833cb21d03ca42ea984c92220179b
payload_key   = HKDF-SHA-256(ikm = file_key, salt = payload_nonce, info = "payload", length = 32)
              = e7f3999eeaeaed1c113296c089d3f287faebeea955902ddd74b3fedc69c81369
```

The library cuts the data into chunks of 64 KiB. The last chunk can be smaller. The library locks each chunk separately:

```
chunk_nonce = 11-byte chunk counter (big endian, from 0) || 1 byte last-chunk flag (0x01 or 0x00)
            = 000000000000000000000001        (chunk 0, and it is the last chunk)
chunk       = ChaCha20-Poly1305(payload_key, chunk_nonce).seal("Salary sheet: Nok 50k")
            = b713c170dbf8bcd07e0347b9690b95bca3703fb316ebe21985102d99440867290311c037fb
```

The counter stops a person who changes the order of chunks. The last-chunk flag stops a person who cuts chunks from the end.

Size: 16 (nonce) + 21 (data) + 16 (tag) = 53 bytes.

## How Vault Box uses the format

Each file has one `mlkem768x25519` stanza. The server refuses a file with any other stanza type, so a file can't be also locked to an X25519 key.

| File | Recipient (the public key that locks it) | Data in the payload |
|---|---|---|
| Envelope | The member's passkey public key | The box private key (77 characters) |
| Box name file | The box public key | The box name |
| Member name file | The box public key | `{"name", "invitedBy"}` as JSON |
| Item label | The box public key | `{"name", "type", "size", "addedBy"}` as JSON |
| Item data | The box public key | The item |
| Invite file | The one-time public key | `{"boxKey", "name", "invitedBy"}` as JSON |
| Invite name file | The box public key | `{"name", "invitedBy"}` as JSON |
| Old key (upgrade only) | The new box public key | The old X25519 box private key, until every item is locked again |

age can put many stanzas in one file, one for each recipient. Vault Box does not do this. It locks data to the box key, and gives each member the box private key in their own envelope. So a new member needs only one new envelope, and no item changes.

## Verify the values yourself

```sh
node docs/technical/example-data.mjs
```

The script prints `All checks passed` and writes [example-data.json](example-data.json). Each run makes new random values.

[← All documents](../README.md)
