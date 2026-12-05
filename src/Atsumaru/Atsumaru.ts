/* SPDX-License-Identifier: GPL-3.0-or-later */

import type { CheerioAPI } from "cheerio";
import {
    Application, Capability, ContentRating, DiscoverSectionType, PaperbackInterceptor,
    PopmangoSource, URL, inputRow, sourceInfo, switchRow, type Chapter, type ChapterDetails, type DiscoverSection,
    type DiscoverSectionItem, type InterceptedRequest, type PagedResults, type SearchQuery,
    type SearchResultItem, type SourceManga, type TagSection, type MenuSection,
} from "../../common";
import { PREFERRED_GROUP_KEY, normalizedGroupName, preferTranslation } from "../../common/ChapterPreference";
import { HttpStatusError } from "../../common/Runtime";
import type {
    AtsuChaptersResponse, AtsuFiltersResponse, AtsuInfiniteResponse, AtsuMangaDetails, AtsuMangaPageResponse,
    AtsuReadChapterResponse, AtsuSearchResponse,
} from "./models";

const SITE = "https://atsu.moe";
const CDN = "https://cdn.atsu.moe";
const PAGE_SIZE = 20;
const INCLUDE_ADULT_TITLES_KEY = "atsumaru_include_adult_titles";
const FILTER_CACHE_KEY = "atsumaru_search_filters";
const ONE_VERSION_KEY = "one_version_per_chapter";
const CHAPTER_LABEL = /^(?:chapter|ch|episode|ep)\.?\s*#?\s*(\d+(?:\.\d+)?)(?!\w|\.\d)/i;
const FILTER_CACHE_AGE_MS = 60 * 60 * 1000;
const SECTIONS = [
    { id: "popular", title: "Popular", type: DiscoverSectionType.simpleCarousel },
    { id: "recentlyUpdated", title: "Recently Updated", type: DiscoverSectionType.simpleCarousel },
];
const SEARCH_FILTERS = [
    { id: "type", title: "Format", key: "types" },
    { id: "genreIds", title: "Genre", key: "genres" },
    { id: "status", title: "Publication status", key: "statuses" },
] as const;

export const AtsumaruInfo = {
    ...sourceInfo({
        name: "Atsumaru",
        description: "Search and read comics from atsu.moe.",
        version: "0.2.5",
        icon: "icon.png",
        language: "English",
        websiteBaseURL: SITE,
        contentRating: ContentRating.EVERYONE,
        capabilities: [Capability.CHAPTERS, Capability.HOME_PAGE, Capability.CLOUDFLARE, Capability.SETTINGS],
    }),
    author: "Inkdex / 0.8 port",
    authorWebsite: "https://github.com/inkdex/general-extensions",
};

class AtsuInterceptor extends PaperbackInterceptor {
    override async interceptRequest(request: InterceptedRequest): Promise<InterceptedRequest> {
        return {
            ...request,
            headers: {
                ...request.headers,
                referer: `${SITE}/`,
                "user-agent": await Application.getDefaultUserAgent(),
            },
        };
    }
}

