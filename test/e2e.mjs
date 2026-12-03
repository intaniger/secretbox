// End-to-end test of the whole user journey in headless Chrome.
// Each person gets their own browser profile and a virtual passkey
// authenticator with PRF support (Chrome DevTools Protocol), so real
// WebAuthn + PRF code paths run — nothing is mocked.
//
//   npm test              (builds, then runs this against server/node.ts)
//   npm run test:vercel   (same journey against the Vercel build output)
//   CHROME_PATH=/path/to/chrome npm test

import { spawn } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";
import * as age from "age-encryption";
import { bech32 } from "@scure/base";
import { PGlite } from "@electric-sql/pglite";

const PORT = 8790;
const BASE = `http://localhost:${PORT}`;
const DB = join(tmpdir(), `vault-box-e2e-${process.pid}`); // PGlite data directory

const CHROME =
  process.env.CHROME_PATH ??
  [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].find(existsSync);
if (!CHROME) throw Error("Chrome not found. Set CHROME_PATH.");

// SCREENSHOTS=1 saves phone-size screenshots to test-results/.
// SCREENSHOTS=all saves light and dark ones, at phone and desktop size.
const PHONE = { width: 390, height: 844, deviceScaleFactor: 2 };
const shot = async (p, file) => {
  if (!process.env.SCREENSHOTS) return;
  mkdirSync("test-results", { recursive: true });
  const all = process.env.SCREENSHOTS === "all";
  if (all) await p.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await p.page.screenshot({ path: `test-results/${file}`, fullPage: true });
  if (!all) return;
  const base = file.replace(/\.png$/, "");
  await p.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await p.page.screenshot({ path: `test-results/${base}-dark.png`, fullPage: true });
  await p.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  await p.page.screenshot({ path: `test-results/${base}-desktop-dark.png`, fullPage: true });
  await p.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await p.page.screenshot({ path: `test-results/${base}-desktop.png`, fullPage: true });
  await p.page.emulateMediaFeatures();
  await p.page.setViewport(PHONE);
};

let step = 0;
const log = (msg) => console.log(`  ${String(++step).padStart(2)}. ${msg}`);

// --- Server ------------------------------------------------------------------

const env = { ...process.env, PORT: String(PORT), DB_PATH: DB };
const CREATE_PROMPTS = Number(process.env.CREATE_PROMPTS ?? 1);
delete env.DATABASE_URL; // always test against a fresh local PGlite
// E2E_SERVER=test/vercel-harness.mjs runs the same journey against the Vercel build output.
let server;
async function startServer() {
  server = spawn(process.execPath, ["--no-warnings", process.env.E2E_SERVER ?? "server/node.ts"], {
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((resolve, reject) => {
    server.stdout.on("data", (d) => String(d).includes("Vault Box on") && resolve());
    server.on("exit", (code) => reject(Error(`server exited (${code})`)));
  });
}
/** Stops the server and waits, so this process can open its PGlite folder. */
async function stopServer() {
  if (server.exitCode !== null) return;
  const exited = new Promise((resolve) => server.once("exit", resolve));
  server.kill();
  await exited;
}
await startServer();

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });

// --- Helpers -------------------------------------------------------------------

/**
 * A person = a separate browser profile + their own passkey authenticator.
 * `prfAtCreate: false` acts like a device that gives the PRF output only when
 * a passkey is used, not while it is made (then making one takes 2 prompts).
 */
