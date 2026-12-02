const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const cheerio = require('cheerio');

const bundles = new URL('../bundles/', require('node:url').pathToFileURL(__filename));
const read = (path) => readFileSync(new URL(path, bundles));
const json = (value) => ({ status: 200, headers: {}, data: JSON.stringify(value) });
const html = (data) => ({ status: 200, headers: {}, data });
const plain = (value) => structuredClone(value);

function loadSource(id, route) {
    const store = new Map();
    let now = Date.now();
    class TestDate extends Date {
        static now() { return now; }
    }
    const identityFactories = [
        'Request', 'Cookie', 'PagedResults', 'PartialSourceManga', 'SourceManga', 'MangaInfo',
        'Chapter', 'ChapterDetails', 'TagSection', 'Tag', 'DUIInputField', 'DUIBinding', 'DUISection',
        'DUIForm', 'DUINavigationButton', 'DUISelect', 'DUISwitch',
    ];
    const app = {
        ...Object.fromEntries(identityFactories.map((name) => [`create${name}`, (value) => value])),
        createSourceStateManager: () => ({
            retrieve: async (key) => store.get(key),
            store: async (key, value) => store.set(key, value),
        }),
        createRequestManager: (options) => ({
            ...options,
            getDefaultUserAgent: async () => 'Paperback 0.8 test',
            schedule: async (request) => ({ request, ...await route(new URL(request.url), request) }),
        }),
    };
    const context = { App: app, Date: TestDate };
    runInNewContext(read(`${id}/source.js`).toString('utf8'), context, { filename: `${id}/source.js` });
    return {
        source: new context.Sources[id](cheerio),
        reopen: () => new context.Sources[id](cheerio),
        advance: (ms) => { now += ms; },
    };
}

function search(includedTags = [], title = '') {
    return { title, includedTags, excludedTags: [] };
}

async function setPreferredGroup(source, name) {
    const [settings] = await (await source.getSourceMenu()).rows();
    const sections = await settings.form.sections();
    const [group] = await sections.find(({ id }) => id === 'reading').rows();
    await group.value.set(name);
}

