import { before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

let postShareLinks, initPostShare, getPostImages;
before(async () => {
  await mkdir(".test-build", { recursive: true });
  for (const [name, source] of [
    ["post-share-links", "../astro/src/lib/postShare.ts"],
    ["post-share-ui", "../astro/src/scripts/post-share.ts"],
    ["post-share-images", "../astro/src/lib/blog.ts"],
  ]) {
    await build({ entryPoints: [source], outfile: `.test-build/${name}.mjs`, bundle: true, format: "esm", platform: "node", packages: "external" });
  }
  ({ postShareLinks } = await import("../.test-build/post-share-links.mjs"));
  ({ initPostShare } = await import("../.test-build/post-share-ui.mjs"));
  ({ getPostImages } = await import("../.test-build/post-share-images.mjs"));
});

test("a leading YouTube embed supplies the cover unless the author selected another image", async () => {
  const { markdownYoutube } = await import("../../astro/markdown-youtube.mjs");
  const astroRequire = createRequire(new URL("../../astro/package.json", import.meta.url));
  const { createMarkdownProcessor } = await import(astroRequire.resolve("@astrojs/markdown-remark"));
  const processor = await createMarkdownProcessor({ remarkPlugins: [markdownYoutube] });
  async function images(body, fields = {}) {
    return getPostImages({ body, data: { title: "Test", ...fields }, rendered: { html: (await processor.render(body)).code } });
  }
  const video = "https://youtu.be/abcd_ef-123?t=90";
  const photo = "![Photo](/assets/img/picture.jpg)";
  for (const source of [video, `<p data-youtube="true" data-width="500">${video}</p>`]) {
    const result = await images(`${source}\n\n${photo}`);
    assert.equal(result.thumbnail, "/assets/img/share/youtube-abcd_ef-123.jpg");
    assert.equal(result.previewImages[0], result.thumbnail);
    assert.equal(result.shareImage, result.thumbnail);
  }
  assert.equal((await images(`${photo}\n\n${video}`)).shareImage, "/assets/img/picture.jpg");
  for (const fields of [{ thumbnail: "cover.jpg" }, { cover: "cover.jpg" }, { gallery: ["cover.jpg"] }]) {
    assert.equal((await images(video, fields)).youtubeId, "abcd_ef-123");
    assert.equal((await images(`${video}\n\n![Cover](/assets/img/posts/cover.jpg)`, fields)).shareImage, "/assets/img/posts/cover.jpg");
  }
  const linked = "[Another video](https://www.youtube.com/watch?v=xyz_123-456)";
  const selected = { thumbnail: "https://youtu.be/xyz_123-456" };
  const manual = await images(`${photo}\n\n${video}\n\n${linked}`, { ...selected, gallery: ["gallery.jpg"] });
  assert.equal(manual.youtubeId, "xyz_123-456");
  assert.equal(manual.shareImage, "/assets/img/share/youtube-xyz_123-456.jpg");
  assert.deepEqual(manual.previewImages, [manual.shareImage, "/assets/img/picture.jpg"]);
  assert.equal((await images(photo, selected)).thumbnail, "/assets/img/picture.jpg");
  assert.equal((await images(`\`${photo}\`\n\n\`${linked}\``, selected)).thumbnail, undefined);
  const linkOnly = await images(linked, selected);
  assert.equal(linkOnly.thumbnail, manual.shareImage);
  assert.equal(linkOnly.hasVideo, false);
  assert.equal((await images(linked)).youtubeId, undefined);
  assert.equal((await images(`[link](${video})\n\n    ${video}`)).hasVideo, false);
});

test("share destinations preserve Korean titles and canonical locale paths without tracking queries or fragments", () => {
  const title = "개발 기록 & C++ / 한 줄\n다음 줄";
  const input = "https://9lunana.github.io/ko/blog/2026/example/?utm_source=test#section";
  const links = postShareLinks(title, input);
  assert.equal(links.url, "https://9lunana.github.io/ko/blog/2026/example/");
  assert.equal(new URL(links.facebook).searchParams.get("u"), links.url);
  assert.equal(new URL(links.reddit).searchParams.get("title"), title);
  assert.equal(new URL(links.reddit).searchParams.get("url"), links.url);
  assert.equal(new URL(links.whatsapp).searchParams.get("text"), `${title}\n\n${links.url}`);
  assert.equal(decodeURIComponent(links.email.match(/subject=([^&]+)/)[1]), title);
  assert.equal(decodeURIComponent(links.email.split("&body=")[1]), `${title}\n\n${links.url}`);
  assert.throws(() => postShareLinks(title, "javascript:alert(1)"));
});

function setup(lang, writeText) {
  const url = "https://9lunana.github.io/ko/blog/2026/example/";
  const dom = new JSDOM(
    `<html lang="${lang}"><body><div data-post-share data-share-url="${url}"><button data-share-open>Share</button><dialog><button data-share-close>Close</button><button data-share-copy>Copy</button><input type="url" class="post-share-url" value="${url}"><p data-share-status></p></dialog></div></body></html>`
  );
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, "navigator", { value: { clipboard: { writeText } }, configurable: true });
  const root = document.querySelector("[data-post-share]");
  const dialog = root.querySelector("dialog");
  let opened = 0;
  dialog.showModal = () => {
    opened++;
    dialog.open = true;
  };
  dialog.close = () => {
    dialog.open = false;
    dialog.dispatchEvent(new dom.window.Event("close"));
  };
  initPostShare(root);
  return { root, dialog, url, opened: () => opened };
}

test("dialog opens once, locks background scrolling, and returns focus to the trigger on close", () => {
  const { root, dialog, opened } = setup("en", async () => {});
  initPostShare(root);
  root.querySelector("[data-share-open]").click();
  assert.equal(opened(), 1);
  assert.ok(dialog.open);
  assert.ok(document.documentElement.classList.contains("post-share-is-open"));
  root.querySelector("[data-share-close]").click();
  assert.ok(!dialog.open);
  assert.ok(!document.documentElement.classList.contains("post-share-is-open"));
  assert.equal(document.activeElement, root.querySelector("[data-share-open]"));
});

test("Tab and Shift+Tab keep keyboard focus inside the dialog", () => {
  const { root, dialog } = setup("en", async () => {});
  root.querySelector("[data-share-open]").click();
  const first = dialog.querySelector("[data-share-close]");
  const last = dialog.querySelector("input");
  first.focus();
  first.dispatchEvent(new document.defaultView.KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }));
  assert.equal(document.activeElement, last);
  last.dispatchEvent(new document.defaultView.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
  assert.equal(document.activeElement, first);
});

test("dialog copy button copies the canonical URL and reports successful copying in the page language", async () => {
  let copied;
  const { root, url } = setup("ko", async (value) => {
    copied = value;
  });
  root.querySelector("[data-share-open]").click();
  root.querySelector("[data-share-copy]").click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(copied, url);
  assert.equal(root.querySelector("[data-share-status]").textContent, "링크를 복사했습니다.");
});

test("denied clipboard access keeps the dialog open and offers the selected URL without claiming success", async () => {
  const { root, dialog } = setup("en", async () => {
    throw new Error("Permission denied");
  });
  root.querySelector("[data-share-open]").click();
  root.querySelector("[data-share-copy]").click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(dialog.open);
  assert.equal(document.activeElement, root.querySelector("input"));
  assert.equal(root.querySelector("input").selectionEnd, root.querySelector("input").value.length);
  assert.equal(root.querySelector("[data-share-status]").textContent, "Please copy the selected link.");
});