async function person(name, { prfAtCreate = true } = {}) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  if (!prfAtCreate) {
    await page.evaluateOnNewDocument(() => {
      const create = navigator.credentials.create.bind(navigator.credentials);
      navigator.credentials.create = async (options) => {
        const cred = await create(options);
        const results = cred.getClientExtensionResults.bind(cred);
        cred.getClientExtensionResults = () => {
          const r = results();
          return r.prf ? { ...r, prf: { enabled: r.prf.enabled } } : r;
        };
        return cred;
      };
    });
  }
  await page.setViewport(PHONE);
  const cdp = await page.createCDPSession();
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      ctap2Version: "ctap2_1",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      hasPrf: true,
      automaticPresenceSimulation: true,
    },
  });
  // Count passkey prompts (each one is a Face ID / fingerprint on a phone).
  const prompts = { created: 0, asserted: 0 };
  cdp.on("WebAuthn.credentialAdded", () => prompts.created++);
  cdp.on("WebAuthn.credentialAsserted", () => prompts.asserted++);
  page.on("dialog", (d) => d.accept());
  page.on("pageerror", (e) => console.log(`    [${name} page error] ${e.message}`));
  const p = {
    name,
    page,
    cdp,
    authenticatorId,
    prompts,
    total: () => prompts.created + prompts.asserted,
    goto: (url) => page.goto(url, { waitUntil: "networkidle0" }),
    type: async (sel, text) => {
      await page.$eval(sel, (el) => (el.value = ""));
      await page.type(sel, text);
    },
    click: (sel) => page.click(sel),
    text: (sel) => page.$eval(sel, (el) => el.textContent),
    /** Goes to a tab of the box page ("items", "people" or "integration"). */
    tab: async (name) => {
      // Clicking the tab that is already open draws the page again: don't race it.
      if (await page.$(`[data-test=tab-${name}][aria-current=page]`)) return;
      await page.click(`[data-test=tab-${name}]`);
      await page.waitForSelector(`[data-test=tab-${name}][aria-current=page]`);
    },
    /** Waits until the item list shows an item with this name (or, with gone=true, doesn't). */
    waitItem: (itemName, gone = false) =>
      page.waitForFunction(
        (n, g) => [...document.querySelectorAll("[data-test=items] .row-main")].some((e) => e.textContent === n) !== g,
        { timeout: 15000 },
        itemName,
        gone,
      ),
    /** Opens the note composer and saves a note. */
    addNote: async (title, text) => {
      await page.click("[data-test=new-note]");
      await p.type("[data-test=note-name]", title);
      await p.type("[data-test=note-text]", text);
      await page.click("[data-test=add-note]");
      await p.waitItem(title);
    },
    waitText: (text, timeout = 15000) =>
      page.waitForFunction((t) => document.body.innerText.includes(t), { timeout }, text),
    /** Clicks "Open" on the item with this name and returns its decrypted text. */
    open: async (itemName) => {
      await page.waitForSelector("[data-test=items]");
      await page.evaluate((n) => {
        const li = [...document.querySelectorAll("[data-test=items] > li")].find(
          (li) => li.querySelector(".row-main")?.textContent === n,
        );
        if (!li) throw Error(`no item ${n}`);
        li.querySelector("[data-test=open-item]").click();
      }, itemName);
      const handle = await page.waitForFunction(
        (n) => {
          const li = [...document.querySelectorAll("[data-test=items] > li")].find(
            (li) => li.querySelector(".row-main")?.textContent === n,
          );
          return li?.querySelector("[data-test=item-text]")?.textContent ?? null;
        },
        { timeout: 15000 },
        itemName,
      );
      return handle.jsonValue();
    },
    /** Opens every item with this name and returns their decrypted texts. */
    openAll: async (itemName) => {
      const count = await page.evaluate((n) => {
        const lis = [...document.querySelectorAll("[data-test=items] > li")].filter(
          (li) => li.querySelector(".row-main")?.textContent === n,
        );
        lis.forEach((li) => li.querySelector("[data-test=open-item]").click());
        return lis.length;
      }, itemName);
      const handle = await page.waitForFunction(
        (n, c) => {
          const texts = [...document.querySelectorAll("[data-test=items] > li")]
            .filter((li) => li.querySelector(".row-main")?.textContent === n)
            .map((li) => li.querySelector("[data-test=item-text]")?.textContent);
          return texts.length === c && texts.every((t) => t != null) ? texts : null;
        },
        { timeout: 15000 },
        itemName,
        count,
      );
      return handle.jsonValue();
    },
  };
  return p;
}

/**
 * Any member can invite: Share, type a name, Create link. There is no role.
 * The link is shown only in the dialog, and is gone when it closes.
 */
async function createInvite(member, name, { screenshot } = {}) {
  // Release each element handle: DevTools keeps what a handle points to in
  // memory, and here that would keep the link (and its key) alive for keysInMemory.
  await member.click("[data-test=share]");
  await (await member.page.waitForSelector("dialog[open] [data-test=invite-name]")).dispose();
  await member.type("[data-test=invite-name]", name);
  if (screenshot) await shot(member, "2-share.png");
  await member.click("[data-test=create-invite]");
  await (await member.page.waitForSelector("[data-test=invite-link]")).dispose();
  const link = await member.page.$eval("[data-test=invite-link]", (el) => el.value);
  if (screenshot) await shot(member, screenshot);
  await member.click("[data-test=share-done]");
  await member.page.waitForFunction(() => !document.querySelector("dialog"));
  return link;
}

