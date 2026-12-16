/* SPDX-License-Identifier: GPL-3.0-or-later */

import type { CheerioAPI } from "cheerio";
import {
    Application, Capability, ContentRating, DiscoverSectionType, PaperbackInterceptor,
    PopmangoSource, URL, inputRow, sourceInfo, switchRow, type Chapter, type ChapterDetails, type DiscoverSection,
    type DiscoverSectionItem, type InterceptedRequest, type PagedResults, type SearchQuery,
    type SearchResultItem, type SourceManga, type TagSection, type MenuSection,
} from "../../common";
import { PREFERRED_GROUP_KEY, normalizedGroupName } from "../../common/ChapterPreference";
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
        version: "0.2.7",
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

type Upload = AtsuChaptersResponse["chapters"][number];

const CHAPTER_LABEL = /^(?:chapter|ch|episode|ep)\.?\s*#?\s*(\d+(?:\.\d+)?)(?!\w|\.\d)/i;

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

function episodeLabel(chapter: Upload, arcs: ReadonlySet<string>) {
    const title = (chapter.title ?? "").trim().toLowerCase();
    const label = CHAPTER_LABEL.exec(title);
    if (!label) return undefined;
    const relative = Number(label[1]);
    let suffix = title.slice(label[0].length).trim();
    if (arcs.has(chapter.id)) suffix = suffix.replace(/\s+\(part\s+\d+\)$/, "");
    const season = /^\(?(?:season|s)\s*(\d+)\b\)?/.exec(suffix);
    suffix = suffix.slice(season?.[0].length ?? 0).replace(/^[\s:–—-]+/, "");
    const repeated = CHAPTER_LABEL.exec(suffix);
    if (repeated) {
        if (Number(repeated[1]) !== relative) return undefined;
        suffix = suffix.slice(repeated[0].length).replace(/^[\s:–—-]+/, "");
    }
    if (/\b(?:part|pt|vol|volume|book|ch|chapter|ep|episode)(?=\d|\b)/.test(suffix)) return undefined;
    if (/\b(extra|bonus|side[ -]?story|omake|prologue|epilogue|interlude|afterword|review|spin[ -]?off|season|s\d+|anniversary|summary|untold stories)\b/.test(suffix)) return undefined;
    // "Special" can be an adjective in a subtitle. Require matching list positions
    // and a bare counterpart before accepting this ambiguous wording.
    const ambiguous = /\bspecial\b/.test(suffix);
    if (ambiguous && (!/^special\s+[a-z]/.test(suffix) || /^special\s+(?:release|edition|event|chapter|episode|illustration|update|story)\b/.test(suffix))) return undefined;
    return { slot: JSON.stringify([chapter.number, relative]), season: season?.[1], subtitle: suffix, ambiguous };
}

function preferredGroupChapters(chapters: Upload[], groups: ReadonlyMap<string, string>, preferences: string): Upload[] {
    const preferred = preferences.split(",").map(normalizedGroupName).filter(Boolean);
    const arcs = arcSubtitles(chapters);
    const seasons = new Map<string, Set<string>>();
    const coverage = new Map<string, Set<string>>();
    const candidates = chapters.map(chapter => {
        if (chapter.number <= 0) return undefined;
        const label = episodeLabel(chapter, arcs);
        if (label?.season) {
            if (!seasons.has(label.slot)) seasons.set(label.slot, new Set());
            seasons.get(label.slot)!.add(label.season);
        }
        return label;
    });

    // Missing season or title metadata may only bridge a single known value.
    const titles = new Map<string, Set<string>>();
    const slots = candidates.map(label => {
        if (!label) return undefined;
        const season = seasons.get(label.slot);
        const slot = season && season.size > 1 ? label.slot + (label.season ?? "") : label.slot;
        if (!titles.has(slot)) titles.set(slot, new Set());
        if (label.subtitle) titles.get(slot)!.add(label.subtitle);
        return slot;
    });

    const barePositions = new Set<string>();
    candidates.forEach((label, i) => {
        if (label?.subtitle === "" && Number.isFinite(chapters[i]!.index)) {
            barePositions.add(JSON.stringify([slots[i], chapters[i]!.index]));
        }
    });
    const episodes = new Map<string, Upload[]>();
    chapters.forEach((chapter, index) => {
        const slot = slots[index];
        const label = candidates[index];
        const ambiguous = label?.ambiguous && !barePositions.has(JSON.stringify([slot, chapter.index]));
        const key = ambiguous ? undefined : slot && titles.get(slot)!.size > 1 ? slot + ":" + label!.subtitle : slot;
        const group = chapter.scanlationMangaId;
        // Even releases too ambiguous to filter contribute to team coverage.
        if (group && chapter.number > 0) {
            if (!coverage.has(group)) coverage.set(group, new Set());
            coverage.get(group)!.add(key ?? String(chapter.number));
        }
        const episode = key ?? chapter.id;
        if (!episodes.has(episode)) episodes.set(episode, []);
        episodes.get(episode)!.push(chapter);
    });

    const rank = (chapter: Upload) => {
        const index = preferred.indexOf(normalizedGroupName(groups.get(chapter.scanlationMangaId ?? "") ?? ""));
        return index < 0 ? preferred.length : index;
    };
    const count = (chapter: Upload) => coverage.get(chapter.scanlationMangaId ?? "")?.size ?? 0;
    // Map insertion order keeps the winning translation at the episode's first position.
    return Array.from(episodes.values(), versions => versions.sort((a, b) =>
        rank(a) - rank(b) || count(b) - count(a) ||
        (a.scanlationMangaId ?? "").localeCompare(b.scanlationMangaId ?? "") || a.id.localeCompare(b.id))[0]!);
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
            footer: "Enter group names in priority order, separated by commas. If none match, the group covering the most episodes wins. Turn off single translation mode to see all uploads. Refresh the title and reopen the reader after changes.",
            rows: [
                inputRow(PREFERRED_GROUP_KEY, {
                    label: "Preferred groups",
                    get: () => this.settings.string(PREFERRED_GROUP_KEY, ""),
                    set: (value) => this.settings.set(PREFERRED_GROUP_KEY, value),
                }),
                switchRow(ONE_VERSION_KEY, {
                    label: "Single translation mode",
                    get: () => this.settings.boolean(ONE_VERSION_KEY, true),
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
        const chapters = this.settings.boolean(ONE_VERSION_KEY, true)
            ? preferredGroupChapters(sorted, groups, this.settings.string(PREFERRED_GROUP_KEY, ""))
            : sorted;
        const sortingIndices = new Map(chapters.map(({ id }, index) => [id, index + 1]));
        return chapters.map((chapter): Chapter => ({
            chapterId: chapter.id,
            sourceManga,
            chapNum: chapter.number,
            title: chapter.title,
            publishDate: new Date(chapter.createdAt),
            langCode: "en",
            group: groups.get(chapter.scanlationMangaId ?? ""),
            sortingIndex: sortingIndices.get(chapter.id),
        }));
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
