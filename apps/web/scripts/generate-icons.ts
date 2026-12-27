// Draws the PNG and ICO icons in public/ from public/favicon.svg, which is a copy
// of the app icon in apps/desktop/assets/icon.
// Usage: bun run generate:icons
import { join } from "node:path";
import sharp from "sharp";

const PUBLIC_DIR = join(import.meta.dirname, "../public");

// The icon is an 824px tile inside a 1024px canvas. The web wants the tile alone.
const TILE = { offset: 100, size: 824 };
const ICO_SIZES = [16, 32, 48];

const source = await Bun.file(join(PUBLIC_DIR, "favicon.svg")).text();
const rounded = source.replace(
	'width="1024" height="1024" viewBox="0 0 1024 1024"',
	`width="${TILE.size}" height="${TILE.size}" viewBox="${TILE.offset} ${TILE.offset} ${TILE.size} ${TILE.size}"`,
);
// iOS and Android launchers cut their own shape, so those icons fill the corners.
const square = rounded.replaceAll(/ rx="18[35]"/g, "");

const renderPng = (svg: string, size: number) =>
	sharp(Buffer.from(svg), { density: (72 * size) / TILE.size })
		.resize(size, size, { fit: "contain", background: "transparent" })
		.png({ compressionLevel: 9 })
		.toBuffer();

/** Packs PNGs into one ICO: a 6 byte header, a 16 byte entry for each, then the images. */
const encodeIco = (images: { size: number; png: Buffer }[]) => {
	const header = Buffer.alloc(6 + 16 * images.length);
	header.writeUInt16LE(1, 2);
	header.writeUInt16LE(images.length, 4);
	let offset = header.length;
	for (const [index, { size, png }] of images.entries()) {
		const entry = 6 + 16 * index;
		header.writeUInt8(size, entry);
		header.writeUInt8(size, entry + 1);
		header.writeUInt16LE(1, entry + 4);
		header.writeUInt16LE(32, entry + 6);
		header.writeUInt32LE(png.length, entry + 8);
		header.writeUInt32LE(offset, entry + 12);
		offset += png.length;
	}
	return Buffer.concat([header, ...images.map(({ png }) => png)]);
};

const layers = ICO_SIZES.map(async (size) => ({
	size,
	png: await renderPng(rounded, size),
}));
const icons = {
	"favicon.ico": encodeIco(await Promise.all(layers)),
	"apple-touch-icon.png": await renderPng(square, 180),
	"favicons/android-chrome-192x192.png": await renderPng(rounded, 192),
	"favicons/android-chrome-512x512.png": await renderPng(rounded, 512),
	"favicons/android-chrome-512x512-maskable.png": await renderPng(square, 512),
};

for (const [file, data] of Object.entries(icons)) {
	await Bun.write(join(PUBLIC_DIR, file), data);
	console.log(`Wrote public/${file} (${Math.round(data.length / 1024)} KB)`);
}