/** Opening the invite uses up the link. The invited person types nothing. */
async function joinWith(p, link, expectedName, heading) {
  await p.goto(link);
  assert.ok(!p.page.url().includes("#"), "the one-time key should leave the address bar as soon as the page reads it");
  await p.click("[data-test=open-invite]");
  await p.waitText(heading);
  assert.equal(await p.text("[data-test=invite-as]"), `You will appear as ${expectedName} in this box.`);
  assert.equal(await p.page.$("input"), null, "the join page should have no fields to fill in");
  await shot(p, `3-join-${expectedName}.png`);
  await p.click("[data-test=accept]");
  await p.page.waitForSelector("[data-test=box-title]", { timeout: 20000 });
}

/** The text of the member row for this name. */
const memberRow = (p, name) =>
  p.page.evaluate((n) => [...document.querySelectorAll("[data-test=member]")]
    .find((li) => li.querySelector(".row-main")?.textContent.startsWith(n))?.innerText ?? null, name);

/**
 * Every whole age private key (AGE-SECRET-KEY-PQ-1 or the old AGE-SECRET-KEY-1,
 * + 58 bech32 characters) that is a string in this page's JavaScript memory,
 * after a full garbage collection. An open box keeps its key only inside a
 * closure, as bytes, and every key string must be gone once it was used.
 * (This can't see bytes in arrays: only strings.)
 */
async function keysInMemory(p) {
  const chunks = [];
  const onChunk = (e) => chunks.push(e.chunk);
  p.cdp.on("HeapProfiler.addHeapSnapshotChunk", onChunk);
  await p.cdp.send("HeapProfiler.enable");
  await p.cdp.send("HeapProfiler.collectGarbage");
  await p.cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  p.cdp.off("HeapProfiler.addHeapSnapshotChunk", onChunk);
  await p.cdp.send("HeapProfiler.disable");
  return [...new Set(chunks.join("").match(/age-secret-key-(?:pq-)?1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{58}/gi) ?? [])];
}

/**
 * Acts as if the person left the tab (another app or tab) for this long, then
 * came back: the page reads document.visibilityState and Date.now().
 */
async function leaveTab(p, ms) {
  await p.page.evaluate((away) => {
    let state = "hidden";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
    document.dispatchEvent(new Event("visibilitychange"));
    const realNow = Date.now;
    Date.now = () => realNow() + away;
    state = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    Date.now = realNow;
    delete document.visibilityState;
  }, ms);
}

/** Opens the box with a passkey from the box page (1 prompt). */
async function unlock(p) {
  await p.page.waitForSelector("[data-test=unlock]");
  await p.click("[data-test=unlock]");
  await p.page.waitForSelector("[data-test=box-title]", { timeout: 20000 });
}

// --- A box from before post-quantum keys ---------------------------------------
//
// Made the way the old app made boxes: X25519 keys everywhere. The test makes
// each person's passkey in their browser, reads its PRF output there, and
// writes the old rows straight into the database while the server is stopped.

const PRF_INPUT = "secretbox passkey key v1";
const b64url = (b) => Buffer.from(b).toString("base64url");
const classicIdentity = (bytes) => bech32.encode("AGE-SECRET-KEY-", bech32.toWords(bytes), false).toUpperCase();
const classicLock = async (recipient, data) => {
  const e = new age.Encrypter();
  e.addRecipient(recipient);
  return Buffer.from(await e.encrypt(data));
};

/** Makes a passkey for this box in the person's browser, and returns its ID and PRF output. */
async function makeOldPasskey(p, boxId, label) {
  await p.goto(BASE);
  const r = await p.page.evaluate(async (boxId, label, input) => {
    const cred = await navigator.credentials.create({
      publicKey: {
        rp: { id: location.hostname, name: "Vault Box" },
        user: { id: new TextEncoder().encode(boxId), name: label, displayName: label },
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        extensions: { prf: { eval: { first: new TextEncoder().encode(input) } } },
      },
    });
    const toHex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
    return { id: toHex(cred.rawId), prf: toHex(cred.getClientExtensionResults().prf.results.first) };
  }, boxId, label, PRF_INPUT);
  return { credentialId: b64url(Buffer.from(r.id, "hex")), secret: Buffer.from(r.prf, "hex") };
}

