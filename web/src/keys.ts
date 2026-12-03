// All cryptography lives here: a thin layer over age (Typage) and WebCrypto.
// passkey.ts turns a passkey into the passkey key.
//
// Every age key is post-quantum: age's hybrid ML-KEM-768 + X25519 recipient
// type (mlkem768x25519). An attacker must break both to open a file, so data
// stored today stays safe against a future quantum computer.
//
//   Passkey (Face ID + PRF)
//     │  its PRF output is the PASSKEY KEY   (age hybrid private key: a 32-byte seed)
//     │  which unlocks the ENVELOPE          (age file, mlkem768x25519 stanza)
//   Box key — one per box                    (age hybrid, age1pq1...)
//     │  unlocks names, labels and data      (age files)
//     │  and gives the ACCESS KEY            (HMAC-SHA-256; the server checks its hash)
//
// Private keys exist only in this tab's memory. The server only ever receives
// age files, age1pq1... public keys and the access key. An open box keeps its
// private key inside a closure (see holdBoxKey): scripts can use it while the
// box is open, but no reference to it leads to the key.
//
// Boxes made before this change have X25519 keys (AGE-SECRET-KEY-1...). They
// open one last time, and vault.ts upgrades them (see upgradeBox).

import * as age from "age-encryption";
import { bech32 } from "@scure/base";

export type KeyPair = { identity: string; recipient: string };

/** The PQ key pair and, from the same 32 bytes, the X25519 key that old (pre-PQ) envelopes are locked to. */
export type PasskeyKey = KeyPair & { classicIdentity: string };

/** An open box, as the tab keeps it. `unlock` is the only way to use its private key. */
export type HeldBoxKey = {
  unlock: { (file: Uint8Array): Promise<Uint8Array>; (file: Uint8Array, as: "text"): Promise<string> };
  publicKey: string;
  access: string;
};

const PQ_PREFIX = "AGE-SECRET-KEY-PQ-";
const CLASSIC_PREFIX = "AGE-SECRET-KEY-";

/**
 * JavaScript keeps the last string that any regex matched (the old RegExp.$_)
 * until another match replaces it. The bech32 decoder tests each AGE-SECRET-KEY
 * string with a regex, so every function here that reads a key string ends with
 * this match on a harmless string. Otherwise a used key would stay in memory.
 */
const forgetLastMatch = () => void /-/.test("-");

async function scrubbed<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } finally {
    forgetLastMatch();
  }
}

/** A new post-quantum age key pair (ML-KEM-768 + X25519). */
export async function newKeyPair(): Promise<KeyPair> {
  const identity = await age.generateHybridIdentity();
  return { identity, recipient: await publicKeyOf(identity) };
}

/**
 * The passkey key whose seed is exactly these 32 bytes (a PRF output). The
 * same bytes as an X25519 key open envelopes made before the PQ upgrade.
 */
export async function keyPairFromSecret(secret: Uint8Array): Promise<PasskeyKey> {
  if (secret.length !== 32) throw Error("A private key is 32 bytes");
  const words = bech32.toWords(secret);
  const identity = bech32.encode(PQ_PREFIX, words, false).toUpperCase();
  const classicIdentity = bech32.encode(CLASSIC_PREFIX, words, false).toUpperCase();
  return { identity, classicIdentity, recipient: await publicKeyOf(identity) };
}

export const publicKeyOf = (identity: string) => scrubbed(age.identityToRecipient(identity));

/** True for an old X25519 private key (a box from before the PQ upgrade). */
export const isClassic = (identity: string) => identity.startsWith(`${CLASSIC_PREFIX}1`);
export const isPostQuantumKey = (identity: string) => identity.startsWith(`${PQ_PREFIX}1`);

