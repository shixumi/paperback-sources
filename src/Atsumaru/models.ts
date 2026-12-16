/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Data shapes adapted from Inkdex's Atsumaru extension. Copyright © 2026 Inkdex. */

interface AtsuMangaItem {
    id: string;
    title: string;
    type: string;
    image: string;
    smallImage?: string;
    mediumImage?: string;
    isAdult?: boolean;
}

export interface AtsuInfiniteResponse {
    items: AtsuMangaItem[];
}

export interface AtsuMangaDetails {
    id: string;
    title: string;
    englishTitle?: string;
    otherNames?: string[];
    synopsis?: string;
    status?: string;
    poster?: Pick<AtsuMangaItem, "image" | "smallImage" | "mediumImage">;
    authors?: Array<{ name: string }>;
    scanlators?: Array<{ id: string; name: string }>;
    isAdult: boolean;
    mbContentRating?: string | null;
}

export interface AtsuMangaPageResponse {
    mangaPage: AtsuMangaDetails;
}

export interface AtsuChaptersResponse {
    chapters: Array<{ id: string; number: number; index?: number; title: string; createdAt: number; scanlationMangaId: string | null }>;
}

export interface AtsuReadChapterResponse {
    readChapter?: { pages?: Array<{ image: string; number: number }> } | null;
}

export interface AtsuFiltersResponse {
    genres: Array<{ id: string; name: string }>;
    types: Array<{ id: string; name: string }>;
    statuses: Array<{ id: string; name: string }>;
}

export interface AtsuSearchResponse {
    found: number;
    hits?: Array<{ document: {
        id: string;
        title: string;
        englishTitle?: string;
        type: string;
        poster?: string;
        posterSmall?: string;
        posterMedium?: string;
        isAdult: boolean;
        mbContentRating?: string | null;
    } }>;
}
