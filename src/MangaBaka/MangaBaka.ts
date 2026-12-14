/* SPDX-License-Identifier: GPL-3.0-or-later */
import { ContentRating, SourceIntents, type SourceInfo, type SearchRequest, type Searchable,
    type MangaProgressProviding, type TrackerActionQueue } from "@paperback/types";

export const MangaBakaInfo: SourceInfo = {
    name: "MangaBaka", author: "shixumi", version: "0.1.0", icon: "icon.png",
    description: "Track chapters on MangaBaka (preview)",
    websiteBaseURL: "https://mangabaka.org", contentRating: ContentRating.MATURE,
    intents: SourceIntents.MANGA_TRACKING | SourceIntents.SETTINGS_UI
};

interface Series {
    id: number;
    titles: { language: string; title: string; is_primary: boolean }[];
    cover?: { x350?: string };
    published?: { start_date?: string };
    content_rating: string;
    type: string;
    status: string;
    state: string;
    description?: string;
}

const statuses = ["considering", "plan_to_read", "reading", "paused", "completed", "dropped", "rereading"];
interface Entry {
    series_id: number;
    state: string;
    progress_chapter: number | null;
    is_private: boolean;
    rating?: number | null;
}

function titles(series: Series) {
    const primary = series.titles.find(t => t.language === "en" && t.is_primary)
        ?? series.titles.find(t => t.is_primary);
    return Array.from(new Set([primary?.title ?? String(series.id), ...series.titles.map(t => t.title)]));
}

function libraryPath(id: string) {
    if (!/^[1-9]\d*$/.test(id)) throw new Error("Invalid MangaBaka ID");
    return "/v1/my/library/" + id;
}

export class MangaBaka implements Searchable, MangaProgressProviding {
    private state = App.createSourceStateManager();
    requestManager = App.createRequestManager({
        requestsPerSecond: 2, requestTimeout: 20000,
        interceptor: {
            interceptRequest: async request => request,
            interceptResponse: async response => response
        }
    });

    private async request<T>(path: string, method = "GET", body?: object) {
        const headers: Record<string, string> = { Accept: "application/json" };
        const library = path.startsWith("/v1/my/");
        if (library) {
            const token = await this.state.keychain.retrieve("token");
            if (!token) throw new Error("Enter a MangaBaka personal access token in tracker settings.");
            headers["x-api-key"] = token;
        }
        if (body) headers["Content-Type"] = "application/json";
        const response = await this.requestManager.schedule(App.createRequest({
            url: "https://api.mangabaka.org" + path, method, headers,
            data: body ? JSON.stringify(body) : undefined
        }), 1);
        if (library && method === "GET" && response.status === 404) return undefined;
        if (response.status === 401 || response.status === 403) throw new Error("Check your MangaBaka token and permissions.");
        if (response.status !== (method === "POST" ? 201 : 200)) throw new Error("MangaBaka HTTP " + response.status);
        const result = JSON.parse(response.data ?? "{}") as { data: T; pagination?: { next?: string } };
        if (result.data == null) throw new Error("Invalid MangaBaka response");
        return result;
    }

    async getSourceMenu() {
        return App.createDUISection({
            id: "account", header: "MangaBaka", isHidden: false,
            footer: "Use a personal access token with library read and write access. Clear it to sign out.",
            rows: async () => [
                App.createDUISecureInputField({
                    id: "token", label: "Personal access token",
                    value: App.createDUIBinding({
                        get: async () => await this.state.keychain.retrieve("token") ?? "",
                        set: async value => this.state.keychain.store("token", String(value ?? "").trim())
                    })
                }),
                App.createDUISwitch({
                    id: "mature", label: "Include mature results",
                    value: App.createDUIBinding({
                        get: async () => await this.state.retrieve("mature") === true,
                        set: async value => this.state.store("mature", value === true)
                    })
                })
            ]
        });
    }

    private async series(id: string) {
        if (!/^[1-9]\d*$/.test(id)) throw new Error("Invalid MangaBaka ID");
        const series = (await this.request<Series>("/v2/series/" + id))?.data;
        if (!series || String(series.id) !== id || series.state !== "active") throw new Error("Check this MangaBaka link.");
        return series;
    }

