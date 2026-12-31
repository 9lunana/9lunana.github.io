import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import { getPostImages, getPublishedBlogPosts } from "../../../../lib/blog";
import { titleCard, youtubeThumbnail } from "../../../../lib/share-image";
import { siteConfig } from "../../../../lib/site";

type Props = { title?: string; youtubeId?: string };

export async function getStaticPaths() {
  const images = new Map<string, Props>([["site", {}]]);
  for (const post of getPublishedBlogPosts(await getCollection("blog"))) {
    const { shareKey, youtubeId } = getPostImages(post);
    if (!shareKey) continue;
    // A video shared by different articles must never fall back to another article's title.
    const existing = images.get(shareKey);
    const title = existing && existing.title !== post.data.title ? undefined : post.data.title;
    images.set(shareKey, { title, youtubeId });
  }
  return Array.from(images, ([key, props]) => ({ params: { key }, props }));
}

export const GET: APIRoute<Props> = async ({ props }) => {
  const thumbnail = props.youtubeId && (await youtubeThumbnail(props.youtubeId));
  const image = thumbnail || (await titleCard(siteConfig.title, props.title));
  return new Response(new Uint8Array(image), { headers: { "Content-Type": "image/jpeg" } });
};
