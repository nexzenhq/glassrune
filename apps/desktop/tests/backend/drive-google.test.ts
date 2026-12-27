import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { GoogleAuth } from "../../src/bun/backend/drive/auth";
import { DriveClient } from "../../src/bun/backend/drive/client";

const SCOPE = "https://www.googleapis.com/auth/drive.file";
const realFetch = globalThis.fetch;
const google = vi.fn<(url: string, init: RequestInit) => Response>();

beforeEach(() => {
	google.mockReset();
	vi.stubGlobal("fetch", async (url: string, init: RequestInit) => google(url, init));
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

function signInWith(browser: (consent: URL) => void) {
	let saved: string | null = null;
	const vault = {
		get: async () => saved,
		set: async (token: string) => {
			saved = token;
		},
		delete: async () => {
			saved = null;
		},
	};
	const auth = new GoogleAuth({ id: "client", secret: undefined }, vault, (url) =>
		browser(new URL(url)),
	);
	return { done: auth.signIn(new AbortController().signal), vault };
}

const tokens = (scope: string) =>
	Response.json({ access_token: "a", refresh_token: "r", expires_in: 3600, scope });

/** What the browser does once the user agreed. */
async function comeBack(consent: URL, state = consent.searchParams.get("state") ?? "") {
	const back = new URL(consent.searchParams.get("redirect_uri") ?? "");
	back.search = new URLSearchParams({ code: "code", state }).toString();
	return realFetch(back);
}

describe("signing in", () => {
	test("keeps the refresh token, and ignores a request with the wrong state", async () => {
		google.mockImplementation(() => tokens(SCOPE));
		const forged = Promise.withResolvers<number>();
		const { done, vault } = signInWith((consent) => {
			void comeBack(consent, "forged").then(({ status }) => {
				forged.resolve(status);
				return comeBack(consent);
			});
		});
		await done;
		expect(await forged.promise).toBe(404);
		expect(await vault.get()).toBe("r");
		const sent = google.mock.calls[0]?.[1].body as URLSearchParams;
		expect(sent.get("code_verifier")).toHaveLength(43);
	});

	test("fails when the user did not tick the Drive permission", async () => {
		google.mockImplementation(() => tokens("openid"));
		const { done, vault } = signInWith((consent) => void comeBack(consent));
		await expect(done).rejects.toThrow("not given access");
		expect(await vault.get()).toBeNull();
	});
});

test("requests get a new token after a 401 and try again when Google is busy", async () => {
	vi.useFakeTimers();
	google
		.mockReturnValueOnce(new Response(null, { status: 401 }))
		.mockReturnValueOnce(new Response(null, { status: 429 }))
		.mockReturnValueOnce(new Response("hello"));
	const accessToken = vi.fn(async () => "token");
	const download = new DriveClient({ accessToken }).download("id");
	await vi.runAllTimersAsync();
	expect(Buffer.from(await download).toString()).toBe("hello");
	expect(accessToken).toHaveBeenNthCalledWith(2, { isRejected: true });
});