    async getSearchResults(query: SearchRequest, metadata: unknown) {
        const term = query.title?.trim() ?? "";
        const page = typeof metadata === "number" ? metadata : 1;
        const direct = /^(?:https:\/\/mangabaka\.org\/(?:series|manga|manhwa|manhua|novel|oel|other)\/|#)(\d+)(?:[/?#].*)?$/.exec(term);
        const mature = await this.state.retrieve("mature") === true;
        const result = direct?.[1] ? { data: [await this.series(direct[1])], pagination: undefined }
            : term ? await this.request<Series[]>("/v2/series/search?q=" + encodeURIComponent(term)
                + "&page=" + page + "&limit=20" + (mature ? "" : "&content_rating=safe&content_rating=suggestive")) : undefined;
        const results = (result?.data ?? []).filter(s => s.state === "active" &&
            (mature || ["safe", "suggestive"].includes(s.content_rating))).map(s => App.createPartialSourceManga({
                mangaId: String(s.id), title: titles(s)[0]!, image: s.cover?.x350 ?? "",
                subtitle: [s.type, s.published?.start_date?.slice(0, 4), "#" + s.id].filter(Boolean).join(" · ")
            }));
        return App.createPagedResults({ results, metadata: result?.pagination?.next ? page + 1 : undefined });
    }

    async getMangaDetails(id: string) {
        const s = await this.series(id);
        return App.createSourceManga({ id, mangaInfo: App.createMangaInfo({
            titles: titles(s), image: s.cover?.x350 ?? "", status: s.status ?? "Unknown",
            desc: s.description ?? "MangaBaka"
        }) });
    }

    private async entry(id: string) {
        const item = (await this.request<Entry>(libraryPath(id)))?.data;
        if (item && (String(item.series_id) !== id || !statuses.includes(item.state)
            || !(item.progress_chapter === null || Number.isFinite(item.progress_chapter)))) {
            throw new Error("Unexpected MangaBaka library entry");
        }
        return item;
    }

    private async save(id: string, changes: object, create = false) {
        const result = await this.request<boolean>(libraryPath(id), create ? "POST" : "PATCH", changes);
        if (result?.data !== true) throw new Error("MangaBaka did not confirm the update.");
    }

    async getMangaProgress(mangaId: string) {
        const item = await this.entry(mangaId);
        if (!item) return undefined;
        return App.createMangaProgress({
            mangaId, lastReadChapterNumber: item.progress_chapter ?? 0,
            trackedListName: item.state, userRating: item.rating ?? undefined
        });
    }

    async getMangaProgressManagementForm(id: string) {
        const item = await this.entry(id);
        const current = item?.progress_chapter ?? 0;
        const status = item?.state ?? "plan_to_read";
        const privacy = item?.is_private ?? true;
        const binding = (initial: unknown) => App.createDUIBinding({ get: async () => initial });
        return App.createDUIForm({
            sections: async () => [App.createDUISection({
                id: "entry", header: item ? "Update MangaBaka" : "Add to MangaBaka", isHidden: false,
                rows: async () => [
                    App.createDUISelect({ id: "state", label: "Status", options: statuses,
                        allowsMultiselect: false, value: binding([status]),
                        labelResolver: async value => value.replace(/_/g, " ") }),
                    App.createDUIInputField({ id: "chapter", label: "Chapter", value: binding(String(current)) }),
                    App.createDUISwitch({ id: "private", label: "Private", value: binding(privacy) })
                ]
            })],
            onSubmit: async values => {
                const state = (Array.isArray(values.state) ? values.state[0] : values.state) ?? status;
                const chapter = Number(values.chapter ?? current);
                const isPrivate = values.private ?? privacy;
                if (!statuses.includes(state) || typeof isPrivate !== "boolean" || !Number.isFinite(chapter)
                    || chapter < 0 || chapter > 10000 || String(values.chapter ?? current).trim() === "") {
                    throw new Error("Check the status, chapter and privacy settings.");
                }
                const changes: Partial<Entry> = {};
                if (!item || state !== status) changes.state = state;
                if (!item || chapter !== current) changes.progress_chapter = chapter;
                if (!item || privacy !== isPrivate) changes.is_private = isPrivate;
                if (Object.keys(changes).length) await this.save(id, changes, !item);
            }
        });
    }

    async processChapterReadActionQueue(queue: TrackerActionQueue) {
        for (const action of await queue.queuedChapterReadActions()) {
            const { mangaId, chapterNumber } = action;
            try {
                if (Number.isFinite(chapterNumber) && chapterNumber > 0 && chapterNumber <= 10000) {
                    const item = await this.entry(mangaId);
                    if (!item) throw new Error("Add this title to MangaBaka first.");
                    if (chapterNumber > (item.progress_chapter ?? 0)) {
                        const changes: Partial<Entry> = { progress_chapter: chapterNumber };
                        if (["plan_to_read", "paused", "considering"].includes(item.state)) changes.state = "reading";
                        await this.save(mangaId, changes);
                    }
                }
            } catch {
                await queue.retryChapterReadAction(action);
                continue;
            }
            await queue.discardChapterReadAction(action);
        }
    }
}
