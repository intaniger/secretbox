# Technical details: passkey PRF

[← All documents](../README.md)

This document shows how one passkey gives one **passkey key**: an age post-quantum (ML-KEM-768 + X25519) key pair. The passkey key locks and unlocks the member's envelope. Steps C3–C4 of [scenario 1](../01-create-box.md), O1–O2 of [scenario 2](../02-open-box.md) and J7–J8 of [scenario 5](../05-use-invite.md) use it.

The code is in [web/src/passkey.ts](../../web/src/passkey.ts).

## What PRF is

PRF is a WebAuthn extension ([spec](https://w3c.github.io/webauthn/#prf-extension)). It uses the CTAP2 `hmac-secret` extension of the authenticator.

- When the authenticator makes a passkey, it also makes a random secret for it. This secret never leaves the authenticator.
- For each request, the authenticator calculates HMAC-SHA-256 with that secret and a salt. The result is 32 bytes.
- The authenticator does this only after user verification: Face ID, a fingerprint or a PIN.

The website does not send the salt directly. The browser makes it from the website's input:

```
salt       = SHA-256("WebAuthn PRF" || 0x00 || input)       ← the browser
prf_output = HMAC-SHA-256(passkey_secret, salt)              ← the authenticator
```

The prefix stops a website from asking for values that another protocol uses.

```mermaid
flowchart LR
  IN["Input<br/>secretbox passkey key v1"] --> BR["Browser<br/>SHA-256 with prefix"]
  BR -->|salt| AU["Authenticator<br/>HMAC-SHA-256"]
  SEC["Hidden passkey secret"] --> AU
  FACE["Face ID"] --> AU
  AU -->|32 bytes| OUT["PRF output<br/>= passkey private key"]
```

## The input and the outputs

Vault Box always uses the same input: `secretbox passkey key v1`. It keeps the app's old name, Secretbox, on purpose: every passkey key comes from this input, so a new input would lock every member out.

```
input        = "secretbox passkey key v1"
salt         = SHA-256("WebAuthn PRF" || 0x00 || input)
             = 760aa987e59e5f6d53840635dba57a7b90bb8458653b9a36319afd4cd7406cb4
```

Each passkey has its own hidden secret, so each passkey gives a different output:

| Passkey | Hidden secret (simulated) | PRF output |
|---|---|---|
| Finance 2026 | `e1b4e4dc54637415…` | `04711bdb9c7e44f24a75fa7b1d60f9e8c830fd657b16a5a1cb8c580d2e7aeeed` |
| HR 2027 | `967a1038f7018dae…` | `727ca151133fdf78813069a0a5195cc08b42286a22e825daf53bfbd5c18ac278` |
| Finance 2026 – Nok | `806283e0866dd5e5…` | `fe10c8727bd92dd206f1b52790ee94185b9ef3cbef688da53831b7b3008f99d7` |

A real passkey never shows its hidden secret. The script [example-data.mjs](example-data.mjs) simulates it with the same formulas.

The same passkey and the same input always give the same output. So the browser gets the same passkey key each time Tiger opens the box.

## From the PRF output to the passkey key

The 32 bytes of the PRF output are the seed of the post-quantum private key. No other step is necessary.

```
passkey_private = prf_output                                   (32 bytes: the seed)
                = 04711bdb9c7e44f24a75fa7b1d60f9e8c830fd657b16a5a1cb8c580d2e7aeeed
as text         = Bech32("AGE-SECRET-KEY-PQ-", passkey_private), upper case
                = AGE-SECRET-KEY-PQ-1Q3C3HKUU0EZ0YJN4LFA36C8EARYRPLT90VT2TGWT33VQ6TN6AMKSWR56FF
passkey_public  = MLKEM768-X25519 public key of the seed       (1,216 bytes)
as text         = age1pq1dtpgkj8ur7sgdddz7j3gytyarsygyxhxnhpzjzs93…   (1,959 characters)
```

In the code:

```ts
const identity = bech32.encode("AGE-SECRET-KEY-PQ-", bech32.toWords(prfOutput), false).toUpperCase();
const recipient = await age.identityToRecipient(identity);
```

**Why the output can be the key directly.** A post-quantum age private key is any 32-byte seed: SHAKE256 expands it into the ML-KEM-768 and X25519 keys. The PRF output is 32 bytes from HMAC-SHA-256, so it is uniformly random for anybody without the passkey. HMAC-SHA-256 is safe against quantum computers. The `v1` in the input lets a later version make different keys.

**Boxes from before the upgrade.** Their envelopes were locked to the same 32 bytes used as an X25519 private key (`AGE-SECRET-KEY-1…`). So the browser tries both keys on an envelope. It needs the X25519 one only once, to upgrade the box. See [2. Open a box](../02-open-box.md#a-box-made-before-post-quantum-keys).

## Make a passkey (scenarios 1 and 5)

```ts
navigator.credentials.create({ publicKey: {
  rp: { id: location.hostname, name: "Vault Box" },
  user: { id: utf8(boxId), name: "Finance 2026 – Nok", displayName: "Finance 2026 – Nok" },
  challenge: randomBytes(32),
  pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -8 }, { type: "public-key", alg: -257 }],
  authenticatorSelection: { residentKey: "required", userVerification: "required" },
  extensions: { prf: { eval: { first: utf8("secretbox passkey key v1") } } },
} })
```

| Option | Why |
|---|---|
| `user.id` = the box ID | One passkey for each box. A new passkey with the same user ID replaces the old one on that device. The box ID comes back when a person uses the passkey. |
| `user.name` = the box name, plus the person's name if they were invited | The phone shows it in its passkey list. See [flaw 9](../08-security.md#9-the-passkey-label-shows-the-box-name-and-an-invited-persons-name). |
| `residentKey: "required"` | The passkey must be "discoverable", so the phone can list it without a credential ID from the website. |
| `userVerification: "required"` | PRF needs Face ID, a fingerprint or a PIN. |
| `challenge` | Random, but nobody checks it. The server does not use the passkey to sign in. |
| `prf.eval` | Ask for the PRF output now. |

The answer has `prf.enabled`. If it is not `true`, the passkey cannot give a PRF output, and the browser stops with a message.

**One or two Face IDs.** Some authenticators calculate the PRF output while they make the passkey. Then the answer has `prf.results.first`, and one Face ID is enough. Other authenticators give only `prf.enabled: true`. Then the browser uses the new passkey one time, with `allowCredentials` set to its credential ID. That is the second Face ID.

## Use a passkey (scenario 2)

```ts
navigator.credentials.get({ publicKey: {
  rpId: location.hostname,
  challenge: randomBytes(32),
  userVerification: "required",
  allowCredentials: [],
  extensions: { prf: { eval: { first: utf8("secretbox passkey key v1") } } },
} })
```

`allowCredentials: []` lets the phone show all passkeys of the site. The person selects one. The answer gives:

| Field | Example | Use |
|---|---|---|
| `rawId` | `evJp8TgEpnXykSlFN45Y5w` (base64url) | Finds the member row: `GET /api/boxes/:id/envelopes/:credentialId` |
| `response.userHandle` | `VqaQgwKerVQ6Ev1yw4Mckg` | The box ID |
| `prf.results.first` | `04711bdb9c7e44f2…` | The passkey private key |

So one Face ID gives the box, the passkey and the key. The browser needs no list of boxes.

## Why not the fido2prf stanza

The first version of Vault Box used Typage's passkey support: a `fido2prf` stanza in the envelope. That stanza uses a new random nonce for each file, and the nonce is part of the PRF input. So the browser must have the file, and know the passkey, **before** it asks for Face ID.

Without accounts, the browser does not know the box before the person selects a passkey. With the `fido2prf` stanza, it would need two Face IDs: one to find the passkey, and one for the PRF output. Or each device would need a list of passkeys.

A fixed input gives one key for each passkey. One Face ID is then enough. The envelope uses an `mlkem768x25519` stanza, like the other files. See [flaw 7](../08-security.md#7-quantum-computers-files-copied-before-the-upgrade).

## Support

| Passkey provider | PRF |
|---|---|
| Apple Passwords (iOS 18, macOS 15 and later) | Yes |
| Google Password Manager (Chrome 132 and later) | Yes |
| Recent security keys (`hmac-secret`) | Yes |
| Some other password managers | No, or not yet |

The end-to-end test uses Chrome's virtual authenticator with PRF. It also tests a device that gives the PRF output only when a person uses a passkey.

[← All documents](../README.md)