function cover(path: string | undefined): string {
    if (!path) return "";
    if (/^https?:\/\//i.test(path)) return path;
    return `${CDN}${path.startsWith("/") ? path : `/static/${path}`}`;
}

function pageNumber(metadata: unknown): number {
    if (typeof metadata !== "object" || metadata === null || !("page" in metadata)) return 1;
    const page = metadata.page;
    return typeof page === "number" && Number.isSafeInteger(page) && page > 0 ? page : 1;
}

function contentRating(isAdult: boolean, rating?: string | null): ContentRating {
    if (isAdult || rating === "Erotica" || rating === "Pornographic") return ContentRating.ADULT;
    return rating === "Suggestive" ? ContentRating.MATURE : ContentRating.EVERYONE;
}

async function json<T>(url: string): Promise<T> {
    const text = await Application.fetchText({ url });
    try {
        return JSON.parse(text) as T;
    } catch {
        throw new Error("Atsumaru returned an unreadable response.");
    }
}

function searchFilter(query: SearchQuery, includeAdultTitles: boolean): string {
    const clauses = ["medium:=Comic"];
    if (!includeAdultTitles) clauses.push("isAdult:=false");
    for (const { id } of SEARCH_FILTERS) {
        const prefix = `${id}:`;
        const values = query.includedTags.filter((tag) => tag.id.startsWith(prefix)).map((tag) => tag.id.slice(prefix.length));
        const valid = [...new Set(values)].filter((value) => /^[\w -]+$/.test(value));
        if (valid.length === 0) continue;
        if (id === "genreIds") {
            clauses.push(...valid.filter((value) => /^\d+$/.test(value)).map((value) => `genreIds:=${value}`));
        } else {
            if (id === "type" && valid.includes("Manhwa") && !valid.includes("Manwha")) valid.push("Manwha");
            clauses.push(`${id}:=[${valid.map((value) => `\`${value}\``).join(",")}]`);
        }
    }
    return clauses.join(" && ");
}

function arcSubtitles(chapters: AtsuChaptersResponse["chapters"]): Set<string> {
    const parts = chapters.flatMap((chapter) => {
        const title = chapter.title?.trim() ?? "";
        const label = CHAPTER_LABEL.exec(title);
        if (!chapter.scanlationMangaId || !label || Number(label[1]) !== chapter.number) return [];
        const subtitle = /^\s+(.+?)\s+\(part\s+(\d+)\)$/i.exec(title.slice(label[0].length));
        if (!subtitle?.[1]?.trim()) return [];
        const arc = normalizedGroupName(subtitle[1]);
        const key = (number: number) => JSON.stringify([chapter.scanlationMangaId, arc, number]);
        return [{ chapter, key, part: Number(subtitle[2]) }];
    });
    const byNumber = new Map<string, Set<number>>();
    for (const { chapter, key, part } of parts) {
        const number = key(chapter.number);
        const entries = byNumber.get(number) ?? new Set<number>();
        entries.add(part);
        byNumber.set(number, entries);
    }
    const matchesPart = (number: string, part: number) => {
        const entries = byNumber.get(number);
        return entries?.size === 1 && entries.has(part);
    };
    // A story arc's part counter advances with the chapter number in the same group's releases.
    return new Set(parts.filter(({ chapter, key, part }) => matchesPart(key(chapter.number), part)
        && ((part > 1 && matchesPart(key(chapter.number - 1), part - 1))
            || matchesPart(key(chapter.number + 1), part + 1)))
        .map(({ chapter }) => chapter.id));
}

function episodeKey(chapter: Chapter, arcs: ReadonlySet<string>): string | undefined {
    const title = chapter.title?.trim() ?? "";
    const label = CHAPTER_LABEL.exec(title);
    if (!label || Number(label[1]) !== chapter.chapNum) return undefined;

    const remainder = title.slice(label[0].length);
    const suffix = arcs.has(chapter.chapterId) ? remainder.replace(/\s+\(part\s+\d+\)\s*$/i, "") : remainder;
    // Parts, volume labels, and extras can share a number with a regular chapter.
    if (/\b(?:part|pt|vol(?:ume)?|book)\.?\s*(?:\d+|[ivxlcdm]+)\b/i.test(suffix)
        || /\b(?:afterword|author(?:'s)? review|spin[ -]?off|untold stories)\b/i.test(suffix)) return undefined;
    const seasons = [...suffix.matchAll(/\b(?:s|season\s*)(\d+)\b/gi)];
    if (seasons.length > 1) return undefined;
    // Groups use "Chapter" and "Episode" for the same numbered release.
    return seasons[0]?.[1] ?? "";
}

function oneVersionPerEpisode(chapters: Chapter[], preferredGroup: string, keyFor: (chapter: Chapter) => string | undefined): Chapter[] {
    const name = normalizedGroupName(preferredGroup);
    const preferred = (chapter: Chapter) => name !== "" && normalizedGroupName(chapter.group ?? "") === name;
    const selected = new Map<string, Chapter>();
    const hidden = new Set<Chapter>();
    for (const chapter of chapters) {
        const episode = keyFor(chapter);
        if (episode === undefined || chapter.chapNum <= 0) continue;
        const key = JSON.stringify([chapter.chapNum, chapter.volume, chapter.langCode, episode]);
        const previous = selected.get(key);
        // Of equally preferred uploads, keep the one Paperback normally lists first.
        if (previous && preferred(previous) && !preferred(chapter)) {
            hidden.add(chapter);
        } else {
            if (previous) hidden.add(previous);
            selected.set(key, chapter);
        }
    }
    return chapters.filter((chapter) => !hidden.has(chapter));
}

export class Atsumaru extends PopmangoSource {
    constructor(cheerio: CheerioAPI) {
        super(cheerio, {
            domain: SITE,
            interceptor: new AtsuInterceptor(),
            settingsKeys: [PREFERRED_GROUP_KEY, ONE_VERSION_KEY, FILTER_CACHE_KEY, INCLUDE_ADULT_TITLES_KEY],
        });
    }

    override getMangaShareUrl(mangaId: string): string {
        return URL(SITE).addPathComponent("manga").addPathComponent(mangaId).build();
    }

    override getSettingsSections(): MenuSection[] {
        return [{
            id: "content",
            header: "Content",
            footer: "Include adult titles in Atsumaru search and browsing. Paperback may still filter adult titles.",
            rows: [switchRow(INCLUDE_ADULT_TITLES_KEY, {
                label: "Include adult titles",
                get: () => this.includeAdultTitles,
                set: (value) => this.settings.set(INCLUDE_ADULT_TITLES_KEY, value),
            })],
        }, {
            id: "reading",
            header: "Chapter translations",
            footer: "Use the group name from the chapter list. With one version per chapter on, Atsumaru keeps another upload when your preferred group is unavailable. Refresh the chapter list after changing this setting.",
            rows: [
                inputRow(PREFERRED_GROUP_KEY, {
                    label: "Preferred group",
                    get: () => this.settings.string(PREFERRED_GROUP_KEY, ""),
                    set: (value) => this.settings.set(PREFERRED_GROUP_KEY, value),
                }),
                switchRow(ONE_VERSION_KEY, {
                    label: "One version per chapter",
                    get: () => this.settings.boolean(ONE_VERSION_KEY, false),
                    set: (value) => this.settings.set(ONE_VERSION_KEY, value),
                }),
            ],
        }];
    }

    private get includeAdultTitles(): boolean {
        return this.settings.boolean(INCLUDE_ADULT_TITLES_KEY, false);
    }

    override async getFilterSections(): Promise<TagSection[]> {
        return this.settings.remembered<TagSection[]>(FILTER_CACHE_KEY, FILTER_CACHE_AGE_MS, async () => {
            const filters = await json<AtsuFiltersResponse>(`${SITE}/api/explore/availableFilters`);
            const sections = SEARCH_FILTERS.flatMap(({ id, title, key }) => {
                const options = filters?.[key];
                if (!Array.isArray(options)) throw new Error("Atsumaru did not return search filter options.");
                const tags = options.filter((option) => typeof option?.id === "string" && typeof option.name === "string")
                    .map((option) => ({ id: `${id}:${option.id}`, title: option.name }));
                return tags.length ? [{ id, title, tags }] : [];
            });
            if (sections.length === 0) throw new Error("Atsumaru did not return search filter options.");
            return sections;
        }).catch(() => []);
    }

    private async getTitlePage(mangaId: string): Promise<AtsuMangaDetails> {
        const html = await Application.fetchText({ url: this.getMangaShareUrl(mangaId) });
        const data = html.match(/window\.mangaPage\s*=\s*({[\s\S]*?});/)?.[1];
        if (!data) throw new Error("Atsumaru did not return title details.");
        return (JSON.parse(data) as AtsuMangaPageResponse).mangaPage;
    }

    override async getDiscoverSections(): Promise<DiscoverSection[]> {
        return SECTIONS;
    }

    override async getDiscoverSectionItems(section: DiscoverSection, metadata: unknown): Promise<PagedResults<DiscoverSectionItem>> {
        if (!SECTIONS.some(({ id }) => id === section.id)) return { items: [] };
        const page = pageNumber(metadata);
        const includeAdultTitles = this.includeAdultTitles;
        const ratings = includeAdultTitles ? "Safe,Suggestive,Erotica,Pornographic" : "Safe,Suggestive";
        const url = URL(SITE).addPathComponent("api/home2").addPathComponent(section.id)
            .setQueryItem("offset", (page - 1) * PAGE_SIZE).setQueryItem("limit", PAGE_SIZE)
            .setQueryItem("mediums", "Comic").setQueryItem("contentRatings", ratings).build();
        const result = await json<AtsuInfiniteResponse>(url);
        return {
            items: result.items.filter((item) => includeAdultTitles || !item.isAdult).map((item) => ({
                mangaId: item.id,
                title: item.title,
                imageUrl: cover(item.mediumImage ?? item.smallImage ?? item.image),
                subtitle: item.type === "Manwha" ? "Manhwa" : item.type,
            })),
            metadata: result.items.length === PAGE_SIZE ? { page: page + 1 } : undefined,
        };
    }

    override async getSearchResultItems(query: SearchQuery, metadata: unknown): Promise<PagedResults<SearchResultItem>> {
        const page = pageNumber(metadata);
        const includeAdultTitles = this.includeAdultTitles;
        const url = URL(SITE).addPathComponent("collections/manga/documents/search")
            .setQueryItem("q", query.title?.trim() || "*")
            .setQueryItem("query_by", "title,englishTitle,otherNames,authors")
            .setQueryItem("filter_by", searchFilter(query, includeAdultTitles))
            .setQueryItem("page", page).setQueryItem("per_page", PAGE_SIZE).build();
        const result = await json<AtsuSearchResponse>(url);
        const hits = result.hits ?? [];
        return {
            items: hits.map(({ document }) => ({
                mangaId: document.id,
                title: document.englishTitle || document.title,
                imageUrl: cover(document.posterMedium ?? document.posterSmall ?? document.poster),
                subtitle: document.type === "Manwha" ? "Manhwa" : document.type,
                contentRating: contentRating(document.isAdult, document.mbContentRating),
            })).filter((item) => includeAdultTitles || item.contentRating !== ContentRating.ADULT),
            metadata: hits.length > 0 && page * PAGE_SIZE < result.found ? { page: page + 1 } : undefined,
        };
    }

    override async getMangaInfo(mangaId: string): Promise<SourceManga> {
        const manga = await this.getTitlePage(mangaId);
        const title = manga.englishTitle || manga.title;
        return {
            mangaId,
            mangaInfo: {
                primaryTitle: title,
                secondaryTitles: [...new Set([manga.title, ...(manga.otherNames ?? [])])]
                    .filter((name) => Boolean(name) && name !== title),
                thumbnailUrl: cover(manga.poster?.mediumImage ?? manga.poster?.smallImage ?? manga.poster?.image),
                synopsis: manga.synopsis ?? "",
                status: manga.status ?? "Unknown",
                author: manga.authors?.map(({ name }) => name).join(", ") || undefined,
                contentRating: contentRating(manga.isAdult, manga.mbContentRating),
            },
        };
    }

    override async getChapterList(sourceManga: SourceManga): Promise<Chapter[]> {
        const manga = await this.getTitlePage(sourceManga.mangaId);
        const groups = new Map((manga.scanlators ?? []).map(({ id, name }) => [id, name]));
        const url = URL(SITE).addPathComponent("api/manga/allChapters").setQueryItem("mangaId", manga.id).build();
        const result = await json<AtsuChaptersResponse>(url);
        const sorted = [...result.chapters].sort((a, b) => a.number - b.number);
        const chapters = sorted.map((chapter, index): Chapter => ({
            chapterId: chapter.id,
            sourceManga,
            chapNum: chapter.number,
            title: chapter.title,
            publishDate: new Date(chapter.createdAt),
            langCode: "en",
            group: groups.get(chapter.scanlationMangaId ?? ""),
            sortingIndex: index + 1,
        }));
        const preferredGroup = this.settings.string(PREFERRED_GROUP_KEY, "");
        const arcs = arcSubtitles(sorted);
        const keyFor = (chapter: Chapter) => episodeKey(chapter, arcs);
        if (this.settings.boolean(ONE_VERSION_KEY, false)) {
            return oneVersionPerEpisode(chapters, preferredGroup, keyFor);
        }
        return preferTranslation(
            chapters,
            preferredGroup,
            (chapter) => chapter.group ? [chapter.group] : [],
            keyFor,
        );
    }

    protected override chapterFromIds(mangaId: string, chapterId: string): Chapter {
        // Existing reading history can still open uploads omitted from the list.
        return { chapterId, chapNum: 0, sourceManga: { mangaId } as SourceManga };
    }

    override async getPages(chapter: Chapter): Promise<ChapterDetails> {
        const manga = await this.getTitlePage(chapter.sourceManga.mangaId);
        const url = URL(SITE).addPathComponent("api/read/chapter").setQueryItem("mangaId", manga.id)
            .setQueryItem("chapterId", chapter.chapterId).build();
        const result = await json<AtsuReadChapterResponse>(url).catch((error: unknown) => {
            if (error instanceof HttpStatusError && error.missing) {
                throw new Error("Atsumaru no longer lists this chapter. Refresh the title and choose an available chapter.");
            }
            throw error;
        });
        const pages = [...(result.readChapter?.pages ?? [])].sort((a, b) => a.number - b.number).map((page) => cover(page.image));
        if (pages.length === 0 || pages.some((page) => !page)) throw new Error("Atsumaru returned no readable pages. Refresh the title or choose another translation.");
        return { id: chapter.chapterId, mangaId: chapter.sourceManga.mangaId, pages };
    }
}
