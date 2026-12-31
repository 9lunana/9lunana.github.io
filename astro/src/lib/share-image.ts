import { createRequire } from "node:module";
import sharp from "sharp";
import landscape from "../assets/share-landscape.svg?raw";
import { escapeXml } from "./xml";

// macOS uses Core Text's system fonts. Linux builds need a Korean font even on a bare CI runner.
const fontfile =
  process.platform === "darwin"
    ? undefined
    : createRequire(import.meta.url).resolve("@expo-google-fonts/nanum-myeongjo/800ExtraBold/NanumMyeongjo_800ExtraBold.ttf");

async function centeredText(value: string, size: number, color: string, center: number, maxHeight: number) {
  const text = {
    text: `<span foreground="${color}">${escapeXml(value)}</span>`,
    font: `NanumMyeongjo,Georgia,AppleMyungjo ExtraBold ${size}`,
    fontfile,
    width: 1050,
    align: "center",
    wrap: "word-char",
    rgba: true,
  } as const;
  let layer = sharp({ text });
  if ((await layer.metadata()).height > maxHeight) layer = sharp({ text: { ...text, height: maxHeight } });
  const { data, info } = await layer.png().toBuffer({ resolveWithObject: true });
  return { input: data, top: Math.round(center - info.height / 2), left: Math.round((1200 - info.width) / 2) };
}

export async function titleCard(siteTitle: string, title?: string) {
  const layers = title
    ? [await centeredText(siteTitle, 34, "#a61b45", 81, 55), await centeredText(title, 84, "#361c2b", 217, 185)]
    : [await centeredText(siteTitle, 108, "#361c2b", 203, 210)];
  return sharp(Buffer.from(landscape)).composite(layers).jpeg({ quality: 90 }).toBuffer();
}

// Copy only a published embed's JPEG at build time. Readers of lists and search never contact YouTube.
export async function youtubeThumbnail(id: string) {
  if (!/^[\w-]{11}$/.test(id)) return;
  for (const size of ["maxresdefault", "hqdefault"]) {
    try {
      const response = await fetch(`https://i.ytimg.com/vi/${id}/${size}.jpg`, {
        redirect: "error",
        signal: AbortSignal.timeout(4000),
      });
      if (!response.ok || !response.headers.get("content-type")?.startsWith("image/jpeg")) {
        await response.body?.cancel();
        continue;
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length < 4 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) continue;
      const image = await sharp(bytes).metadata();
      // YouTube can return a tiny placeholder for an unavailable resolution.
      if (image.format === "jpeg" && image.width >= 320 && image.height >= 180) return bytes;
    } catch {
      // An unavailable resolution or network failure must not block publication.
    }
  }
  console.warn(`[share-image] No thumbnail for ${id}. Using a title card.`);
}
