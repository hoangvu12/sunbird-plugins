// @description Search GIFs on Tenor or Giphy instead of Klipy, a port of Vencord's GifProviderSwitcher
// @version 1.0.0
// @author ported from Vencord (Lunascape, Ven)

import { expose } from "../../../lib/expose";

// Vencord replaces the GIF picker's fetches in the web client. Phoenix asks Discord's `/gifs/*`
// routes, so this answers those replies with results fetched from the chosen provider instead.
// The provider is picked in settings, not in the picker, and a reply hook gets 4 seconds before
// Phoenix falls back to Discord's own results, so searches fetch one page of 50 (Vencord pages
// up to 100). The `/tenor` slash command Vencord brings back is not ported.

const settings = phoenix.settings.define({
  provider: {
    type: "select",
    title: "GIF provider",
    options: [
      { value: "tenor", label: "Tenor" },
      { value: "giphy", label: "Giphy" },
      { value: "klipy", label: "Klipy (Discord's own)" },
    ],
    default: "tenor",
  },
});

interface DiscordGif {
  id: string;
  title: string;
  url: string;
  src: string;
  gif_src: string;
  width: number;
  height: number;
  preview: string;
}

interface Category {
  name: string;
  src: string;
}

interface Context {
  locale: string;
  /// The `media_format` Phoenix asked Discord for, like `mp4`, `webm` or `tinywebp`.
  format: string;
}

interface Provider {
  search(q: string, limit: number, ctx: Context): Promise<DiscordGif[]>;
  suggest(q: string, ctx: Context): Promise<string[]>;
  trending(limit: number, ctx: Context): Promise<DiscordGif[]>;
  trendingTerms(ctx: Context): Promise<string[]>;
  categories(ctx: Context): Promise<Category[]>;
  registerShare(id: string, q: string, ctx: Context): Promise<void>;
}

/// `params` as a query string. QuickJS has no URLSearchParams.
function query(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join("&");
}

/// The query parameters of `path`.
function parseQuery(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  const at = path.indexOf("?");
  if (at < 0) return out;
  for (const pair of path.slice(at + 1).split("&")) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    const key = eq < 0 ? pair : pair.slice(0, eq);
    const value = eq < 0 ? "" : pair.slice(eq + 1);
    try {
      out[decodeURIComponent(key.replace(/\+/g, " "))] = decodeURIComponent(value.replace(/\+/g, " "));
    } catch {
      // A malformed escape leaves that parameter out.
    }
  }
  return out;
}

async function getJson<T>(url: string, service: string): Promise<T> {
  const res = await phoenix.fetch(url);
  if (!res.ok) throw new Error(`${service} returned ${res.status}`);
  return res.json<T>();
}

// API key is taken from the GBoard app on iOS, as in Vencord.
const TENOR_KEY = "3Z0688EVWYKH";

interface TenorMedia {
  url: string;
  preview: string;
  dims: [number, number];
}

interface TenorResult {
  id: string;
  title: string;
  h1_title?: string;
  media: Record<string, TenorMedia>[];
  itemurl: string;
}

const tenorLocale = (ctx: Context) => (ctx.locale || "en-US").replace("-", "_").toLowerCase();

const tenorApi = <T>(path: string, params: Record<string, string>, ctx: Context) =>
  getJson<T>(`https://api.tenor.com/v1${path}?${query({ key: TENOR_KEY, locale: tenorLocale(ctx), ...params })}`, "Tenor");

/// A Tenor result in the shape of Discord's GIF results.
function tenorGif(item: TenorResult, format: string): DiscordGif | null {
  const media = item.media?.[0];
  if (!media?.gif) return null;
  // Tenor v1 has webp and tinywebm but no tinywebp, as Vencord notes.
  const wanted = format === "tinywebp" || format === "webp" ? "webp" : format === "mp4" ? "mp4" : "tinywebm";
  const pick = media[wanted] ?? media.tinywebm ?? media.mp4 ?? media.gif;
  return {
    id: item.id,
    title: item.title || item.h1_title || "",
    url: item.itemurl,
    gif_src: media.gif.url,
    src: pick.url,
    width: pick.dims[0],
    height: pick.dims[1],
    preview: pick.preview,
  };
}

const tenorGifs = (items: TenorResult[], format: string) =>
  items.map((item) => tenorGif(item, format)).filter((gif): gif is DiscordGif => gif !== null);

const tenor: Provider = {
  async search(q, limit, ctx) {
    const res = await tenorApi<{ results?: TenorResult[] }>("/search", { q, limit: String(limit) }, ctx);
    return tenorGifs(res.results ?? [], ctx.format);
  },
  async suggest(q, ctx) {
    const res = await tenorApi<{ results?: string[] }>("/search_suggestions", { q, limit: "5" }, ctx);
    return res.results ?? [];
  },
  async trending(limit, ctx) {
    const res = await tenorApi<{ results?: TenorResult[] }>("/trending", { limit: String(limit) }, ctx);
    return tenorGifs(res.results ?? [], ctx.format);
  },
  async trendingTerms(ctx) {
    const res = await tenorApi<{ results?: string[] }>("/trending_terms", { limit: "5" }, ctx);
    return res.results ?? [];
  },
  async categories(ctx) {
    const res = await tenorApi<{ tags?: { searchterm: string; image: string }[] }>("/categories", { type: "featured" }, ctx);
    return (res.tags ?? []).map((tag) => ({ name: tag.searchterm, src: tag.image }));
  },
  async registerShare(id, q, ctx) {
    await tenorApi("/registershare", { id, q }, ctx);
  },
};