test('the manifest ships the expected Paperback 0.8 sources and capabilities', () => {
    const manifest = JSON.parse(read('versioning.json'));
    assert.deepEqual(manifest.builtWith, { toolchain: '0.8.7', types: '0.8.7' });
    const sources = new Map(manifest.sources.map((source) => [source.id, source]));
    const expected = new Map([
        ['Atsumaru', { site: 'https://atsu.moe', chapters: true }],
        ['Kagane', { site: 'https://kagane.moe', chapters: true }],
        ['ComixPreview', { site: 'https://comix.to', chapters: false }],
    ]);
    for (const [id, { site, chapters }] of expected) {
        const source = sources.get(id);
        assert.ok(source, `Installed source ID ${id} must remain available`);
        assert.equal(source.websiteBaseURL, site);
        assert.equal(Boolean(source.intents & 1), chapters);
        assert.match(source.version, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/);
        assert.ok(read(`${id}/source.js`).length > 0);
        assert.equal(read(`${id}/includes/${source.icon}`).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    }
});

const atsuManga = {
    id: 'test-title', title: 'Test title', status: 'Ongoing', isAdult: false,
    scanlators: [{ id: 'preferred', name: 'Reader’s Guild' }, { id: 'alternate', name: 'Other Group' }],
};
const atsuChapters = [
    { id: 'first-upload', number: 2, title: 'Chapter 2 (Season 1)', scanlationMangaId: 'preferred' },
    { id: 'other-upload', number: 2, title: 'Chapter 2 S1: A new start', scanlationMangaId: 'alternate' },
    { id: 'other-season', number: 2, title: 'Chapter 2 S2', scanlationMangaId: 'alternate' },
    { id: 'different-episode', number: 2, title: 'Ep. 1', scanlationMangaId: 'alternate' },
].map((chapter) => ({ ...chapter, createdAt: 1700000000000 }));

test('Atsumaru preserves filtered pagination and keeps title search working during filter outages', async () => {
    let filtersDown = true;
    const queries = [];
    const { source, reopen, advance } = loadSource('Atsumaru', (url) => {
        if (url.pathname === '/api/explore/availableFilters') {
            return filtersDown ? { status: 503, data: '', headers: {} } : json({
                genres: [{ id: '39', name: 'Action' }], types: [{ id: 'Manhwa', name: 'Manhwa' }],
                statuses: [{ id: 'Ongoing', name: 'Ongoing' }],
            });
        }
        assert.equal(url.pathname, '/collections/manga/documents/search');
        queries.push(url.searchParams);
        return json({ found: 40, hits: [{ document: { id: 'test-title', title: 'Test title', type: 'Manwha', isAdult: false } }] });
    });
    assert.deepEqual(plain(await source.getSearchTags()), []);
    const unfiltered = await source.getSearchResults(search([], 'Test title'));
    assert.equal(unfiltered.results[0].mangaId, 'test-title');
    assert.equal(queries[0].get('filter_by'), 'medium:=Comic && isAdult:=false');

    filtersDown = false;
    const filters = await source.getSearchTags();
    const tags = filters.flatMap((section) => section.tags);
    const first = await source.getSearchResults(search(tags));
    await source.getSearchResults(search(tags), first.metadata);
    const expected = 'medium:=Comic && isAdult:=false && type:=[`Manhwa`,`Manwha`] && genreIds:=39 && status:=[`Ongoing`]';
    assert.equal(queries[1].get('filter_by'), expected);
    assert.equal(queries[2].get('filter_by'), expected);
    assert.equal(queries[2].get('page'), '2');

    filtersDown = true;
    advance(2 * 60 * 60 * 1000);
    assert.deepEqual(plain(await reopen().getSearchTags()), plain(filters));
});

test('Atsumaru prefers matching translations without moving other seasons or changing IDs', async () => {
    const { source } = loadSource('Atsumaru', (url) => {
        switch (url.pathname) {
            case '/manga/test-title':
                return html(`window.mangaPage = ${JSON.stringify({ mangaPage: atsuManga })};`);
            case '/api/manga/allChapters':
                return json({ chapters: atsuChapters });
            case '/api/read/chapter':
                assert.equal(url.searchParams.get('chapterId'), 'first-upload');
                return json({ readChapter: { pages: [{ image: '/two.webp', number: 2 }, { image: '/one.webp', number: 1 }] } });
            default:
                throw new Error(`Unexpected Atsumaru URL ${url}`);
        }
    });
    await setPreferredGroup(source, 'Reader’s Guild');
    const chapters = plain(await source.getChapters('test-title'));
    assert.deepEqual(chapters.map(({ id, sortingIndex }) => [id, sortingIndex]), [
        ['other-upload', 1], ['first-upload', 2], ['other-season', 3], ['different-episode', 4],
    ]);
    const chapter = plain(await source.getChapterDetails('test-title', 'first-upload'));
    assert.equal(chapter.mangaId, 'test-title');
    assert.deepEqual(chapter.pages, ['https://cdn.atsu.moe/one.webp', 'https://cdn.atsu.moe/two.webp']);
});

test('Kagane converts chapter IDs and distinguishes missing chapters, outages, and verification', async () => {
    const { source } = loadSource('Kagane', (url, request) => {
        switch (url.pathname) {
            case '/api/v2/series/test-title':
                return json({ title: 'Test title', age_rating: 'Safe', translated_language: 'en' });
            case '/api/v2/series/test-title/books/index':
                return json({ count: 1, groups: [], fields: ['book_id', 'sort_no', 'chapter_no'], books: [['book-one', 1, '1']] });
            case '/api/integrity':
                return json({ token: 'fixture-only', exp: Date.now() / 1000 + 300 });
            case '/api/v2/books/book-one':
                assert.equal(request.headers['x-integrity-token'], 'fixture-only');
                return json({ access_token: 'fixture-page', cache_url: 'https://pages.kstatic.to', manifest: { pages: [{ page_no: 1, page_id: 'one', ext: 'webp' }] } });
            case '/api/v2/books/missing':
                return { status: 404, headers: {}, data: '{}' };
            case '/api/v2/books/outage':
                return { status: 503, headers: { server: 'cloudflare' }, data: '{}' };
            default:
                throw new Error(`Unexpected Kagane URL ${url}`);
        }
    });
    const chapters = await source.getChapters('test-title');
    assert.equal(chapters[0].id, 'book-one');
    const chapter = plain(await source.getChapterDetails('test-title', 'book-one'));
    assert.deepEqual(chapter.pages, ['https://pages.kstatic.to/api/v2/books/page/original/book-one/one.webp?token=fixture-page']);
    await assert.rejects(source.getChapterDetails('test-title', 'missing'), /no longer lists this chapter/);
    await assert.rejects(source.getChapterDetails('test-title', 'outage'), /temporarily unavailable/);

    const { source: challenged } = loadSource('Atsumaru', () => ({ status: 403, headers: { 'cf-mitigated': 'challenge' }, data: 'Just a moment' }));
    await assert.rejects(challenged.getMangaDetails('test-title'), /complete verification/);
    assert.equal((await challenged.getCloudflareBypassRequestAsync()).url, 'https://atsu.moe/manga/test-title');
});

test('Comix preview searches its public catalog and exposes the website link', async () => {
    const title = { hid: 'sample', title: 'Test title', type: 'manhwa', status: 'releasing' };
    const home = {
        '["manga","top",{"type":"trending"}]': [title],
        '["manga","top",{"type":"follows"}]': [title],
    };
    const { source } = loadSource('ComixPreview', (url) => {
        const queries = url.pathname === '/' ? home : { '["manga","detail","sample"]': title };
        return html(`<script id="initial-data" type="application/json">${JSON.stringify({ queries })}</script>`);
    });
    const filters = (await source.getSearchTags()).flatMap(({ tags }) => tags);
    const results = await source.getSearchResults(search(filters, 'Test title'));
    assert.equal(results.results.length, 1);
    assert.equal(results.results[0].mangaId, 'sample');
    const manga = await source.getMangaDetails('sample');
    assert.equal(manga.mangaInfo.additionalInfo['Comix website'], 'https://comix.to/title/sample');
    await assert.rejects(source.getChapters('sample'), /Open the Comix website/);
});