/** Writes an old X25519 box with these members (the first one made it), two items and an open invite. */
async function seedOldBox(boxId, members) {
  const boxKey = await age.generateX25519Identity();
  const pub = await age.identityToRecipient(boxKey);
  const secret = Buffer.from(bech32.fromWords(bech32.decode(boxKey.toLowerCase(), false).words));
  const access = createHmac("sha256", secret).update("secretbox access key v1").digest("base64url");
  const sha = (s) => createHash("sha256").update(s).digest("hex");
  const db = new PGlite(DB);
  const t = Date.now() - 86_400_000;
  await db.query(
    "INSERT INTO boxes (id, public_key, name_locked, access_hash, created_at) VALUES ($1, $2, $3, $4, $5)",
    [boxId, pub, await classicLock(pub, "Old Box"), sha(access), t],
  );
  for (const [i, m] of members.entries()) {
    const passkeyPub = await age.identityToRecipient(classicIdentity(m.secret));
    await db.query(
      "INSERT INTO members (box_id, credential_id, envelope, name_locked, created_at) VALUES ($1, $2, $3, $4, $5)",
      [boxId, m.credentialId, await classicLock(passkeyPub, boxKey),
        await classicLock(pub, JSON.stringify(i === 0 ? { name: "", invitedBy: null } : { name: m.name, invitedBy: "" })), t + i],
    );
  }
  const note = "Old secret from 2025";
  await db.query(
    "INSERT INTO items (id, box_id, label_locked, data_locked, created_at) VALUES ($1, $2, $3, $4, $5)",
    ["old-item-note-000001", boxId,
      await classicLock(pub, JSON.stringify({ name: "old.txt", type: "text/plain", size: note.length, addedBy: "" })),
      await classicLock(pub, note), t + 10],
  );
  await db.query(
    "INSERT INTO items (id, box_id, label_locked, data_locked, created_at) VALUES ($1, $2, NULL, $3, $4)",
    ["old-item-form-000002", boxId, await classicLock(pub, "Old form answer"), t + 11],
  );
  const oneTime = await age.generateX25519Identity();
  const oneTimePub = await age.identityToRecipient(oneTime);
  await db.query(
    "INSERT INTO invites (id, box_id, invite_file, name_locked, expires_at) VALUES ($1, $2, $3, $4, $5)",
    ["old-invite-00000001", boxId, await classicLock(oneTimePub, JSON.stringify({ boxKey, name: "Old", invitedBy: "" })),
      await classicLock(pub, JSON.stringify({ name: "Old", invitedBy: "" })), Date.now() + 86_400_000],
  );
  await db.close();
  return { inviteLink: `${BASE}/join/old-invite-00000001#${oneTime}` };
}

/** The recipient types in an age file's header (as the server reads them). */
function stanzaTypes(file) {
  const head = Buffer.from(file).toString("latin1");
  const end = head.indexOf("\n--- ");
  return head.slice(0, end).split("\n").filter((l) => l.startsWith("-> ")).map((l) => l.slice(3).split(" ")[0]);
}

// --- The journey -----------------------------------------------------------------

