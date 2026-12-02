import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";

const port = 8080;
const root = new URL("./bundles/", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("versioning.json", root), "utf8"));
const files = new Map([
    ["/", ["index.html", "text/html; charset=utf-8"]],
    ["/index.html", ["index.html", "text/html; charset=utf-8"]],
    ["/versioning.json", ["versioning.json", "application/json; charset=utf-8"]],
]);
for (const { id, icon } of manifest.sources) {
    if (!/^\w+$/.test(id) || !/^[\w-]+\.png$/i.test(icon)) throw new Error("Invalid extension manifest.");
    const script = `${id}/source.js`;
    const image = `${id}/includes/${icon}`;
    files.set(`/${script}`, [script, "text/javascript; charset=utf-8"]);
    files.set(`/${image}`, [image, "image/png"]);
}

createServer(async (request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
        response.writeHead(405, { Allow: "GET, HEAD" }).end();
        return;
    }
    const file = files.get(request.url?.split("?", 1)[0]);
    if (!file) {
        response.writeHead(404).end();
        return;
    }

    try {
        const buffer = await readFile(new URL(file[0], root));
        response.writeHead(200, { "Content-Type": file[1], "Content-Length": buffer.length });
        response.end(request.method === "HEAD" ? undefined : buffer);
    } catch (error) {
        response.writeHead(error.code === "ENOENT" ? 404 : 500).end();
    }
}).listen(port, "0.0.0.0", () => {
    for (const connection of Object.values(networkInterfaces()).flat()) {
        if (connection?.family === "IPv4" && !connection.internal) {
            console.log(`Paperback repository URL on ${connection.address}: http://${connection.address}:${port}/`);
        }
    }
    console.log(`Test from this PC at http://127.0.0.1:${port}/versioning.json`);
});
