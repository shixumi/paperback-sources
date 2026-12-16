const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const { runInNewContext } = require('node:vm');
const cheerio = require('cheerio');

const bundles = new URL('../bundles/', pathToFileURL(__filename));
const read = (path) => readFileSync(new URL(path, bundles));
const json = (value) => ({ status: 200, headers: {}, data: JSON.stringify(value) });
const html = (data) => ({ status: 200, headers: {}, data });
const plain = (value) => structuredClone(value);

function loadSource(id, route, initialState = [], parser = cheerio) {
    const store = new Map(initialState);
    const responseInterceptorErrors = [];
    let now = Date.now();
    class TestDate extends Date {
        static now() { return now; }
    }
    const identityFactories = [
        'Request', 'Cookie', 'PagedResults', 'PartialSourceManga', 'SourceManga', 'MangaInfo',
        'Chapter', 'ChapterDetails', 'TagSection', 'Tag', 'DUIInputField', 'DUIBinding', 'DUISection',
        'DUIForm', 'DUINavigationButton', 'DUISelect', 'DUISwitch', 'DUISecureInputField', 'MangaProgress',
        'DUIMultilineLabel',
    ];
    const app = {
        ...Object.fromEntries(identityFactories.map((name) => [`create${name}`, (value) => value])),
        createSourceStateManager: () => ({
            keychain: {
                retrieve: async (key) => store.get('secure:' + key),
                store: async (key, value) => store.set('secure:' + key, value),
            },
            retrieve: async (key) => store.get(key),
            store: async (key, value) => store.set(key, value),
        }),
        createRequestManager: (options) => ({
            ...options,
            getDefaultUserAgent: async () => 'Paperback 0.8 test',
            async schedule(request) {
                const outbound = await options.interceptor.interceptRequest(request);
                const response = await route(new URL(outbound.url), outbound);
                try {
                    return await options.interceptor.interceptResponse({ ...response, request: outbound });
                } catch (error) {
                    responseInterceptorErrors.push(error);
                    throw error;
                }
            },
        }),
    };
    const context = { App: app, Date: TestDate };
    runInNewContext(read(`${id}/source.js`).toString('utf8'), context, { filename: `${id}/source.js` });
    return {
        source: new context.Sources[id](parser),
        reopen: () => new context.Sources[id](parser),
        responseInterceptorErrors,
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
        ['MangaBaka', { site: 'https://mangabaka.org', chapters: false }],
        ['Atsumaru', { site: 'https://atsu.moe', chapters: true }],
        ['Kagane', { site: 'https://kagane.moe', chapters: true }],
        ['MangaDot', { site: 'https://mangadot.to', chapters: true }],
        ['ComixPreview', { site: 'https://comix.to', chapters: false }],
    ]);
    assert.deepEqual(manifest.sources.map(({ id }) => id).sort(), [...expected.keys()].sort());
    for (const [id, { site, chapters }] of expected) {
        const source = sources.get(id);
        assert.ok(source, `Installed source ID ${id} must remain available`);
        assert.equal(source.websiteBaseURL, site);
        assert.equal(Boolean(source.intents & 1), chapters);
        if (id === 'MangaBaka') assert.equal(source.intents, 2 | 32);
        assert.match(source.version, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/);
        assert.ok(read(`${id}/source.js`).length > 0);
        assert.equal(read(`${id}/includes/${source.icon}`).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    }
});

test('the install page shows the versions and icons from its bundle manifest', () => {
    const { sources } = JSON.parse(read('versioning.json'));
    const homepage = cheerio.load(read('index.html').toString('utf8'));
    assert.equal(homepage('[data-source]').length, sources.length);
    for (const { id, name, version, icon } of sources) {
        const row = homepage(`[data-source="${id}"]`);
        assert.equal(row.find('h3').text(), name);
        assert.equal(row.find('.version').text(), version);
        const iconPath = row.find('img').attr('src');
        assert.equal(iconPath, `./${id}/includes/${icon}`);
        assert.ok(read(iconPath).length > 0);
        const badge = JSON.parse(read(`${id}/published.json`));
        assert.equal(badge.schemaVersion, 1);
        assert.equal(badge.message, version);
    }
});