// API key is taken from the giphy.com website, as in Vencord.
const GIPHY_KEY = "Gc7131jiJuvI7IdN0HZ1D7nh0ow5BU6g";

interface GiphyImage {
  url: string;
  width: string;
  height: string;
  mp4?: string;
  webp?: string;
}

interface GiphyResult {
  id: string;
  title: string;
  url: string;
  images: Record<string, GiphyImage | undefined>;
}

/// Giphy takes two-letter codes, plus zh-CN and zh-TW.
function giphyLang(locale: string): string {
  const lower = (locale || "en").toLowerCase();
  if (lower.startsWith("zh")) return lower.includes("tw") || lower.includes("hant") ? "zh-TW" : "zh-CN";
  return lower.split("-")[0];
}

const giphyApi = <T>(path: string, params: Record<string, string>, ctx: Context) =>
  getJson<T>(`https://api.giphy.com/v1${path}?${query({ api_key: GIPHY_KEY, lang: giphyLang(ctx.locale), ...params })}`, "Giphy");

/// A Giphy result in the shape of Discord's GIF results.
function giphyGif(item: GiphyResult, format: string): DiscordGif | null {
  const { original, fixed_height, fixed_height_still } = item.images ?? {};
  // Giphy has webp and mp4, but no webm.
  const src = format === "tinywebp" || format === "webp" ? fixed_height?.webp : fixed_height?.mp4;
  if (!original?.url || !fixed_height || !src) return null;
  return {
    id: item.id,
    title: item.title,
    url: item.url,
    gif_src: original.url,
    src,
    width: Number(fixed_height.width),
    height: Number(fixed_height.height),
    preview: fixed_height_still?.url ?? original.url,
  };
}

const giphyGifs = (items: GiphyResult[], format: string) =>
  items.map((item) => giphyGif(item, format)).filter((gif): gif is DiscordGif => gif !== null);

const giphy: Provider = {
  async search(q, limit, ctx) {
    const res = await giphyApi<{ data?: GiphyResult[] }>("/gifs/search", { q, limit: String(limit) }, ctx);
    return giphyGifs(res.data ?? [], ctx.format);
  },
  async suggest(q, ctx) {
    const res = await giphyApi<{ data?: { name: string }[] }>("/gifs/search/tags", { q, limit: "5" }, ctx);
    return (res.data ?? []).map((tag) => tag.name);
  },
  async trending(limit, ctx) {
    const res = await giphyApi<{ data?: GiphyResult[] }>("/gifs/trending", { limit: String(limit) }, ctx);
    return giphyGifs(res.data ?? [], ctx.format);
  },
  async trendingTerms(ctx) {
    const res = await giphyApi<{ data?: string[] }>("/trending/searches", {}, ctx);
    return (res.data ?? []).slice(0, 5);
  },
  async categories(ctx) {
    const res = await giphyApi<{ data?: { name: string; gif?: GiphyResult }[] }>("/gifs/categories", {}, ctx);
    return (res.data ?? [])
      .map((c) => ({ name: c.name, src: c.gif?.images?.fixed_height?.url ?? "" }))
      .filter((c) => c.src);
  },
  // Giphy has no registershare endpoint, and its analytics pingbacks are optional.
  async registerShare() {},
};

const providers: Record<string, Provider | undefined> = { tenor, giphy };
const LIMIT = 50;
let categories: { provider: string; list: Category[] } | null = null;

/// The replacement body for Discord's reply to `path`, or undefined to keep Discord's.
async function replace(path: string, original: () => unknown, provider = settings.provider): Promise<unknown> {
  const impl = providers[provider];
  if (!impl) return undefined;
  const params = parseQuery(path);
  const ctx: Context = { locale: params.locale ?? "", format: params.media_format ?? "" };
  const route = path.split("?")[0];
  switch (route) {
    case "/gifs/search": {
      const gifs = await impl.search(params.q ?? "", LIMIT, ctx);
      return gifs.length ? gifs : undefined;
    }
    case "/gifs/suggest":
      return params.q ? impl.suggest(params.q, ctx) : undefined;
    case "/gifs/trending-gifs": {
      const gifs = await impl.trending(LIMIT, ctx);
      return gifs.length ? gifs : undefined;
    }
    case "/gifs/trending-search": {
      const terms = await impl.trendingTerms(ctx);
      return terms.length ? terms : undefined;
    }
    case "/gifs/trending": {
      if (categories?.provider !== provider) categories = { provider, list: await impl.categories(ctx) };
      if (!categories.list.length) return undefined;
      // Discord's trending tile keeps its own preview GIF.
      const body = original() as { categories?: Category[] } | null;
      if (!body || typeof body !== "object") return undefined;
      return { ...body, categories: categories.list };
    }
  }
  return undefined;
}

phoenix.discord.onResponse({ method: "GET", pathPrefix: "/gifs/" }, async (res) => {
  if (res.status !== 200 || !providers[settings.provider]) return;
  try {
    const body = await replace(res.path, () => res.json());
    return body === undefined ? undefined : { body: body as object };
  } catch (error) {
    phoenix.log.warn(`${settings.provider} failed, keeping Discord's GIFs`, error);
    return undefined;
  }
});

phoenix.discord.onRequest({ method: "POST", pathPrefix: "/gifs/select" }, (req) => {
  const impl = providers[settings.provider];
  const body = req.json<{ id?: string; q?: string }>();
  if (impl && body?.id) {
    void impl.registerShare(body.id, body.q ?? "", { locale: "", format: "" }).catch(() => {});
  }
});

expose("gif-provider-switcher", { parseQuery, query, tenorGif, giphyGif, giphyLang, replace });
