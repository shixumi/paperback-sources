/* SPDX-License-Identifier: GPL-3.0-or-later */

import type { CheerioAPI } from "cheerio";
import {
    Application, Capability, ContentRating, DiscoverSectionType, PopmangoSource, inputRow,
    resolveUrl, sourceInfo, switchRow, type Chapter, type ChapterDetails, type DiscoverSection,
    type MenuSection, type PagedResults, type SearchQuery, type SearchResultItem, type SourceManga,
} from "../../common";
import { normalizedGroupName } from "../../common/ChapterPreference";

const SITE = "https://mangadot.to";
const GROUPS = "preferred_groups";
const SINGLE = "single_translation";

export const MangaDotInfo = {
    ...sourceInfo({
        name: "MangaDot",
        description: "Read English chapters with preferred translation groups and automatic fallback.",
        version: "1.0.0",
        icon: "icon.png",
        language: "English",
        websiteBaseURL: SITE,
        contentRating: ContentRating.MATURE,
        capabilities: [Capability.CHAPTERS, Capability.HOME_PAGE, Capability.SETTINGS, Capability.CLOUDFLARE],
    }),
    author: "Paperback Sources",
    authorWebsite: SITE,
};

interface Title {
    id: number;
    title: string;
    photo: string;
    title_native?: string;
    title_romanized?: string;
    description?: string;
    status?: string;
    is_adult?: boolean;
    content_rating?: string;
}

interface Upload {
    id: number;
    source: string;
    language: string;
    chapter_number: number;
    volume_number?: number;
    chapter_title?: string;
    groups?: { name: string }[];
    group_name?: string;
    scanlator_name?: string;
    date_added?: string;
}

function rating(item: Title): ContentRating {
    if (item.is_adult || item.content_rating === "adult") return ContentRating.ADULT;
    return item.content_rating === "safe" ? ContentRating.EVERYONE : ContentRating.MATURE;
}

function api<T>(path: string): Promise<T> {
    return Application.fetchJSON<T>({ url: SITE + "/api/" + path, headers: { accept: "application/json" } });
}

// MangaDot groups by chapter number. Keep conflicting titles and volumes distinct,
// while treating "Chapter 1.0" and "Episode 1" as labels for the same episode.
function episodeTitle(row: Upload): string {
    const title = (row.chapter_title ?? "").trim().toLowerCase();
    const label = /^(?:ch(?:apter)?|ep(?:isode)?)\.?\s*(\d+(?:\.\d+)?)$/.exec(title);
    return label && Number(label[1]) === row.chapter_number ? "" : title;
}

function selectUploads(rows: Upload[], preferences: string, single: boolean) {
    // A team may supply the only descriptive title among several numbered
    // labels. Only associate it when there is no competing title or extra.
    const titles = new Map<string, Set<string>>();
    const candidates = rows.filter(row => row.language === "en" && Number.isFinite(row.chapter_number)).map(row => {
        const slot = JSON.stringify([row.volume_number, row.chapter_number]);
        const title = episodeTitle(row);
        if (!titles.has(slot)) titles.set(slot, new Set());
        if (title) titles.get(slot)!.add(title);
        return { row, slot, title };
    });
    const preferred = preferences.split(",").map(normalizedGroupName).filter(Boolean);
    const coverage = new Map<string, Set<string>>();
    const episodes = new Map<string, { row: Upload; names: string[]; rank: number; team: string }[]>();
    for (const { row, slot, title } of candidates) {
        const names = row.groups?.map(group => group.name).filter(Boolean) ?? [];
        const fallback = row.group_name || row.scanlator_name;
        if (!names.length && fallback) names.push(fallback);
        const normalized = names.map(normalizedGroupName);
        const team = normalized.slice().sort().join("\n");
        const special = /\b(extra|bonus|special|side[ -]?story|omake|prologue|epilogue|part|interlude|chapter|episode)\b/i;
        const distinct = titles.get(slot)!.size > 1 || special.test(title);
        const key = slot + (distinct ? title : "");
        if (team) {
            if (!coverage.has(team)) coverage.set(team, new Set());
            coverage.get(team)!.add(key);
        }
        const rank = preferred.findIndex(name => normalized.includes(name));
        if (!episodes.has(key)) episodes.set(key, []);
        episodes.get(key)!.push({ row, names, team, rank: rank < 0 ? preferred.length : rank });
    }

    return Array.from(episodes.values()).flatMap(versions => {
        versions.sort((a, b) => a.rank - b.rank ||
            (coverage.get(b.team)?.size ?? 0) - (coverage.get(a.team)?.size ?? 0) ||
            a.row.id - b.row.id);
        return single ? versions.slice(0, 1) : versions;
    }).sort((a, b) => a.row.chapter_number - b.row.chapter_number);
}