/** The 32 bytes inside an AGE-SECRET-KEY-PQ-1... (or old AGE-SECRET-KEY-1...) string. */
function secretOf(identity: string): Uint8Array {
  const { prefix, words } = bech32.decode(identity.toLowerCase() as `${string}1${string}`, false);
  if (prefix !== PQ_PREFIX.toLowerCase() && prefix !== CLASSIC_PREFIX.toLowerCase()) throw Error("Not an age identity");
  return bech32.fromWords(words);
}

/**
 * The box's access key: HMAC-SHA-256(box private key, "secretbox access key v1").
 * Only someone with the box private key can make it. The server stores its
 * SHA-256 hash and asks for it on every member request. HMAC-SHA-256 with a
 * 256-bit key is already safe against quantum computers.
 * The text is frozen: it keeps the app's old name (Secretbox), and every
 * existing box's access hash depends on it.
 * importKey copies `secret` before it returns, so the caller can zero it at once.
 */
async function accessKeyOf(secret: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", secret as Uint8Array<ArrayBuffer>, { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("secretbox access key v1"));
  return toB64url(new Uint8Array(mac));
}

/** The access key of any box key, also an old one (needed once, to upgrade the box). */
export const accessKeyFor = (identity: string) =>
  scrubbed((async () => {
    const secret = secretOf(identity);
    try {
      return await accessKeyOf(secret);
    } finally {
      secret.fill(0);
    }
  })());

/**
 * Turns a box private key into what an open box keeps: an unlock function, the
 * public key and the access key. The key lives only in a Decrypter inside this
 * closure, so no reference the page can follow leads to it. While the box is
 * open, a script can call unlock.
 *
 * Weaker than before the PQ upgrade, when this was a non-extractable WebCrypto
 * X25519 key: WebCrypto has no ML-KEM in most browsers, so the key is bytes that
 * pure JavaScript (noble) works on. A script that runs in the page (an
 * extension, a pasted console command) can patch built-ins such as
 * Uint8Array.prototype.subarray before an unlock and catch the key. Auto-lock
 * and the rest of docs/08-security.md flaw 13 still apply.
 * The caller must drop its copy of `identity`.
 */
export const holdBoxKey = (identity: string) => scrubbed(hold(identity));

async function hold(identity: string): Promise<HeldBoxKey> {
  if (!isPostQuantumKey(identity)) throw Error("Not a post-quantum box key");
  const access = await accessKeyFor(identity);
  const publicKey = await age.identityToRecipient(identity);
  const d = new age.Decrypter();
  d.addIdentity(identity);
  const unlock = ((file: Uint8Array, as?: "text") =>
    as === "text" ? scrubbed(d.decrypt(file, "text")) : scrubbed(d.decrypt(file))) as HeldBoxKey["unlock"];
  return { unlock, publicKey, access };
}

/** Lock data to a public age1pq1... key. Needs no passkey. */
export async function lockTo(recipient: string, data: string | Uint8Array): Promise<Uint8Array> {
  if (!recipient.startsWith("age1pq1")) throw Error("Vault Box locks data only to post-quantum keys (age1pq1...)");
  const e = new age.Encrypter();
  e.addRecipient(recipient);
  return e.encrypt(data);
}

/** Unlock an age file with any of the given private key strings. */
export function unlockBytes(identities: string[], file: Uint8Array): Promise<Uint8Array> {
  return scrubbed((async () => {
    const d = new age.Decrypter();
    for (const id of identities) d.addIdentity(id);
    return d.decrypt(file);
  })());
}

export function unlockText(identities: string[], file: Uint8Array): Promise<string> {
  return scrubbed((async () => {
    const d = new age.Decrypter();
    for (const id of identities) d.addIdentity(id);
    return d.decrypt(file, "text");
  })());
}

// --- Encoding helpers ---------------------------------------------------------

/** 16 random bytes, base64url. Used for box IDs. */
export const randomId = () => toB64url(crypto.getRandomValues(new Uint8Array(16)));

export function toB64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromB64(s: string): Uint8Array {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

export const toB64url = (bytes: Uint8Array) => toB64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function fromB64url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  return fromB64(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
}
