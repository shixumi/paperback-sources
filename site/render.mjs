import { readFile, writeFile } from "node:fs/promises";
import { load } from "cheerio";

const bundles = new URL("../bundles/", import.meta.url);
const index = new URL("index.html", bundles);
const [generated, template, manifestText] = await Promise.all([
    readFile(index, "utf8"),
    readFile(new URL("./index.html", import.meta.url), "utf8"),
    readFile(new URL("versioning.json", bundles), "utf8"),
]);
const installLink = load(generated)('a[href^="paperback://addRepo?"]').first().attr("href");
const { sources } = JSON.parse(manifestText);
const page = load(template);

if (installLink) {
    page("#install").attr("href", installLink);
} else {
    page("#install").remove();
}

for (const { id, name, icon, version } of sources) {
    const row = page(`[data-source="${id}"]`);
    if (row.length !== 1) throw new Error(`Missing install page entry for ${id}`);
    row.find("h3").text(name);
    row.find("img").attr("src", `./${id}/includes/${icon}`);
    row.find(".version").text(version);
    const badge = { schemaVersion: 1, label: "published", message: version, color: "386d63" };
    await writeFile(new URL(`${id}/published.json`, bundles), JSON.stringify(badge));
}

await writeFile(index, page.html());
