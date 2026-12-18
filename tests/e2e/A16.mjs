import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { readFile, truncate, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";

const png = {
  name: "map.png", mimeType: "image/png",
  buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4z/AfAAQAAf93FxdGAAAAAElFTkSuQmCC", "base64"),
};
const pdf = {
  name: "jobs.pdf", mimeType: "application/pdf",
  buffer: Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources <<>> >>\nendobj\nxref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \ntrailer\n<< /Root 1 0 R /Size 4 >>\nstartxref\n202\n%%EOF\n'),
};
const links = [
  { label: "Design", url: "https://jobs.example.test/design" },
  { label: "Engineering", url: "https://jobs.example.test/engineering" },
];

export default function ({ open, login, navigate, connect, click, pick, call, webhook, event, deliveries, eventually, environment, secret, start, stop, base }) {
  const save = async draft => (await call("manage_flow", {
    action: "save", requestId: randomUUID(), accountId: draft.accountId, name: "Careers", draft,
  })).flows[0];
  const publish = ({ accountId, id, revision }) => call("manage_flow", { action: "publish", accountId, id, revision });

  async function sequence(t, accountId) {
    const draft = await call("preview_flow", { accountId, sample: "conversation" });
    draft.scope = { type: "media", mediaId: "10177" };
    draft.nodes.splice(2, 1,
      { id: "map", type: "message", text: "Our office" },
      { id: "guide", type: "message", text: "Open roles" },
      { id: "jobs", type: "message", text: "Apply", links });
    draft.edges[1].to = "map";
    draft.edges.push({ from: "map", exit: "next", to: "guide" }, { from: "guide", exit: "next", to: "jobs" });
    await save(draft);
    const page = await open(t);
    await login(page);
    await navigate(page, "Automations");
    await click(page, "Edit Careers");
    await click(page, "Guided");
    for (const [step, file] of [["map", png], ["guide", pdf]]) {
      await page.getByLabel(step + " upload", { exact: true }).setInputFiles(file);
      await page.getByText(step + " · Uploaded").waitFor();
    }
    await pick(page, "jobs format", "Cards");
    await click(page, "Visual");
    await page.getByRole("region", { name: "Visual editor" }).waitFor();
    await click(page, "Save draft");
    await page.getByText("Saved · revision 2").waitFor();
    return (await call("manage_flow", { accountId, action: "list" })).flows[0];
  }

  async function respond(profile) {
    assert.ok((await webhook(event(profile, { id: "9016" }))).ok);
    const [opener] = await eventually(async () => {
      const sent = await call("list_posts", { accountId: profile.id, status: "published" });
      return sent.length && sent;
    });
    assert.equal(deliveries().filter(d => d.recipient).length, 1);
    const reply = JSON.stringify({ object: "instagram", entry: [{ id: profile.externalId, messaging: [{
      sender: { id: "44" }, recipient: { id: profile.externalId }, timestamp: Date.now(),
      postback: { mid: "qualified", payload: "flow:" + opener.id },
    }] }] });
    await Promise.all([webhook(reply), webhook(reply)]);
    return reply;
  }

  test("A16 ordered preview and simulated image, PDF and two cards wait for a qualifying reply", async t => {
    const profile = await connect("instagram");
    const accountId = profile.id;
    const saved = await sequence(t, accountId);
    const preview = await call("preview_flow", {
      accountId, flow: saved.draft, scenario: { mediaId: "10177", comment: "jobs", events: [{ type: "reply" }] },
    });
    assert.deepEqual(preview.steps.filter(s => s.type === "dm").slice(1).map(s => s.text), [
      "[Image] Our office", "[PDF] Open roles",
      "[Carousel] Apply\nDesign: https://jobs.example.test/design\nEngineering: https://jobs.example.test/engineering",
    ]);
    await publish(saved);
    await respond(profile);
    await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 4);
    const messages = deliveries().filter(d => d.recipient?.id === "44").map(d => d.message);
    for (const card of messages[2].cards) {
      if (!card.url.startsWith(base + "/c/")) continue;
      const redirect = await fetch(card.url, { redirect: "manual" });
      assert.equal(redirect.status, 302);
      card.url = redirect.headers.get("location");
    }
    assert.deepEqual(messages, [
      { text: "Our office", attachment: { type: "image", bytes: png.buffer.length } },
      { text: "Open roles", attachment: { type: "pdf", bytes: pdf.buffer.length } },
      { text: "Apply", cards: links },
    ]);
  });

  test("A16 expired, oversized, unsupported and foreign uploads identify the blocked step", async t => {
    const profile = await connect("instagram");
    const other = await connect("instagram", { token: secret() + "-202", externalId: "202" });
    const saved = await sequence(t, profile.id);
    const { id, revision, accountId, draft } = saved;
    const guide = draft.nodes.find(n => n.id === "guide");
    const file = join(environment.MEDIA_DIR, "flows", accountId, guide.rich.assetId);
    const old = new Date(Date.now() - 31 * 86400000);
    await utimes(file, old, old);
    await assert.rejects(publish(saved), /guide.*expired/i);
    await truncate(file, 9 * 1024 * 1024);
    await assert.rejects(publish(saved), /guide.*8 MiB/i);
    await writeFile(file, "An executable disguised as a PDF");
    await assert.rejects(publish(saved), /guide.*valid media/i);
    await assert.rejects(save({ ...draft, accountId: other.id }), /map.*profile/i);
    const { flows: [copy] } = await call("manage_flow", {
      action: "copy", id, revision, accountId, destinationId: other.id, name: "New city", requestId: randomUUID(),
    });
    assert.doesNotMatch(JSON.stringify(copy), /assetId|jobs\.example/);
    assert.equal(copy.enabled, false);
    await assert.rejects(publish(copy), /review/i);
    assert.equal(deliveries().filter(d => d.recipient).length, 0);
  });

  test("A16 rejected PDF stops the carousel and restart never repeats the image", async t => {
    const profile = await connect("instagram");
    await publish(await sequence(t, profile.id));
    await stop();
    await start({ SIMULATE_PDF_REJECTION: "1" });
    const reply = await respond(profile);
    const failed = await eventually(async () =>
      (await call("list_posts", { accountId: profile.id, status: "failed" }))[0]);
    assert.equal(failed.body, "[PDF] Open roles");
    await stop();
    await start();
    await webhook(reply);
    assert.equal((await call("list_posts", { accountId: profile.id })).length, 3);
    assert.deepEqual(deliveries().filter(d => d.recipient?.id).map(d => d.message.text), ["Our office", "Open roles"]);
  });

  test("A16 reuse private audio and video in the visual and guided editors without public URLs", async t => {
    const profile = await connect("instagram");
    const accountId = profile.id;
    const page = await open(t);
    const library = base + "/api/flow-media?accountId=" + accountId;
    assert.equal((await page.request.get(library)).status(), 401);
    await login(page);
    const upload = (mime, data) => page.request.post(library, {
      data, headers: { "content-type": mime, origin: base },
    });
    assert.equal((await upload("audio/wav", png.buffer)).status(), 415);
    const wav = Buffer.from("524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000", "hex");
    const mp4 = await readFile(new URL("./fixtures/red-frame.mp4", import.meta.url));
    for (const [mime, data] of [["audio/wav", wav], ["video/mp4", mp4]])
      assert.equal((await upload(mime, data)).status(), 201);
    const uploads = await (await page.request.get(library)).json();
    assert.deepEqual(uploads.map(item => item.type).sort(), ["audio", "video"]);
    assert.doesNotMatch(JSON.stringify(uploads), /https?:/);
    const draft = await call("preview_flow", { accountId, sample: "conversation" });
    draft.scope = { type: "media", mediaId: "10177" };
    draft.nodes.splice(2, 1, { type: "message", id: "offer", text: "Tour" },
      { type: "message", id: "story", text: "Our story" });
    draft.edges.push({ from: "offer", to: "story", exit: "next" });
    await save(draft);
    await navigate(page, "Automations");
    await click(page, "Edit Careers");
    await click(page, "Guided");
    await click(page, "Reuse offer upload");
    await pick(page, "offer library", /Video/);
    await click(page, "Visual");
    await page.locator("#step-story").click();
    await click(page, "Reuse story upload");
    await pick(page, "story library", /Audio/);
    await click(page, "Save draft");
    await page.getByText("Saved · revision 2").waitFor();
    const { flows: [saved] } = await call("manage_flow", { accountId, action: "list" });
    await publish(saved);
    await respond(profile);
    await eventually(async () => (await call("list_posts", { accountId, status: "published" })).length === 3);
    assert.deepEqual(deliveries().filter(d => d.recipient?.id).map(d => d.message.attachment), [
      { type: "video", bytes: mp4.length }, { type: "audio", bytes: wav.length },
    ]);
  });

  test("A16 only the signed-in owner previews actual image bytes and downloads the PDF", async t => {
    const profile = await connect("instagram");
    const { draft } = await sequence(t, profile.id);
    const other = await connect("instagram", { token: secret() + "-202", externalId: "202" });
    const page = await open(t);
    const read = account => page.request.get(base + "/api/flow-media?accountId=" + account.id, {
      headers: { "x-postdock-asset": draft.nodes[2].rich.assetId },
    });
    assert.equal((await read(profile)).status(), 401);
    await login(page);
    await navigate(page, "Automations");
    await click(page, "Edit Careers");
    await click(page, "Guided");
    await click(page, "Preview map");
    const image = page.getByRole("img", { name: "Our office" });
    await image.waitFor();
    assert.match(await image.getAttribute("src"), /^blob:/);
    await eventually(() => image.evaluate(el => el.naturalWidth === 1));
    await click(page, "Preview guide");
    const download = page.getByRole("link", { name: "Download PDF" });
    assert.equal(await download.getAttribute("download"), "guide.pdf");
    assert.equal(await page.locator("object, embed, iframe").count(), 0);
    assert.equal((await read(other)).status(), 404);
    const response = await read(profile);
    assert.match(response.headers()["cache-control"], /private, no-store/);
    assert.equal(response.headers()["x-content-type-options"], "nosniff");
    assert.deepEqual(await response.body(), png.buffer);
  });

  test("A16 spoofed same-format files fail before attachment", async t => {
    const profile = await connect("instagram");
    const page = await open(t);
    await login(page);
    const library = base + "/api/flow-media?accountId=" + profile.id;
    const video = await readFile(new URL("./fixtures/red-frame.mp4", import.meta.url));
    const truncated = Buffer.concat([video.subarray(0, video.indexOf("mdat") - 4), Buffer.from("\x00\x00\x00\x09mdatx")]);
    const corrupt = [
      ["application/pdf", pdf.buffer.toString().replace("/Root 1", "/Root 99")],
      ["video/mp4", truncated],
      ["application/pdf", "%PDF-1.4\nnot a PDF\n%%EOF"],
      ["image/png", "\x89PNG\r\n\x1a\nIHDRIEND"],
      ["image/jpeg", "\xff\xd8\xffnot a real image\xff\xd9"],
      ["video/mp4", "\x00\x00\x00\x18ftypisom\x00\x00\x00\x00isommp42\x00\x00\x00\x08moov\x00\x00\x00\x09mdatx"],
      ["audio/wav", "RIFF&\x00\x00\x00WAVEfmt " + "X".repeat(26) + "data"],
    ];
    const statuses = [];
    for (const [mime, file] of corrupt) {
      const response = await page.request.post(library, {
        data: Buffer.from(file, "latin1"), headers: { "content-type": mime, origin: base },
      });
      statuses.push(response.status());
    }
    assert.deepEqual(statuses, [415, 415, 415, 415, 415, 415, 415]);
    assert.deepEqual(await (await page.request.get(library)).json(), []);
  });

  test("A16 missing validators identify the unavailable tool to the signed-in owner", async t => {
    const { id } = await connect("instagram");
    await stop();
    try {
      await start({ PATH: "/nonexistent-postdock-validators" });
      const page = await open(t);
      await login(page);
      await navigate(page, "Automations");
      await page.getByRole("heading", { name: "Conversation flows" }).waitFor();
      await click(page, "New flow");
      await click(page, "Guided");
      const video = await readFile(new URL("./fixtures/red-frame.mp4", import.meta.url));
      const result = await page.request.post(base + "/api/flow-media?accountId=" + id, {
        data: video, headers: { "content-type": "video/mp4", origin: base },
      });
      assert.equal(result.status(), 503);
      assert.match(await result.text(), /ffmpeg/i);
      await page.getByLabel("offer upload", { exact: true }).setInputFiles(pdf);
      await page.getByText(/pdfinfo.*unavailable/i).waitFor();
    } finally {
      await stop();
      await start();
    }
  });
}
