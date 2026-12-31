import { documentCollection, list as metadataList, type Draft } from "./model";
import { postMedia, safeImage } from "./rich-content";
import { youtubeVideo } from "../../shared/youtube.mjs";

type Attachment = { id: string; url: string; mime: string; size: number; used: boolean };
type Api = <T>(path: string, init?: RequestInit) => Promise<T>;

function sourceOf(value: unknown): string {
  if (typeof value !== "string" || !value) return "";
  const video = youtubeVideo(value);
  if (video) return "https://youtu.be/" + video.id;
  if (safeImage(value)) return value;
  if (value.startsWith("assets/")) return "/" + value;
  return /^[^/:]+$/.test(value) ? "/assets/img/posts/" + value : "";
}

function previewSource(source: string) {
  const video = youtubeVideo(source);
  return video ? `https://i.ytimg.com/vi/${video.id}/mqdefault.jpg` : source;
}

function sizeLabel(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function mediaManager(options: {
  api: Api;
  current: () => Draft | null;
  body: () => string;
  onChange: () => void;
  isLocked: () => boolean;
  lock: (value: boolean) => void;
  save: () => Promise<void>;
  accept: (draft: Draft) => void;
  imageSrc: (source: string) => Promise<string>;
  release: (source: string) => void;
  report: (error: unknown) => void;
}) {
  const panel = document.getElementById("media-manager")!;
  const list = document.getElementById("media-list")!;
  const other = document.getElementById("other-attachments")!;
  const otherList = document.getElementById("other-media-list")!;
  const count = document.getElementById("media-count")!;
  const settings = document.getElementById("thumbnail-settings")!;
  const automatic = document.getElementById("thumbnail-auto") as HTMLInputElement;
  const summary = document.getElementById("thumbnail-summary")!;
  const dialog = document.getElementById("media-delete-dialog") as HTMLDialogElement;
  const refresh = document.getElementById("media-refresh") as HTMLButtonElement;
  let revision = 0;
  let pending: { draftId: string; file: Attachment } | null = null;
  let files: Attachment[] = [];
  let blog = false;
  let selected = "";
  let edited = false;
  let fallback = "";
  let sources = new Set<string>();
  let lastBody: string | undefined;
  let timer: ReturnType<typeof setTimeout>;

  function writeMetadata(metadata: Record<string, unknown>) {
    // Leave valid legacy fields untouched unless the selection changes.
    if (!blog || !edited) return;
    delete metadata.cover;
    if (selected) metadata.thumbnail = selected;
    else delete metadata.thumbnail;
  }

  function updateSelection() {
    const draft = options.current();
    if (!draft || !blog) return;
    const metadata = { ...draft.document.metadata };
    writeMetadata(metadata);
    const references = JSON.stringify(metadata);
    automatic.checked = !selected;
    const active = selected || fallback;
    let name = "";
    for (const row of panel.querySelectorAll<HTMLElement>(".media-item")) {
      const radio = row.querySelector("input");
      if (radio) {
        radio.checked = radio.value === selected;
        if (radio.value === active) name = row.querySelector("strong")!.textContent ?? "";
      }
      const remove = row.querySelector("button");
      if (!remove) continue;
      const url = remove.dataset.url!;
      // A published photo can still have a matching private upload under a different URL.
      const used = Boolean(radio) || Boolean(lastBody?.includes(url)) || references.includes(url);
      remove.dataset.used = String(used);
      remove.disabled = used || options.isLocked();
      row.querySelector(".media-usage")!.textContent = used ? "사용 중" : "미사용";
    }
    summary.textContent = selected ? name : name ? `자동 · ${name}` : "자동 · 선택된 이미지 없음";
  }

  panel.addEventListener("change", (event) => {
    const input = event.target;
    if (!blog || !(input instanceof HTMLInputElement) || input.name !== automatic.name || options.isLocked()) return;
    syncBody();
    if (input.value && !sources.has(input.value)) return;
    selected = input.value;
    edited = true;
    updateSelection();
    options.onChange();
  });

  function render(body = blog ? options.body() : "") {
    const draft = options.current();
    if (!draft) return;
    const media = blog ? postMedia(body) : { sources: new Set<string>(), first: undefined };
    sources = media.sources;
    const rows = new Map<string, Attachment | undefined>();
    if (blog) {
      lastBody = body;
      const gallery = metadataList(draft.document.metadata.gallery).map(sourceOf);
      fallback = gallery.find((source) => sources.has(source)) || media.first || "";
      if (selected && !sources.has(selected)) {
        selected = "";
        edited = true;
      }
      for (const source of sources) rows.set(source, undefined);
    }
    for (const file of files) {
      // After publication the body references the public copy of this same attachment.
      const publicPath = `/assets/img/posts/${draft.id}/${file.id}.`;
      const published = [...sources].find((path) => path.startsWith(publicPath));
      rows.set(published ?? file.url, file);
    }
    panel.hidden = rows.size === 0;
    settings.hidden = !sources.size;
    other.hidden = !blog || rows.size === sources.size;
    refresh.hidden = files.length === 0;
    list.replaceChildren();
    otherList.replaceChildren();
    let photos = 0;
    let videos = 0;
    for (const [source, file] of rows) {
      const selectable = sources.has(source);
      const row = document.createElement("div");
      row.className = "media-item";
      const choice = document.createElement(selectable ? "label" : "div");
      choice.className = "media-choice";
      const description = document.createElement("span");
      const video = youtubeVideo(source);
      if (selectable) {
        const radio = document.createElement("input");
        radio.type = "radio";
        radio.name = automatic.name;
        radio.value = source;
        radio.disabled = options.isLocked();
        const name = document.createElement("strong");
        name.textContent = video ? `YouTube ${++videos}` : `사진 ${++photos}`;
        radio.setAttribute("aria-label", name.textContent + " 대표 이미지");
        choice.append(radio);
        description.append(name);
      }
      const image = document.createElement("img");
      image.alt = selectable ? "" : "첨부 이미지 미리보기";
      image.loading = "lazy";
      image.referrerPolicy = "no-referrer";
      const failed = () => {
        image.alt = "미리보기 없음";
      };
      image.onerror = failed;
      void options
        .imageSrc(file?.url ?? previewSource(source))
        .then((url) => {
          if (image.isConnected) image.src = url;
        })
        .catch(failed);
      const detail = document.createElement("small");
      description.append(detail);
      choice.append(image, description);
      row.append(choice);
      (blog && !selectable ? otherList : list).append(row);
      if (!file) {
        detail.textContent = video ? video.id : "글 이미지";
        continue;
      }
      const usage = document.createElement("span");
      usage.className = "media-usage";
      usage.textContent = file.used ? "사용 중" : "미사용";
      detail.append(`${file.mime.replace("image/", "").toUpperCase()} · ${sizeLabel(file.size)} · `, usage);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "삭제";
      remove.dataset.url = file.url;
      remove.dataset.used = String(file.used);
      remove.disabled = file.used || options.isLocked();
      remove.addEventListener("click", () => {
        if (options.isLocked() || options.current()?.id !== draft.id) return;
        pending = { draftId: draft.id, file };
        dialog.returnValue = "";
        dialog.showModal();
      });
      row.append(remove);
    }
    updateSelection();
  }

  function syncBody() {
    clearTimeout(timer);
    if (!blog || !options.current()) return;
    const body = options.body();
    if (lastBody !== body) render(body);
  }
  async function load() {
    const draft = options.current();
    if (!draft || draft.version === 0 || draft.document.collection === "projects") return;
    const requestRevision = ++revision;
    count.textContent = "첨부 이미지를 불러오는 중…";
    const result = await options.api<{ media: Attachment[] }>(`/api/drafts/${draft.id}/media`);
    if (requestRevision !== revision || options.current()?.id !== draft.id) return;
    files = result.media;
    count.textContent = files.length ? `${files.length}/20개 · ${sizeLabel(files.reduce((sum, file) => sum + file.size, 0))}` : "";
    render();
  }

  async function reload() {
    if (options.isLocked()) return;
    options.lock(true);
    try {
      await options.save();
      await load();
    } finally {
      options.lock(false);
    }
  }
  refresh.addEventListener("click", () => void reload().catch(options.report));
  dialog.addEventListener("close", () => {
    const selection = pending;
    pending = null;
    if (dialog.returnValue !== "delete" || !selection || options.isLocked() || options.current()?.id !== selection.draftId) return;
    void (async () => {
      options.lock(true);
      try {
        // Save the cleared cover before deleting an old cover-only upload.
        const metadata = options.current()!.document.metadata;
        if (blog && edited && (metadata.thumbnail === selection.file.url || metadata.cover === selection.file.url)) options.onChange();
        await options.save();
        const result = await options.api<{ draft: Draft }>(`/api/drafts/${selection.draftId}/media/${selection.file.id}`, {
          method: "DELETE",
          body: JSON.stringify({ version: options.current()!.version }),
        });
        options.accept(result.draft);
        options.release(selection.file.url);
        await load();
      } finally {
        options.lock(false);
      }
    })().catch(options.report);
  });
  return {
    syncBody,
    writeMetadata,
    preview: () => {
      syncBody();
      return previewSource(selected || fallback);
    },
    bodyChanged: () => {
      clearTimeout(timer);
      if (blog) timer = setTimeout(syncBody, 250);
    },
    reload: () => void load().catch(options.report),
    changed: () => {
      revision++;
      clearTimeout(timer);
      pending = null;
      files = [];
      const doc = options.current()!.document;
      blog = documentCollection(doc) === "blog";
      selected = blog ? sourceOf(doc.metadata.thumbnail || doc.metadata.cover) : "";
      edited = false;
      fallback = "";
      lastBody = undefined;
      count.textContent = "";
      render();
      void load().catch(options.report);
    },
    setLocked: (locked: boolean) => {
      refresh.disabled = locked;
      automatic.disabled = locked;
      for (const button of panel.querySelectorAll<HTMLInputElement | HTMLButtonElement>("button, input")) {
        button.disabled = locked || button.dataset.used === "true";
      }
    },
  };
}
