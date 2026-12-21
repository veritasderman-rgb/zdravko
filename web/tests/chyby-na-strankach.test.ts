/**
 * Chyba databáze na serverové stránce: do logu nesmí jít e-mail ani hledaný text z parametrů dotazu,
 * stránka vrátí obecnou hlášku a redirect/notFound z Next fungují dál.
 */
import { format } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DrizzleQueryError } from "drizzle-orm";

const EMAIL = "test@example.com";
const QUERY = "smyšlený hledaný text";
const SECRET = "testovaci-tajemstvi-0123456789";

const mocks = vi.hoisted(() => ({
  withPoolDb: vi.fn(),
  requireSession: vi.fn(),
  requirePermission: vi.fn(),
  listComments: vi.fn(),
  getCode: vi.fn(),
  getDocumentBySlug: vi.fn(),
}));

vi.mock("@/db/pool", () => ({ withPoolDb: mocks.withPoolDb }));
vi.mock("@/db", async () => ({ db: {}, schema: await import("@/db/schema") }));
vi.mock("@/lib/auth", () => ({ requireSession: mocks.requireSession, requirePermission: mocks.requirePermission, getSession: vi.fn() }));
vi.mock("@/lib/queries", () => ({
  listComments: mocks.listComments,
  listDocumentsWithStats: async () => [],
  countPendingVerification: async () => 0,
  getCode: mocks.getCode,
  getDocumentBySlug: mocks.getDocumentBySlug,
}));

import { redirect } from "next/navigation";
import MyDataPage from "@/app/(web)/ochrana-udaju/sprava/page";
import CommentsPage from "@/app/(rt)/pripominky/page";
import CodePage from "@/app/(rt)/kody/[code]/page";
import DocumentPage from "@/app/(rt)/d/[slug]/page";
import { LOAD_ERROR } from "@/components/load-error";
import { signDataToken } from "@/lib/privacy-core";

/** Stejný tvar jako chyba z Drizzle nad Postgresem: dotaz, parametry a příčina s `detail`. */
function dbError(param: string) {
  const cause = Object.assign(new Error(`invalid input "${param}"`), { code: "22P02", detail: `Key (value)=(${param}).` });
  return new DrizzleQueryError('select * from "comments" where "body" ilike $1', [param], cause);
}

let log: ReturnType<typeof vi.spyOn>;
const logged = () => log.mock.calls.map((args: unknown[]) => format(...args)).join("\n");

const myData = () => MyDataPage({ params: Promise.resolve({}), searchParams: Promise.resolve({ t: signDataToken(SECRET, EMAIL) }) });
const comments = () => CommentsPage({ params: Promise.resolve({}), searchParams: Promise.resolve({ q: QUERY }) });

beforeEach(() => {
  vi.stubEnv("PRIVACY_SECRET", SECRET);
  vi.resetAllMocks();
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.requireSession.mockResolvedValue({ uid: 1, name: "Test", organization: "", role: "admin", exp: 0 });
});
afterEach(() => {
  vi.unstubAllEnvs();
  log.mockRestore();
});

describe("/ochrana-udaju/sprava", () => {
  it("chyba databáze: obecná hláška a log bez e-mailu", async () => {
    mocks.withPoolDb.mockRejectedValue(dbError(EMAIL));
    const html = renderToStaticMarkup(await myData());
    expect(html).toContain(LOAD_ERROR);
    expect(html).not.toContain(EMAIL);
    expect(logged()).toContain("osobní údaje: stránku s údaji se nepodařilo načíst");
    expect(logged()).toContain("[22P02]");
    expect(logged()).not.toContain(EMAIL);
    expect(logged()).not.toContain("Key (value)");
  });
});

describe("/pripominky", () => {
  it("chyba databáze: obecná hláška a log bez hledaného textu", async () => {
    mocks.listComments.mockRejectedValue(dbError(`%${QUERY}%`));
    const html = renderToStaticMarkup(await comments());
    expect(html).toContain(LOAD_ERROR);
    expect(logged()).toContain("připomínky: stránku se nepodařilo načíst");
    expect(logged()).toContain("[22P02]");
    expect(logged()).not.toContain(QUERY);
  });

  it("redirect nepřihlášeného projde a nic se neloguje", async () => {
    mocks.requireSession.mockImplementation(async () => redirect("/vstup"));
    await expect(comments()).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
    expect(log).not.toHaveBeenCalled();
  });
});

describe("notFound", () => {
  it("neplatný kód opatření", async () => {
    await expect(CodePage({ params: Promise.resolve({ code: "xx" }), searchParams: Promise.resolve({}) })).rejects.toMatchObject({
      digest: expect.stringContaining("404"),
    });
    expect(mocks.getCode).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("neznámý dokument", async () => {
    mocks.getDocumentBySlug.mockResolvedValue(null);
    await expect(DocumentPage({ params: Promise.resolve({ slug: "neni" }), searchParams: Promise.resolve({}) })).rejects.toMatchObject({
      digest: expect.stringContaining("404"),
    });
    expect(log).not.toHaveBeenCalled();
  });
});