export class MangaDot extends PopmangoSource {
    constructor(cheerio: CheerioAPI) {
        super(cheerio, { domain: SITE, settingsKeys: [GROUPS, SINGLE] });
    }

    override getSettingsSections(): MenuSection[] {
        return [{
            id: "reading",
            header: "Chapter translations",
            footer: "Enter group names in priority order, separated by commas. Missing chapters use the team with the most episodes. Refresh the title and reopen the reader after changes.",
            rows: [
                inputRow(GROUPS, {
                    label: "Preferred groups",
                    get: () => this.settings.string(GROUPS, ""),
                    set: value => this.settings.set(GROUPS, value),
                }),
                switchRow(SINGLE, {
                    label: "Single translation mode",
                    get: () => this.settings.boolean(SINGLE, true),
                    set: value => this.settings.set(SINGLE, value),
                }),
            ],
        }];
    }

    override getMangaShareUrl(id: string): string {
        return SITE + "/manga/" + encodeURIComponent(id);
    }

    override async getDiscoverSections(): Promise<DiscoverSection[]> {
        return [{ id: "latest", title: "Latest updates", type: DiscoverSectionType.simpleCarousel }];
    }

    override async getDiscoverSectionItems(_section: DiscoverSection, metadata: unknown) {
        return this.catalog("", metadata);
    }

    override async getSearchResultItems(query: SearchQuery, metadata: unknown) {
        return this.catalog(query.title?.trim() ?? "", metadata);
    }

    private async catalog(title: string, cursor: unknown): Promise<PagedResults<SearchResultItem>> {
        const query = title ? "search=" + encodeURIComponent(title) : "sortBy=latest";
        const next = typeof cursor === "string" ? "&cursor=" + encodeURIComponent(cursor) : "";
        const result = await api<{ manga_list: Title[]; pagination: { next_cursor?: string } }>(
            "search?" + query + "&limit=28" + next,
        );
        return {
            items: result.manga_list.map(item => ({
                mangaId: String(item.id), title: item.title, imageUrl: resolveUrl(item.photo, SITE),
                contentRating: rating(item),
            })),
            metadata: result.pagination.next_cursor || undefined,
        };
    }

    override async getMangaInfo(mangaId: string): Promise<SourceManga> {
        const { manga } = await api<{ manga: Title }>("manga/" + encodeURIComponent(mangaId));
        return { mangaId, mangaInfo: {
            primaryTitle: manga.title,
            secondaryTitles: [manga.title_native, manga.title_romanized].filter((s): s is string => !!s && s !== manga.title),
            thumbnailUrl: resolveUrl(manga.photo, SITE),
            synopsis: manga.description ?? "",
            status: manga.status ?? "Unknown",
            contentRating: rating(manga),
        } };
    }

    protected override mangaForChapterList(mangaId: string): SourceManga {
        return { mangaId } as SourceManga;
    }

    override async getChapterList(sourceManga: SourceManga): Promise<Chapter[]> {
        const rows = await api<Upload[]>("manga/" + encodeURIComponent(sourceManga.mangaId) + "/chapters/list?lang=en");
        const selected = selectUploads(rows, this.settings.string(GROUPS, ""), this.settings.boolean(SINGLE, true));
        return selected.map(({ row, names }, index) => ({
            sourceManga,
            chapterId: row.source + ":" + row.id,
            chapNum: row.chapter_number,
            volume: row.volume_number ?? undefined,
            title: row.chapter_title ?? undefined,
            group: names.join(" & ") || undefined,
            langCode: "en",
            sortingIndex: index + 1,
            publishDate: row.date_added ? new Date(row.date_added.replace(" ", "T").replace(/\+00$/, "Z")) : undefined,
        }));
    }

    protected override chapterFromIds(mangaId: string, chapterId: string): Chapter {
        return { chapterId, chapNum: 0, sourceManga: this.mangaForChapterList(mangaId) };
    }

    override async getPages({ chapterId, sourceManga: { mangaId } }: Chapter): Promise<ChapterDetails> {
        const match = /^([\w-]+):(\d+)$/.exec(chapterId);
        if (!match) throw new Error("Invalid MangaDot chapter ID.");
        const path = match[1] === "user" ? "uploads/" : "chapters/";
        const data = await api<{ chapter: { id: number; manga_id: number }; images: { url: string }[] }>(
            path + match[2] + "/images",
        );
        if (String(data.chapter?.id) !== match[2] || String(data.chapter?.manga_id) !== mangaId ||
            !data.images?.length || data.images.some(image => !image.url)) {
            throw new Error("MangaDot did not return pages for this upload.");
        }
        return { id: chapterId, mangaId, pages: data.images.map(image => resolveUrl(image.url, SITE)) };
    }
}