let failed = false;
try {
  console.log("\nVault Box end-to-end test\n");

  // --- Upgrade: a box made before post-quantum keys
  const oldBoxId = "old-box-from-2025-x25519";
  const ann = await person("Ann");
  const ben = await person("Ben");
  const annKey = await makeOldPasskey(ann, oldBoxId, "Old Box");
  const benKey = await makeOldPasskey(ben, oldBoxId, "Old Box – Ben");
  await fetch(`${BASE}/api/boxes/${oldBoxId}/envelopes/x`); // the Vercel function makes the tables on its first request
  await stopServer();
  const oldBox = await seedOldBox(oldBoxId, [annKey, { ...benKey, name: "Ben" }]);
  await startServer();
  log("Setup: an old box with X25519 keys, 2 members, 2 items and an open invite");

  await ben.goto(oldBox.inviteLink);
  await ben.page.waitForSelector("[data-test=invite-old]");
  assert.equal(await ben.page.$("[data-test=open-invite]"), null, "an old link must not be opened (or used up)");
  log("An invite link from before the upgrade says it is out of date, and isn't used up");

  await ann.goto(BASE);
  const annBefore = ann.total();
  await ann.click("[data-test=open-box]");
  await ann.page.waitForSelector("[data-test=box-title]", { timeout: 30000 });
  assert.equal(await ann.text("[data-test=box-title]"), "Old Box");
  assert.equal(ann.total() - annBefore, 1, "the upgrade needs no extra passkey prompt");
  await ann.waitText("now uses post-quantum encryption");
  assert.match(await ann.text("#notice"), /Ben needs a new link/);
  assert.equal(await ann.open("old.txt"), "Old secret from 2025");
  assert.equal(await ann.open("From another app"), "Old form answer");
  await ann.tab("people");
  assert.equal(await ann.page.$$eval("[data-test=member]", (els) => els.length), 1, "the other members were removed");
  assert.equal(await ann.page.$("[data-test=invites]"), null, "open invites were deleted: they hold the old key");
  await ann.tab("integration");
  assert.match(await ann.text("[data-test=box-recipient]"), /^age1pq1/);
  await shot(ann, "7-upgraded.png");
  assert.deepEqual(await keysInMemory(ann), [], "the old box key string must be gone after the upgrade");
  log("Ann opens it (1 prompt): it is upgraded to post-quantum keys, items still open, Ben must be invited again");

  await ben.goto(BASE);
  await ben.click("[data-test=open-box]");
  await ben.waitText("can't open this box anymore");
  log("Ben's old passkey no longer opens the upgraded box");

  const tiger = await person("Tiger");
  await tiger.goto(BASE);
  await shot(tiger, "1-start.png");
  assert.equal(await tiger.page.$("[data-test=nickname]"), null, "making a box asks for no name");
  await tiger.type("[data-test=box-name]", "Finance 2026");
  await tiger.click("[data-test=create-box]");
  await tiger.page.waitForSelector("[data-test=box-title]", { timeout: 20000 });
  assert.match(await tiger.text("[data-test=box-title]"), /Finance 2026/);
  // Chrome's virtual authenticator gives the PRF output while it makes the
  // passkey, so making one is a single prompt. Other devices may need 2.
  const MAKE = tiger.total();
  assert.equal(MAKE, CREATE_PROMPTS, `creating a box should take ${CREATE_PROMPTS} passkey prompt(s)`);
  log(`Tiger creates a box: no account, no name, one new passkey (${MAKE} prompt)`);
  const boxId = new URL(tiger.page.url()).pathname.split("/").pop();

  await tiger.addNote("note.txt", "Salary sheet: Nok 50k");
  assert.equal(tiger.total(), MAKE, "adding data should need no passkey prompt");
  log("Tiger adds a note (0 prompts, locked in the browser)");

  // Upload: choosing a file uploads it at once. Then open it and delete it.
  const uploadDir = join(tmpdir(), `vault-box-e2e-upload-${process.pid}`);
  mkdirSync(uploadDir, { recursive: true });
  writeFileSync(join(uploadDir, "contract.txt"), "Uploaded file body");
  await (await tiger.page.$("[data-test=file-input]")).uploadFile(join(uploadDir, "contract.txt"));
  await tiger.waitItem("contract.txt");
  assert.equal(await tiger.open("contract.txt"), "Uploaded file body");
  // Download makes a short-lived link to the unlocked bytes and saves the file.
  const downloadDir = join(tmpdir(), `vault-box-e2e-download-${process.pid}`);
  mkdirSync(downloadDir, { recursive: true });
  await tiger.cdp.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir });
  await tiger.page.evaluate(() =>
    [...document.querySelectorAll("[data-test=items] > li")]
      .find((li) => li.querySelector(".row-main")?.textContent === "contract.txt")
      .querySelector("[data-test=download]")
      .click(),
  );
  const saved = join(downloadDir, "contract.txt");
  for (let i = 0; i < 50 && !existsSync(saved); i++) await new Promise((r) => setTimeout(r, 200));
  assert.equal(readFileSync(saved, "utf8"), "Uploaded file body", "Download should save the unlocked file");
  rmSync(downloadDir, { recursive: true, force: true });
  await shot(tiger, "2-items.png");
  await tiger.page.evaluate(() =>
    [...document.querySelectorAll("[data-test=items] > li")]
      .find((li) => li.querySelector(".row-main")?.textContent === "contract.txt")
      .querySelector("[data-test=delete-item]")
      .click(),
  );
  await tiger.waitItem("contract.txt", true);
  rmSync(uploadDir, { recursive: true, force: true });
  assert.equal(tiger.total(), MAKE, "an open box opens and deletes items with no passkey prompt");
  log("Tiger uploads a file, opens it, downloads it and deletes it (0 prompts)");

  const nokLink = await createInvite(tiger, "Nok", { screenshot: "2-invite.png" });
  const spareLink = await createInvite(tiger, "Spare");
  assert.match(nokLink, new RegExp(`^${BASE}/join/[\\w-]+#AGE-SECRET-KEY-PQ-1[0-9A-Z]+$`));
  assert.equal(tiger.total(), MAKE + 2, "each invite should ask for the passkey once: the link holds the box key");
  log("Tiger makes 2 invite links with Share, typing only a name (1 prompt each; one-time key after #)");

  await createInvite(tiger, "Temp");
  assert.equal(await tiger.page.$("[data-test=invite-link]"), null, "a link must not stay on screen after the dialog closes");
  assert.deepEqual(await keysInMemory(tiger), [], "no private key string may stay in memory after making invites");
  await tiger.tab("people");
  await tiger.click("[data-test=cancel-Temp]");
  await tiger.page.waitForFunction(() => !document.querySelector("[data-test=cancel-Temp]"));
  log("Tiger closes the dialog (the link and every key string leave memory) and cancels that invite on People");

  // A link preview bot fetches the page: that is a GET, and only a POST uses the invite.
  const preview = await fetch(nokLink.split("#")[0]);
  assert.equal(preview.status, 200);
  log("A link preview (GET) does not use up the invite");

  const nok = await person("Nok");
  // Tiger typed no name, so the page doesn't name him. Nok knows who sent the link.
  await joinWith(nok, nokLink, "Nok", "You're invited to “Finance 2026”");
  assert.equal(nok.total(), MAKE, "joining should take the same prompts as making a box");
  assert.ok(!nok.page.url().includes("#"), "the one-time key should be removed from the URL");
  assert.equal(await nok.open("note.txt"), "Salary sheet: Nok 50k");
  assert.deepEqual(await keysInMemory(nok), [], "after joining, neither the box key nor the one-time key may stay as a string");
  await nok.tab("people");
  assert.match(await memberRow(nok, "Nok"), /Invited by the box creator/);
  assert.match(await memberRow(nok, "Box creator"), /Made this box/);
  await shot(nok, "4-member-box.png");
  log("Nok opens the invite and joins without typing anything; she sees Tiger as the box creator");

  // An opened invite holds the box key, so the tab keeps it only in memory.
  const pimLink = await createInvite(tiger, "Pim");
  const pim = await person("Pim");
  await pim.goto(pimLink);
  await pim.click("[data-test=open-invite]");
  await pim.waitText("You're invited to “Finance 2026”");
  await pim.page.reload({ waitUntil: "networkidle0" }); // the page asks first; the test says yes
  await pim.page.waitForSelector("[data-test=invite-needs-link]");
  assert.equal(await pim.page.evaluate(() => sessionStorage.length), 0, "the tab must store nothing from the invite");
  log("Pim opens an invite and reloads: the tab stored nothing, so nobody can open it there again");

  const mallory = await person("Mallory");
  await mallory.goto(nokLink);
  await mallory.click("[data-test=open-invite]");
  await mallory.waitText("already used");
  await shot(mallory, "5-link-used.png");
  log("Mallory opens Nok's link again: 'already used' (the server deleted it)");

  // No roles: Nok can add data and invite people herself.
  await nok.tab("items");
  await nok.addNote("nok.txt", "Added by Nok");
  const promptsBeforeInvite = nok.total();
  const beeLink = await createInvite(nok, "Bee");
  assert.equal(nok.total() - promptsBeforeInvite, 1, "inviting asks for the passkey once, also when the box is open");
  log("Nok adds a note and invites Bee herself (no roles)");

  const bee = await person("Bee", { prfAtCreate: false });
  await joinWith(bee, beeLink, "Bee", "Nok invited you to “Finance 2026”");
  assert.equal(bee.total(), 2, "without PRF at creation, joining takes 2 prompts");
  await bee.tab("people");
  assert.match(await memberRow(bee, "Bee"), /Invited by Nok/);
  await bee.tab("items");
  assert.equal(await bee.open("nok.txt"), "Added by Nok");
  log("Bee joins with Nok's link (2 prompts on her device) and shows as 'invited by Nok'");

  // --- Outside system adds data with only the public key + an add key
  await tiger.page.reload({ waitUntil: "networkidle0" });
  await unlock(tiger);
  await tiger.tab("integration");
  await tiger.click("[data-test=create-token]");
  await tiger.page.waitForSelector("[data-test=token]");
  await shot(tiger, "2-connect.png");
  const addKey = (await tiger.text("[data-test=token]")).trim();
  const recipient = (await tiger.text("[data-test=box-recipient]")).trim();
  assert.match(recipient, /^age1pq1[0-9a-z]{1900,}$/, "a box's public key is post-quantum");
  const ingest = (body, key = addKey) =>
    fetch(`${BASE}/api/ingest/${boxId}`, { method: "POST", headers: { authorization: `Bearer ${key}` }, body });
  const e = new age.Encrypter();
  e.addRecipient(recipient);
  assert.equal((await ingest(await e.encrypt("Form answer #1"))).status, 200);
  const e2 = new age.Encrypter();
  e2.addRecipient(recipient);
  assert.equal((await ingest(age.armor.encode(await e2.encrypt("Armored answer")))).status, 200);
  assert.equal((await ingest("not encrypted")).status, 400, "plaintext must be rejected");
  const classicKey = await age.identityToRecipient(await age.generateX25519Identity());
  const e3 = new age.Encrypter();
  e3.addRecipient(classicKey);
  assert.equal((await ingest(await e3.encrypt("classic"))).status, 400, "a file locked to an X25519 key must be rejected");
  const e4 = new age.Encrypter();
  e4.addRecipient(recipient);
  e4.addRecipient(classicKey);
  assert.equal((await ingest(await e4.encrypt("mixed"))).status, 400, "an extra X25519 recipient must be rejected too");
  assert.equal((await ingest("x", "vlt_nope")).status, 401, "a wrong add key must be rejected");
  const read = await fetch(`${BASE}/api/boxes/${boxId}`, { headers: { authorization: `Bearer ${addKey}` } });
  assert.equal(read.status, 401, "the add key must not open the box");
  log("An outside system adds 2 files with the PQ public key + add key; X25519 files and the box stay closed to it");

  // --- Nok comes back later: a reload clears keys from memory, so she opens the box once.
  await nok.page.reload({ waitUntil: "networkidle0" });
  await nok.page.waitForSelector("[data-test=unlock]");
  assert.equal(await nok.page.$("[data-test=items]"), null, "a locked box shows nothing");
  assert.equal(await nok.page.$("[data-test=lock]"), null, "a locked box has no Lock button");
  await shot(nok, "4-locked.png");
  const before = nok.total();
  await unlock(nok);
  await nok.tab("items");
  assert.deepEqual((await nok.openAll("From another app")).sort(), ["Armored answer", "Form answer #1"]);
  assert.equal(nok.total() - before, 1, "opening a box should take exactly 1 passkey prompt");
  log("Nok returns, opens the box once (1 prompt), reads the form answers");

  // --- Cancel an invite: its row and invite file are deleted.
  await tiger.page.reload({ waitUntil: "networkidle0" });
  await unlock(tiger);
  await tiger.tab("people");
  assert.match(await memberRow(tiger, "You"), /Made this box/);
  assert.match(await memberRow(tiger, "Nok"), /Invited by you/);
  await shot(tiger, "6-people.png");
  await tiger.click("[data-test=cancel-Spare]");
  await tiger.page.waitForFunction(() => !document.querySelector("[data-test=cancel-Spare]"));
  await mallory.goto(spareLink);
  await mallory.click("[data-test=open-invite]");
  await mallory.waitText("was canceled");
  log("Tiger cancels the spare invite; its link stops working");

  // --- Remove Nok: her envelope is deleted, so her passkey stops opening the box.
  await tiger.click("[data-test=remove-Nok]");
  await tiger.waitText("Nok was removed");
  await nok.page.reload({ waitUntil: "networkidle0" });
  await nok.click("[data-test=unlock]");
  await nok.waitText("can't open this box anymore");
  log("Tiger removes Nok; Nok's passkey no longer opens the box");

  await tiger.tab("items");
  await tiger.addNote("after.txt", "Written after Nok left");
  await bee.page.reload({ waitUntil: "networkidle0" });
  await unlock(bee);
  assert.equal(await bee.open("note.txt"), "Salary sheet: Nok 50k");
  assert.equal(await bee.open("after.txt"), "Written after Nok left");
  log("Bee still reads old and new data, with nothing to do");

  // --- Bee leaves the tab for 3 minutes: the box locks itself and forgets its key.
  await leaveTab(bee, 3 * 60_000);
  await bee.page.waitForSelector("[data-test=unlock]");
  await bee.waitText("Locked because you left this tab");
  assert.equal(await bee.page.$("[data-test=items]"), null, "a locked box shows nothing");
  const beforeAway = bee.total();
  await unlock(bee);
  assert.equal(bee.total() - beforeAway, 1, "after the auto-lock, opening the box takes 1 prompt: the key was gone");
  log("Bee leaves the tab for 3 minutes: the box locks itself, and opens again with 1 prompt");

  // --- The start page leads back to the box that is open in this tab
  await bee.click(".brand");
  await bee.page.waitForSelector("a.continue");
  await shot(bee, "1-home-open.png");
  assert.match(await bee.text("a.continue"), /Finance 2026/);
  await bee.click("a.continue");
  await bee.page.waitForSelector("[data-test=box-title]");
  log("From the start page, Bee goes back to the box that is open in this tab");

  // --- Lock, then open again from the start page
  await bee.click("[data-test=lock]");
  await bee.page.waitForSelector("[data-test=open-box]");
  await shot(bee, "1-home.png");
  const beforeOpen = bee.total();
  await bee.click("[data-test=open-box]");
  await bee.waitText("Finance 2026");
  assert.equal(bee.total() - beforeOpen, 1);
  log("Bee locks the box and opens it again from the start page (1 prompt)");

  // --- A second box gets a second passkey. The passkey picked names the box.
  assert.match(await tiger.text("#notice"), /after\.txt/);
  await tiger.click("[data-test=lock]");
  await tiger.page.waitForSelector("[data-test=box-name]");
  assert.equal(await tiger.text("#notice"), "", "Lock must clear the notice: it can name an item");
  await tiger.type("[data-test=box-name]", "HR 2027");
  await tiger.click("[data-test=create-box]");
  await tiger.waitText("HR 2027");
  const boxId2 = new URL(tiger.page.url()).pathname.split("/").pop();
  const creds = (await tiger.cdp.send("WebAuthn.getCredentials", { authenticatorId: tiger.authenticatorId })).credentials;
  const handles = creds.map((c) => Buffer.from(c.userHandle, "base64").toString());
  assert.deepEqual(handles.sort(), [boxId, boxId2].sort(), "one passkey per box; its user ID is the box ID");
  log("Tiger makes a second box: a second passkey, whose user ID is the new box ID");

  // On a phone Tiger picks from a list ("Finance 2026", "HR 2027").
  // The virtual authenticator picks one by itself; the app opens that passkey's box.
  await tiger.click("[data-test=lock]");
  await tiger.page.waitForSelector("[data-test=open-box]");
  await tiger.click("[data-test=open-box]");
  await tiger.page.waitForSelector("[data-test=box-title]", { timeout: 20000 });
  const opened = new URL(tiger.page.url()).pathname.split("/").pop();
  const title = await tiger.text("[data-test=box-title]");
  assert.equal(title, opened === boxId ? "Finance 2026" : "HR 2027");
  assert.ok([boxId, boxId2].includes(opened));
  log(`Tiger opens "with passkey" from the start page: the passkey picked opens its box (${title})`);

  // --- What the server stored
  // Make PGlite flush to disk, then scan every data file.
  await fetch(`${BASE}/api/boxes/${boxId}/envelopes/x`);
  const files = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
  const raw = Buffer.concat(files(DB).map((f) => readFileSync(f))).toString("latin1");
  for (const secret of [
    "Salary sheet", "Form answer", "Armored answer", "after Nok left", "Old secret", // data
    "AGE-SECRET-KEY-PQ-1", "AGE-SECRET-KEY-1", // private keys
    "Finance 2026", "HR 2027", "note.txt", "Spare", addKey, // names, labels and the add key
  ]) {
    assert.ok(!raw.includes(secret), `server storage contains "${secret}"`);
  }
  assert.ok(raw.includes("age-encryption.org/v1"), "server storage should contain age files");
  log("The database holds no plaintext, no names and no private keys");

  // --- Every age file the server keeps is locked with ML-KEM-768 + X25519 only.
  await stopServer();
  const db = new PGlite(DB);
  const cols = {
    boxes: ["name_locked", "old_key_locked"],
    members: ["envelope", "name_locked"],
    items: ["label_locked", "data_locked"],
    invites: ["invite_file", "name_locked"],
  };
  let checked = 0;
  for (const [table, names] of Object.entries(cols)) {
    for (const row of (await db.query(`SELECT ${names.join(", ")} FROM ${table}`)).rows) {
      for (const col of names) {
        if (row[col] === null) continue;
        assert.deepEqual([...new Set(stanzaTypes(row[col]))], ["mlkem768x25519"], `${table}.${col} has a non-PQ stanza`);
        checked++;
      }
    }
  }
  const boxes = (await db.query("SELECT public_key, old_key_locked FROM boxes")).rows;
  assert.ok(boxes.every((b) => b.public_key.startsWith("age1pq1")), "every box has a PQ public key");
  assert.ok(boxes.every((b) => b.old_key_locked === null), "the upgrade finished: no old key is kept");
  await db.close();
  log(`All ${checked} age files in the database are locked with mlkem768x25519 only; every public key is age1pq1`);

  console.log("\n  All checks passed.\n");
} catch (err) {
  failed = true;
  console.error("\n  FAILED:", err);
} finally {
  await browser.close();
  server?.kill();
  rmSync(DB, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}