test('the generated Pages link installs the repository under its GitHub project URL', {
    skip: !process.env.GITHUB_REPOSITORY,
}, () => {
    const [owner, repository] = process.env.GITHUB_REPOSITORY.split('/');
    const homepage = cheerio.load(read('index.html').toString('utf8'));
    const href = homepage('a[href^="paperback://addRepo?"]').first().attr('href');
    assert.ok(href, 'The generated homepage must provide a Paperback install link');
    assert.equal(new URL(href).searchParams.get('url'), `https://${owner}.github.io/${repository}`);
});

const atsuManga = {
    id: 'test-title', title: 'Test title', status: 'Ongoing', isAdult: false,
    scanlators: [{ id: 'preferred', name: 'Reader’s Guild' }, { id: 'alternate', name: 'Other Group' }],
};
const atsuChapters = [
    { id: 'first-upload', number: 2, title: 'Chapter 2 (Season 1)', scanlationMangaId: 'preferred' },
    { id: 'other-upload', number: 2, title: 'Episode 2 S1: A new start', scanlationMangaId: 'alternate' },
    { id: 'other-season', number: 2, title: 'Chapter 2 S2', scanlationMangaId: 'alternate' },
    { id: 'different-episode', number: 2, title: 'Ep. 1', scanlationMangaId: 'alternate' },
].map((chapter) => ({ ...chapter, createdAt: 1700000000000 }));

