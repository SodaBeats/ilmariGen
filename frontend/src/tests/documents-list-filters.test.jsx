import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureApiClient } from "../lib/api.js";
import { documentsApi } from "../features/documents/api/documents.api.js";

const jsonResponse = (status, body) =>
  new Response(JSON.stringify(body), { status });

const EMPTY_PAGE = { documents: [], totalDocuments: 0 };

describe("documents.api — list query params", () => {
  let fetchMock;

  beforeEach(() => {
    fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse(200, EMPTY_PAGE));
    vi.stubGlobal("fetch", fetchMock);
    configureApiClient({
      getAccessToken: () => "test-token",
      refresh: async () => null,
      onUnauthorized: () => {},
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // Parse just the query string — robust whether or not VITE_BACKEND_HOST
  // resolved in this test environment.
  const sentParams = () => {
    const url = fetchMock.mock.calls[0][0];
    expect(url).toMatch(/\/api\/documents\?/);
    return new URLSearchParams(url.slice(url.indexOf("?") + 1));
  };

  it("sends only pagination when no filters are given", async () => {
    await documentsApi.list();

    const params = sentParams();
    expect(params.get("limit")).toBe("5");
    expect(params.get("offset")).toBe("0");
    expect(params.has("search")).toBe(false);
    expect(params.has("type")).toBe(false);
    expect(params.has("sort")).toBe(false);
  });

  it("trims the search term and drops a whitespace-only one", async () => {
    await documentsApi.list(0, { search: "  bio  " });
    expect(sentParams().get("search")).toBe("bio");

    fetchMock.mockClear();
    await documentsApi.list(0, { search: "   " });
    expect(sentParams().has("search")).toBe(false);
  });

  it("passes type and sort through verbatim", async () => {
    await documentsApi.list(0, { type: "pdf", sort: "oldest" });

    const params = sentParams();
    expect(params.get("type")).toBe("pdf");
    expect(params.get("sort")).toBe("oldest");
  });

  it("maps page to offset in pages of 5", async () => {
    await documentsApi.list(2, { search: "bio" });

    const params = sentParams();
    expect(params.get("offset")).toBe("10");
    expect(params.get("limit")).toBe("5");
    expect(params.get("search")).toBe("bio");
  });
});
