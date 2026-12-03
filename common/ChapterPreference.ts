/* SPDX-License-Identifier: GPL-3.0-or-later */

import { plainQuotes } from "./Convert";
import type { Chapter } from "./Types";

export const PREFERRED_GROUP_KEY = "preferred_translation_group";

export function normalizedGroupName(name: string): string {
    return plainQuotes(name.normalize("NFKC")).trim().replace(/\s+/g, " ").toLowerCase();
}

export function preferTranslation(
    chapters: Chapter[],
    preferredGroup: string,
    groupsFor: (chapter: Chapter) => readonly string[],
    episodeKey?: (chapter: Chapter) => string | undefined,
): Chapter[] {
    const name = normalizedGroupName(preferredGroup);
    if (!name) return chapters;

    const preferred = (chapter: Chapter): boolean => groupsFor(chapter).some((group) => normalizedGroupName(group) === name);
    const result = [...chapters];
    // 0.8 lists the higher sortingIndex first for duplicate chapters. Reuse the positions
    // of adjacent duplicates so volume restarts and unnumbered extras keep their reading order.
    for (let start = 0; start < chapters.length;) {
        const first = chapters[start]!;
        const episode = episodeKey?.(first);
        let end = start + 1;
        while (end < chapters.length) {
            const next = chapters[end]!;
            if (first.chapNum <= 0 || first.chapNum !== next.chapNum || first.volume !== next.volume || first.langCode !== next.langCode) break;
            if (episodeKey && (episode === undefined || episodeKey(next) !== episode)) break;
            end++;
        }
        const versions = chapters.slice(start, end);
        if (versions.length > 1 && versions.some(preferred)) {
            const ordered = [...versions.filter((chapter) => !preferred(chapter)), ...versions.filter(preferred)];
            for (const [offset, chapter] of ordered.entries()) {
                result[start + offset] = { ...chapter, sortingIndex: versions[offset]!.sortingIndex };
            }
        }
        start = end;
    }
    return result;
}
