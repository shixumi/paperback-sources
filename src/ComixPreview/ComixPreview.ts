/* SPDX-License-Identifier: GPL-3.0-or-later */

import type { CheerioAPI } from "cheerio";
import {
    Application, Capability, ContentRating, DiscoverSectionType, PopmangoSource, resolveUrl, sourceInfo,
    type Chapter, type ChapterDetails, type DiscoverSection, type DiscoverSectionItem, type PagedResults,
    type SearchQuery, type SearchResultItem, type SourceManga, type TagSection,
} from "../../common";

const SITE = "https://comix.to";
const HOME = `${SITE}/home`;
const SECTIONS: DiscoverSection[] = [
    { id: "trending", title: "Trending", type: DiscoverSectionType.simpleCarousel },
    { id: "follows", title: "Most Followed", type: DiscoverSectionType.simpleCarousel },
];

export const ComixPreviewInfo = {
    ...sourceInfo({
        name: "Comix (catalog preview)",
        description: "Browse and search titles from Comix's public homepage. Open the website to read chapters.",
        version: "0.2.1",
        icon: "icon.png",
        language: "English",
        websiteBaseURL: SITE,
        contentRating: ContentRating.EVERYONE,
        capabilities: [Capability.HOME_PAGE, Capability.CLOUDFLARE],
    }),
    author: "Paperback Sources",
    authorWebsite: SITE,
};

interface Title {
    hid: string;
    title: string;
    altTitles?: string[];
    poster?: { medium?: string; large?: string };
    synopsis?: string;
    type?: string;
    status?: string;
    contentRating?: string;
    authors?: Array<{ title: string }>;
    artists?: Array<{ title: string }>;
}

function isTitle(value: unknown): value is Title {
    if (value === null || typeof value !== "object") return false;
    return "hid" in value && typeof value.hid === "string" && "title" in value && typeof value.title === "string";
}

function titleImage(title: Title): string {
    return resolveUrl(title.poster?.medium ?? title.poster?.large ?? "", SITE);
}

function rating(title: Title): ContentRating {
    if (title.contentRating === "erotica" || title.contentRating === "pornographic") return ContentRating.ADULT;
    return title.contentRating === "suggestive" ? ContentRating.MATURE : ContentRating.EVERYONE;
}

async function readQueries(url: string): Promise<Record<string, unknown> | undefined> {
    const document = await Application.fetchDocument({ url, headers: { accept: "text/html" } });
    const raw = document("script#initial-data").html();
    if (!raw) return undefined;

    try {
        const data = JSON.parse(raw) as { queries?: unknown } | null;
        const queries = data?.queries;
        if (queries && typeof queries === "object" && !Array.isArray(queries)) {
            return queries as Record<string, unknown>;
        }
    } catch {
        // Some homepage responses omit or truncate the embedded data.
    }
    return undefined;
}

function homeTitles(queries: Record<string, unknown> | undefined, sectionId: string): Title[] | undefined {
    const list = Object.entries(queries ?? {}).find(([key]) =>
        key.startsWith('["manga","top",') && key.includes(`"type":"${sectionId}"`),
    )?.[1];
    return Array.isArray(list) ? list.filter(isTitle) : undefined;
}

async function readCatalog(sectionIds: string[]): Promise<Title[]> {
    const queries = await readQueries(SITE);
    const lists = sectionIds.map((id) => homeTitles(queries, id));
    if (lists.some((list) => list === undefined)) {
        const fallback = await readQueries(HOME);
        for (const [index, id] of sectionIds.entries()) {
            lists[index] ??= homeTitles(fallback, id);
        }
    }
    const available = lists.filter((list): list is Title[] => list !== undefined);
    if (available.length === 0) {
        throw new Error("Comix's public lists are unavailable. Try again or open comix.to in Safari.");
    }
    return available.flat();
}

function toItem(title: Title): SearchResultItem {
    return { mangaId: title.hid, title: title.title, imageUrl: titleImage(title), contentRating: rating(title) };
}

const FILTERS = [
    { field: "type", label: "Format" },
    { field: "status", label: "Publication status" },
] as const;

function optionLabel(value: string): string {
    return value === "releasing" ? "Ongoing" : value.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

async function catalog(): Promise<Title[]> {
    const titles = new Map((await readCatalog(SECTIONS.map(({ id }) => id))).map((title) => [title.hid, title]));
    return [...titles.values()];
}

export class ComixPreview extends PopmangoSource {
    constructor(cheerio: CheerioAPI) {
        super(cheerio, { domain: SITE });
    }

    override getMangaShareUrl(mangaId: string): string {
        return `${SITE}/title/${encodeURIComponent(mangaId)}`;
    }

    override async getDiscoverSections(): Promise<DiscoverSection[]> {
        return SECTIONS;
    }

    override async getDiscoverSectionItems(section: DiscoverSection): Promise<PagedResults<DiscoverSectionItem>> {
        if (!SECTIONS.some(({ id }) => id === section.id)) return { items: [] };
        return { items: (await readCatalog([section.id])).map(toItem) };
    }

    override async getFilterSections(): Promise<TagSection[]> {
        const titles = await catalog();
        return FILTERS.flatMap(({ field, label }) => {
            const values = new Set(titles.map((title) => title[field]).filter((value): value is string => Boolean(value)));
            const tags = [...values].map((value) => ({ id: `${field}:${value}`, title: optionLabel(value) }))
                .sort((a, b) => a.title.localeCompare(b.title));
            return tags.length ? [{ id: field, title: label, tags }] : [];
        });
    }

    override async getSearchResultItems(query: SearchQuery): Promise<PagedResults<SearchResultItem>> {
        const titles = await catalog();
        const term = query.title?.trim().toLowerCase() ?? "";
        const selections = FILTERS.map(({ field }) => ({
            field,
            ids: new Set(query.includedTags.filter((tag) => tag.id.startsWith(`${field}:`)).map((tag) => tag.id)),
        }));
        return {
            items: titles.filter((title) =>
                [title.title, ...(title.altTitles ?? [])].some((name) => name.toLowerCase().includes(term)) &&
                selections.every(({ field, ids }) => ids.size === 0 || ids.has(`${field}:${title[field]}`)),
            ).map(toItem),
        };
    }

    override async getMangaInfo(mangaId: string): Promise<SourceManga> {
        const key = JSON.stringify(["manga", "detail", mangaId]);
        const value = (await readQueries(this.getMangaShareUrl(mangaId)))?.[key];
        if (!isTitle(value)) throw new Error("Comix did not return title details.");
        return {
            mangaId,
            mangaInfo: {
                primaryTitle: value.title,
                secondaryTitles: value.altTitles ?? [],
                thumbnailUrl: titleImage(value),
                synopsis: ["Read on Comix using the title's Share button to get its website link.", value.synopsis]
                    .filter(Boolean).join("\n\n"),
                status: value.status ? optionLabel(value.status) : "Unknown",
                contentRating: rating(value),
                additionalInfo: { "Comix website": this.getMangaShareUrl(mangaId) },
                author: value.authors?.map(({ title }) => title).join(", ") || undefined,
                artist: value.artists?.map(({ title }) => title).join(", ") || undefined,
            },
        };
    }

    override async getChapterList(_sourceManga: SourceManga): Promise<Chapter[]> {
        throw new Error("Open the Comix website to read chapters.");
    }

    override async getPages(_chapter: Chapter): Promise<ChapterDetails> {
        throw new Error("Open the Comix website to read chapters.");
    }
}