test('Atsumaru preserves filtered pagination and keeps title search working during filter outages', async () => {
    let filtersDown = true;
    let filterRequests = 0;
    const queries = [];
    const { source, reopen, advance } = loadSource('Atsumaru', (url) => {
        if (url.pathname === '/api/explore/availableFilters') {
            filterRequests++;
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
    assert.equal(filterRequests, 2);
    assert.equal(filters.length, 3);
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
    assert.equal(filterRequests, 3, 'An expired filter cache must try to refresh before falling back');
});

test('Atsumaru includes adult titles only after opting in and preserves their detail rating', async () => {
    const safe = { id: 'safe-fixture', title: 'Safe fixture', isAdult: false };
    const adult = { id: 'adult-fixture', title: 'Adult fixture', isAdult: true, mbContentRating: 'Erotica' };
    const queries = [];
    const { source, reopen } = loadSource('Atsumaru', (url) => {
        switch (url.pathname) {
            case '/collections/manga/documents/search':
                queries.push(url.searchParams);
                return json({ found: 40, hits: [safe, adult].map((document) => ({ document })) });
            case '/api/home2/recentlyUpdated':
                queries.push(url.searchParams);
                return json({ items: Array.from({ length: 20 }, (_, index) => index === 0 ? adult : safe) });
            case '/manga/adult-fixture':
                return html(`window.mangaPage = ${JSON.stringify({ mangaPage: adult })};`);
            default:
                throw new Error(`Unexpected Atsumaru URL ${url}`);
        }
    });
    async function setting(instance) {
        const [menu] = await (await instance.getSourceMenu()).rows();
        const sections = await menu.form.sections();
        const [toggle] = await sections.find(({ id }) => id === 'content').rows();
        return toggle.value;
    }

    const toggle = await setting(source);
    assert.equal(await toggle.get(), false);
    const query = search([{ id: 'status:Ongoing', label: 'Ongoing' }], 'fixture');
    const safeSearch = await source.getSearchResults(query);
    const safeBrowse = await source.getViewMoreItems('recentlyUpdated');
    assert.deepEqual(Array.from(safeSearch.results, ({ mangaId }) => mangaId), ['safe-fixture']);
    assert.equal(safeBrowse.results.some(({ mangaId }) => mangaId === 'adult-fixture'), false);
    assert.match(queries[0].get('filter_by'), /isAdult:=false/);
    assert.equal(queries[1].get('contentRatings'), 'Safe,Suggestive');

    await toggle.set(true);
    const reopened = reopen();
    assert.equal(await (await setting(reopened)).get(), true);
    const mixedSearch = await reopened.getSearchResults(query, safeSearch.metadata);
    const mixedBrowse = await reopened.getViewMoreItems('recentlyUpdated', safeBrowse.metadata);
    assert.deepEqual(Array.from(mixedSearch.results, ({ mangaId }) => mangaId), ['safe-fixture', 'adult-fixture']);
    assert.equal(mixedBrowse.results[0].mangaId, 'adult-fixture');
    assert.equal(queries[2].get('filter_by'), 'medium:=Comic && status:=[`Ongoing`]');
    assert.equal(queries[2].get('page'), '2');
    assert.equal(queries[3].get('contentRatings'), 'Safe,Suggestive,Erotica,Pornographic');
    assert.equal(queries[3].get('offset'), '20');
    assert.equal((await reopened.getMangaDetails('adult-fixture')).mangaInfo.hentai, true);

    await (await setting(reopened)).set(false);
    const resetSearch = await reopened.getSearchResults(query);
    assert.deepEqual(Array.from(resetSearch.results, ({ mangaId }) => mangaId), ['safe-fixture']);
});

test('Atsumaru keeps upload order and IDs when group filtering is off', async () => {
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
    const [menu] = await (await source.getSourceMenu()).rows();
    const [, toggle] = await (await menu.form.sections()).find(section => section.id === 'reading').rows();
    await toggle.value.set(false);
    await setPreferredGroup(source, 'Reader’s Guild');
    const chapters = plain(await source.getChapters('test-title'));
    assert.deepEqual(chapters.map(({ id, sortingIndex }) => [id, sortingIndex]), [
        ['first-upload', 1], ['other-upload', 2], ['other-season', 3], ['different-episode', 4],
    ]);
    const chapter = plain(await source.getChapterDetails('test-title', 'first-upload'));
    assert.equal(chapter.mangaId, 'test-title');
    assert.deepEqual(chapter.pages, ['https://cdn.atsu.moe/one.webp', 'https://cdn.atsu.moe/two.webp']);
});

test('Atsumaru filters by group, fills gaps, and opens hidden uploads by ID', async () => {
    const extra = [
        { id: 'unnumbered-extra', number: 0, title: 'Extra', scanlationMangaId: 'another' },
        { id: 'fallback-one', number: 3.5, title: 'Chapter 3.5', scanlationMangaId: 'alternate' },
        { id: 'fallback-two', number: 3.5, title: 'Ep. 3.5', scanlationMangaId: 'another' },
        { id: 'separate-part', number: 3.5, title: 'Chapter 3.5 Part 2', scanlationMangaId: 'another' },
        { id: 'author-review', number: 3.5, title: 'Episode 3.5 {Author Review}', scanlationMangaId: 'another' },
        { id: 'next-chapter', number: 4, title: 'Chapter 4', scanlationMangaId: 'alternate' },
        { id: 'arc-one', number: 4, title: 'Chapter 4 Story Arc (Part 1)', scanlationMangaId: 'preferred' },
        { id: 'chapter-five', number: 5, title: 'Chapter 5', scanlationMangaId: 'alternate' },
        { id: 'arc-two', number: 5, title: 'Chapter 5 Story Arc (Part 2)', scanlationMangaId: 'preferred' },
        { id: 'split-one', number: 6, title: 'Chapter 6 Split Release (Part 1)', scanlationMangaId: 'preferred' },
        { id: 'split-two', number: 6, title: 'Chapter 6 Split Release (Part 2)', scanlationMangaId: 'preferred' },
        { id: 'seven', number: 7, title: 'Chapter 7', scanlationMangaId: 'preferred' },
        { id: 'seven-a', number: 7, title: 'Chapter 7: Dawn', scanlationMangaId: 'alternate' },
        { id: 'seven-b', number: 7, title: 'Chapter 7: Dusk', scanlationMangaId: 'another' },
    ].map((chapter) => ({ ...chapter, createdAt: 1700000000000 }));
    const uploads = [extra[0], atsuChapters[0], atsuChapters[2], atsuChapters[1], atsuChapters[3], ...extra.slice(1)];
    const { source, reopen } = loadSource('Atsumaru', (url) => {
        switch (url.pathname) {
            case '/manga/test-title':
                return html(`window.mangaPage = ${JSON.stringify({ mangaPage: atsuManga })};`);
            case '/api/manga/allChapters':
                return json({ chapters: uploads });
            case '/api/read/chapter':
                assert.equal(url.searchParams.get('chapterId'), 'other-upload');
                return json({ readChapter: { pages: [{ image: '/one.webp', number: 1 }] } });
            default:
                throw new Error(`Unexpected Atsumaru URL ${url}`);
        }
    });

    const ids = async (extension) => plain(await extension.getChapters('test-title')).map(({ id }) => id);
    const [settings] = await (await source.getSourceMenu()).rows();
    const sections = await settings.form.sections();
    const [, onlyPreferred] = await sections.find(({ id }) => id === 'reading').rows();
    assert.equal(onlyPreferred.id, 'one_version_per_chapter');
    assert.equal(await onlyPreferred.value.get(), true);
    const fallback = [
        'unnumbered-extra', 'other-upload', 'other-season', 'different-episode', 'fallback-one',
        'separate-part', 'author-review', 'next-chapter', 'chapter-five', 'split-one', 'split-two',
        'seven', 'seven-a', 'seven-b',
    ];
    const indices = async () => plain(await source.getChapters('test-title')).map(row => row.sortingIndex);
    const order = fallback.map((_, index) => index + 1);
    assert.deepEqual(await indices(), order);
    assert.deepEqual(await ids(source), fallback);
    await setPreferredGroup(source, 'Other Group, Reader’s Guild');
    assert.deepEqual(await ids(source), fallback);
    await setPreferredGroup(source, 'Missing, READER’S GUILD , Other Group');
    const expected = [
        'unnumbered-extra', 'first-upload', 'other-season', 'different-episode', 'fallback-one',
        'separate-part', 'author-review', 'arc-one', 'arc-two', 'split-one', 'split-two',
        'seven', 'seven-a', 'seven-b',
    ];
    assert.deepEqual(await indices(), order);
    assert.deepEqual(await ids(source), expected);
    const restarted = reopen();
    assert.deepEqual(await ids(restarted), expected);
    const chapter = plain(await reopen().getChapterDetails('test-title', 'other-upload'));
    assert.deepEqual(chapter.pages, ['https://cdn.atsu.moe/one.webp']);

    await setPreferredGroup(source, 'Group unavailable on this title');
    assert.deepEqual(await ids(source), fallback);
    await onlyPreferred.value.set(false);
    assert.deepEqual(await ids(reopen()), uploads.map(({ id }) => id));
});

function atsuFixture(rows) {
    const chapters = rows.map(([id, number, title, scanlationMangaId, index]) =>
        ({ id, number, title, scanlationMangaId, index, createdAt: 1700000000000 }));
    return loadSource('Atsumaru', url => {
        if (url.pathname === '/manga/test-title') return html(`window.mangaPage = ${JSON.stringify({ mangaPage: atsuManga })};`);
        if (url.pathname === '/api/manga/allChapters') return json({ chapters });
        throw new Error('Unexpected request');
    }).source;
}

test('Atsumaru checks relative numbers, secondary labels and ambiguous seasons', async () => {
    const source = atsuFixture([

        ['regular', 14, 'Chapter 14', 'preferred'],
        ['summary', 14, '14th Anniversary Story Summary', 'alternate'],
        ['normal', 34, 'Chapter 34', 'alternate'],
        ['repeat', 34, 'Chapter 34 Ep. 34', 'preferred'],
        ['conflict', 34, 'Chapter 34 Ep. 33', 'alternate'],
        ['s1', 35, 'Chapter 1 S1', 'preferred'],
        ['s2', 35, 'Chapter 1 S2', 'preferred'],
        ['unknown', 35, 'Ep. 1', 'alternate'],
        ['finale', 725, 'Ep. 443 - Finale (45)', 'alternate'],
        ['relative', 725, 'Chapter 443 S3', 'preferred'],
        ['different', 725, 'Chapter 442 S3', 'alternate'],
    ]);
    await setPreferredGroup(source, 'Reader’s Guild');
    assert.deepEqual(plain(await source.getChapters('test-title')).map(row => row.id),
        ['regular', 'summary', 'repeat', 'conflict', 's1', 's2', 'unknown', 'relative', 'different']);
});

test('Atsumaru protects compact parts and requires extra evidence for ambiguous subtitles', async () => {
    for (const [suffix, index, expected] of [
        ['Part2', 59, 2], ['Pt2', 59, 2], ['Vol2', 59, 2], ['Special', 59, 2],
        ['Special Honor', 59, 1], ['Special Honor', 60, 2], ['Special Honor', undefined, 2],
    ]) {
        const source = atsuFixture([
            ['bare', 60, 'Chapter 60', 'preferred', 59],
            ['other', 60, 'Chapter 60: ' + suffix, 'alternate', index],
        ]);
        assert.equal((await source.getChapters('test-title')).length, expected, suffix);
    }
});

test('Atsumaru keeps tied teams consistent and counts releases without standard labels', async () => {
    const rows = [
        ['a1', 1, 'Chapter 1', 'preferred'], ['z1', 1, 'Chapter 1', 'alternate'],
        ['z2', 2, 'Chapter 2', 'preferred'], ['a2', 2, 'Chapter 2', 'alternate'],
    ];
    const ids = async source => plain(await source.getChapters('test-title')).map(row => row.id);
    assert.deepEqual(await ids(atsuFixture(rows)), ['z1', 'a2']);
    assert.deepEqual(await ids(atsuFixture([...rows, ['third', 3, 'The Return', 'preferred']])), ['a1', 'z2', 'third']);
});

test('Kagane Discover continues immediately after the first page', async () => {
    const { source } = loadSource('Kagane', (url) => {
        assert.match(url.pathname, /\/search\/series$/);
        const page = Number(url.searchParams.get('page'));
        const size = Number(url.searchParams.get('size'));
        const start = page * size;
        const end = Math.min(start + size, 25);
        return json({
            content: Array.from({ length: Math.max(0, end - start) }, (_, index) => {
                const number = start + index + 1;
                return { series_id: `series-${number}`, title: `Series ${number}` };
            }),
            last: end === 25,
        });
    });

    const first = await source.getViewMoreItems('popular');
    assert.equal(first.results.length, 20);
    const second = await source.getViewMoreItems('popular', first.metadata);
    assert.deepEqual(plain(second.results.map(({ mangaId }) => mangaId)),
        ['series-21', 'series-22', 'series-23', 'series-24', 'series-25']);
    assert.equal(second.metadata, undefined);
});

test('Kagane refreshes a stale reader session once and distinguishes missing chapters from outages', async () => {
    let tokenRequests = 0;
    let chapterRequests = 0;
    const { source } = loadSource('Kagane', (url, request) => {
        assert.equal(request.headers.referer, 'https://kagane.moe/');
        switch (url.pathname) {
            case '/api/v2/series/test-title':
                return json({ title: 'Test title', age_rating: 'Safe', translated_language: 'en' });
            case '/api/v2/series/test-title/books/index':
                return json({ count: 1, groups: [], fields: ['book_id', 'sort_no', 'chapter_no'], books: [['book-one', 1, '1']] });
            case '/api/integrity':
                tokenRequests++;
                return json({ token: `fixture-${tokenRequests}`, exp: Date.now() / 1000 + 300 });
            case '/api/v2/books/book-one':
                chapterRequests++;
                assert.equal(request.headers['x-integrity-token'], `fixture-${chapterRequests}`);
                if (chapterRequests === 1) return { status: 401, headers: {}, data: '{}' };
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
    assert.equal(chapterRequests, 2);
    assert.equal(tokenRequests, 2);
});

test('Kagane reports API challenges outside the response interceptor and retries after verification', async () => {
    const mirror = 'https://kagane.org/';
    const requests = [];
    let challenged = true;
    const { source, responseInterceptorErrors } = loadSource('Kagane', (url, request) => {
        requests.push(url.href);
        assert.equal(request.headers.referer, mirror);
        if (!challenged) return json({ title: 'Test title', age_rating: 'Safe' });
        return url.pathname === '/api/integrity'
            ? { status: 403, headers: { 'cf-mitigated': 'challenge' }, data: 'Just a moment' }
            : { status: 503, headers: { 'content-type': 'text/html' }, data: '<html><title>Just a moment</title></html>' };
    }, [['kagane_mirror', 'kagane.org']]);

    await assert.rejects(source.getChapterDetails('test-title', 'book-one'), /complete verification/);
    assert.deepEqual(requests, [`${mirror}api/integrity`]);
    await assert.rejects(source.getMangaDetails('test-title'), /complete verification/);
    assert.deepEqual(responseInterceptorErrors, []);
    assert.equal((await source.getCloudflareBypassRequestAsync()).url, mirror);

    challenged = false;
    assert.equal((await source.getMangaDetails('test-title')).id, 'test-title');
    assert.equal(requests.filter((url) => url === `${mirror}api/v2/series/test-title`).length, 2);
});

test('Comix preview searches its public catalog and exposes the website link', async () => {
    const title = { hid: 'sample', title: 'Test title', type: 'manhwa', status: 'releasing' };
    const finished = { ...title, hid: 'finished', status: 'finished' };
    const mangaTitle = { ...title, hid: 'manga', type: 'manga' };
    const home = {
        '["manga","top",{"type":"trending","days":1,"limit":50,"content_rating":["safe","suggestive"]}]': [title, finished],
        '["manga","top",{"type":"follows","days":1,"limit":50,"content_rating":["safe","suggestive"]}]': [title, mangaTitle],
    };
    const { source } = loadSource('ComixPreview', (url) => {
        const queries = url.pathname === '/' ? home : { '["manga","detail","sample"]': title };
        return html(`<script id="initial-data" type="application/json">${JSON.stringify({ queries })}</script>`);
    });
    const filters = (await source.getSearchTags()).flatMap(({ tags }) => tags);
    const selected = filters.filter(({ id }) => id === 'type:manhwa' || id === 'status:releasing');
    assert.equal(selected.length, 2);
    const results = await source.getSearchResults(search(selected, 'Test title'));
    assert.deepEqual(Array.from(results.results, ({ mangaId }) => mangaId), ['sample']);
    const manga = await source.getMangaDetails('sample');
    assert.equal(manga.mangaInfo.additionalInfo['Comix website'], 'https://comix.to/title/sample');
    await assert.rejects(source.getChapters('sample'), /Open the Comix website/);
});

test('Comix preview falls back to /home and reads scripts when the parser omits their text', async () => {
    const parser = {
        load(markup) {
            const page = cheerio.load(markup);
            return (selector) => {
                const selection = page(selector);
                if (selector === 'script#initial-data') selection.text = () => '';
                return selection;
            };
        },
    };
    const requests = [];
    const { source } = loadSource('ComixPreview', (url, request) => {
        requests.push(url.pathname);
        assert.equal(request.headers.accept, 'text/html');
        if (url.pathname === '/') return html('<html><body>Comix</body></html>');
        assert.equal(url.pathname, '/home');
        const queries = {
            '["manga","top",{"type":"trending","days":1}]': [{ hid: 'first', title: 'First & Second' }],
        };
        return html(`<script id="initial-data" type="application/json">${JSON.stringify({ queries })}</script>`);
    }, [], parser);

    const trending = await source.getViewMoreItems('trending');
    assert.deepEqual(Array.from(trending.results, ({ mangaId }) => mangaId), ['first']);
    const results = await source.getSearchResults(search([], 'First & Second'));
    assert.deepEqual(Array.from(results.results, ({ mangaId }) => mangaId), ['first']);
    await assert.rejects(source.getViewMoreItems('follows'), /public lists are unavailable/);
    assert.deepEqual(requests, ['/', '/home']);
});

test('MangaBaka search keeps credentials private and supports canonical links', async () => {
    const series = { id: 42, state: 'active', type: 'manga', content_rating: 'safe',
        titles: [{ language: 'en', title: 'A & B', is_primary: true }] };
    const { source } = loadSource('MangaBaka', (url, request) => {
        assert.equal(url.origin, 'https://api.mangabaka.org');
        assert.equal(request.headers['x-api-key'], undefined);
        if (url.pathname === '/v2/series/42') return json({ data: series });
        assert.equal(url.searchParams.get('q'), 'A & B');
        return json({ data: [series, { ...series, id: 43, content_rating: 'erotica' }], pagination: { next: 'next' } });
    }, [['secure:token', 'fixture']]);
    const page = await source.getSearchResults(search([], 'A & B'));
    assert.equal(page.metadata, 2);
    assert.equal(page.results.length, 1);
    assert.equal(page.results[0].title, 'A & B');
    const match = await source.getSearchResults(search([], 'https://mangabaka.org/manga/42/A-B'));
    assert.equal(match.results[0].mangaId, '42');
    assert.equal((await source.getMangaDetails('42')).mangaInfo.titles[0], 'A & B');
});

test('MangaBaka requires credentials and does not create an entry just by opening the form', async () => {
    const writes = [];
    const { source, reopen } = loadSource('MangaBaka', (url, request) => {
        assert.equal(request.headers['x-api-key'], 'fixture');
        assert.equal(url.pathname, '/v1/my/library/42');
        if (request.method === 'GET') return { status: 404 };
        writes.push([request.method, JSON.parse(request.data)]);
        return { ...json({ data: true }), status: 201 };
    });
    await assert.rejects(source.getMangaProgress('42'), /token/);
    const [token] = await (await source.getSourceMenu()).rows();
    await token.value.set(' fixture ');
    const form = await reopen().getMangaProgressManagementForm('42');
    assert.equal(await (await (await form.sections())[0].rows())[2].value.get(), true);
    assert.equal(writes.length, 0);
    await form.onSubmit({ state: ['reading'], chapter: '3.5' });
    assert.deepEqual(writes, [['POST', { state: 'reading', progress_chapter: 3.5, is_private: true }]]);
    await token.value.set('');
    await assert.rejects(source.getMangaProgress('42'), /token/);
});

test('MangaBaka preserves imported data, advances once and retries unconfirmed writes', async () => {
    const entry = { series_id: 42, state: 'paused', progress_chapter: 8, is_private: false, rating: 93 };
    const writes = [];
    const { source } = loadSource('MangaBaka', (_, request) => {
        if (request.method === 'GET') return json({ data: entry });
        const patch = JSON.parse(request.data);
        writes.push([request.method, patch]);
        if (patch.progress_chapter === 10) return { status: 429 };
        if (patch.progress_chapter === 9) return json({ data: false });
        Object.assign(entry, patch);
        return json({ data: true });
    }, [['secure:token', 'fixture']]);
    assert.equal((await source.getMangaProgress('42')).lastReadChapterNumber, 8);
    await (await source.getMangaProgressManagementForm('42')).onSubmit({ chapter: '8' });
    assert.equal(writes.length, 0);
    const retry = [], done = [];
    await source.processChapterReadActionQueue({
        queuedChapterReadActions: async () => [7, 8.5, 8.5, 9, 10].map(chapterNumber => ({ mangaId: '42', chapterNumber })),
        discardChapterReadAction: async a => done.push(a.chapterNumber),
        retryChapterReadAction: async a => retry.push(a.chapterNumber),
    });
    assert.deepEqual(writes, [
        ['PATCH', { progress_chapter: 8.5, state: 'reading' }],
        ['PATCH', { progress_chapter: 9 }],
        ['PATCH', { progress_chapter: 10 }],
    ]);
    assert.deepEqual(done, [7, 8.5, 8.5]);
    assert.deepEqual(retry, [9, 10]);
    assert.match(await lastSync(source), /PATCH HTTP 429/);
});

async function lastSync(source) {
    return (await (await source.getSourceMenu()).rows()).find(row => row.id === 'lastSync').value;
}

async function readFirstChapter(source) {
    const result = [];
    await source.processChapterReadActionQueue({
        queuedChapterReadActions: async () => [{ mangaId: '42', chapterNumber: 1 }],
        retryChapterReadAction: async () => result.push('retry'),
        discardChapterReadAction: async () => result.push('done'),
    });
    return result;
}

test('MangaBaka adds a missing linked title privately on chapter one and skips a repeat', async () => {
    let entry;
    const writes = [];
    const { source } = loadSource('MangaBaka', (url, request) => {
        assert.equal(url.pathname, '/v1/my/library/42');
        if (request.method === 'GET') return entry ? json({ data: entry }) : { status: 404 };
        const body = JSON.parse(request.data);
        writes.push([request.method, body]);
        entry = { series_id: 42, ...body };
        return { ...json({ data: true }), status: 201 };
    }, [['secure:token', 'fixture']]);
    assert.deepEqual(await readFirstChapter(source), ['done']);
    assert.match(await lastSync(source), /Added privately/);
    assert.deepEqual(await readFirstChapter(source), ['done']);
    assert.match(await lastSync(source), /Already at 1/);
    assert.deepEqual(writes, [['POST', { state: 'reading', is_private: true, progress_chapter: 1 }]]);
});

test('MangaBaka retries a rejected creation and only creates after a confirmed missing entry', async () => {
    for (const status of [401, 403, 404, 429, 500, 200]) {
        const calls = [];
        const { source } = loadSource('MangaBaka', (_, request) => {
            calls.push(request.method);
            return request.method === 'GET' ? { status, data: '{"data":null}' } : { status: 400 };
        }, [['secure:token', 'fixture']]);
        assert.deepEqual(await readFirstChapter(source), ['retry']);
        assert.deepEqual(calls, status === 404 ? ['GET', 'POST'] : ['GET']);
    }
});

test('MangaBaka reports queue failures without exposing transport errors or creating entries', async () => {
    const requests = [];
    const { source, reopen } = loadSource('MangaBaka', (_, request) => {
        requests.push(request.method);
        throw new Error('sensitive transport details');
    }, [['secure:token', 'fixture']]);
    assert.match(await lastSync(source), /No chapter received/);
    assert.deepEqual(await readFirstChapter(source), ['retry']);
    assert.deepEqual(requests, ['GET']);
    assert.match(await lastSync(reopen()), /Retry/);
    assert.doesNotMatch(await lastSync(reopen()), /sensitive|fixture/);
});

test('MangaDot paginates search and latest updates and opens title details', async () => {
    const manga = { id: 47, title: 'Example', photo: '/cover.webp', status: 'Ongoing' };
    const { source } = loadSource('MangaDot', url => {
        if (url.pathname === '/api/manga/47') return json({ manga });
        assert.equal(url.pathname, '/api/search');
        const params = url.searchParams;
        if (params.has('search')) assert.equal(params.get('search'), 'A & B');
        else assert.equal(params.get('sortBy'), 'latest');
        if (params.has('cursor')) {
            assert.equal(params.get('cursor'), 'next+/=');
            return json({ manga_list: [], pagination: {} });
        }
        return json({ manga_list: [manga], pagination: { next_cursor: 'next+/=' } });
    });
    for (const load of [m => source.getViewMoreItems('latest', m), m => source.getSearchResults(search([], 'A & B'), m)]) {
        const page = await load();
        assert.equal(page.results[0].image, 'https://mangadot.to/cover.webp');
        assert.equal(page.metadata, 'next+/=');
        assert.equal((await load(page.metadata)).metadata, undefined);
    }
    assert.equal((await source.getMangaDetails('47')).mangaInfo.titles[0], 'Example');
    assert.equal(source.getMangaShareUrl('47'), 'https://mangadot.to/manga/47');
});

function dotUpload(id, number, group, title = 'Chapter ' + number) {
    return { id, chapter_number: number, group_name: group, chapter_title: title, source: 'user', language: 'en' };
}

test('MangaDot gives the reader one sequence and resolves each exact upload after restart', async () => {
    const rows = [
        dotUpload(4, 2, 'Backup'), dotUpload(1, 1, 'Backup'), dotUpload(2, 1, 'First', 'Episode 1.0'),
        dotUpload(3, 2, 'Other'), dotUpload(5, 3, 'Backup'), dotUpload(6, 3, 'First', 'The Return'),
        { ...dotUpload(7, 4, 'Other'), groups: [{ name: 'Other' }, { name: 'Second' }] },
        dotUpload(8, 4, 'Backup'), { ...dotUpload(9, 1, 'First'), language: 'fr' },
    ];
    const { source, reopen } = loadSource('MangaDot', url => {
        if (url.pathname === '/api/manga/47/chapters/list') {
            assert.equal(url.searchParams.get('lang'), 'en');
            return json(rows);
        }
        const id = Number(url.pathname.match(/^\/api\/uploads\/(\d+)\/images$/)[1]);
        return json({ chapter: { id, manga_id: 47 }, next_chapter_id: 1, images: [{ url: '/' + id + '.webp' }] });
    });
    const ids = async reader => plain(await reader.getChapters('47')).map(c => c.id);
    assert.deepEqual(await ids(source), ['user:1', 'user:4', 'user:5', 'user:8']);
    await setPreferredGroup(source, ' FIRST, second ');
    const sequence = await ids(reopen());
    assert.deepEqual(sequence, ['user:2', 'user:4', 'user:6', 'user:7']);
    for (const id of sequence) {
        const details = await reopen().getChapterDetails('47', id);
        assert.deepEqual(plain(details.pages), ['https://mangadot.to/' + id.split(':')[1] + '.webp']);
    }
    const [settings] = await (await source.getSourceMenu()).rows();
    const [section] = await settings.form.sections();
    await (await section.rows())[1].value.set(false);
    assert.deepEqual(await ids(reopen()), ['user:2', 'user:1', 'user:4', 'user:3', 'user:6', 'user:5', 'user:7', 'user:8']);
});

test('MangaDot keeps extras, volumes and fractional chapters and rejects mismatched pages', async () => {
    const { source } = loadSource('MangaDot', url => url.pathname.endsWith('/list') ? json([
        dotUpload(1, 0, 'A'), dotUpload(2, 0, 'B', 'Bonus'), dotUpload(3, 0.5, 'A'),
        { ...dotUpload(4, 0, 'A'), volume_number: 2 },
    ]) : json({ chapter: { id: 1, manga_id: 99 }, images: [{ url: '/wrong.webp' }] }));
    assert.deepEqual(plain(await source.getChapters('47')).map(c => c.chapNum), [0, 0, 0, 0.5]);
    await assert.rejects(source.getChapterDetails('47', 'user:1'), /did not return pages/);
});
