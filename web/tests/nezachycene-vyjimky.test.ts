/**
 * Chyba databáze s e-mailem v parametrech dotazu nesmí z akce ani handleru uniknout: nezachycenou
 * výjimku by Next zalogoval celou. Uživatel dostane obecnou odpověď a v logu e-mail není.
 */
import { format } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { DrizzleQueryError } from "drizzle-orm";

const EMAIL = "test@example.com";
const SECRET = "testovaci-tajemstvi-0123456789";

const mocks = vi.hoisted(() => ({ withPoolDb: vi.fn(), where: vi.fn() }));

vi.mock("@/db/pool", () => ({ withPoolDb: mocks.withPoolDb }));
vi.mock("@/db", async () => ({
  db: { select: () => ({ from: () => ({ where: mocks.where }) }) },
  schema: await import("@/db/schema"),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

import { requestMyData } from "@/app/udaje-actions";
import { GET as exportData } from "@/app/(web)/ochrana-udaju/export/route";
import { GET as retention } from "@/app/cron/retence/route";
import { signDataToken } from "@/lib/privacy-core";

/** Stejný tvar jako chyba z Drizzle nad Postgresem: dotaz, parametry a příčina s `detail`. */
function dbError() {
  const cause = Object.assign(new Error(`duplicate key value violates unique constraint "${EMAIL}"`), {
    code: "23505",
    detail: `Key (email)=(${EMAIL}) already exists.`,
  });
  return new DrizzleQueryError('select count(*) from "comments" where "email" = $1', [EMAIL], cause);
}

let log: ReturnType<typeof vi.spyOn>;
const logged = () => log.mock.calls.map((args: unknown[]) => format(...args)).join("\n");

beforeEach(() => {
  vi.stubEnv("PRIVACY_SECRET", SECRET);
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.withPoolDb.mockReset();
  mocks.where.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
  log.mockRestore();
});

function expectCleanLog(context: string) {
  expect(logged()).toContain(context);
  expect(logged()).toContain("[23505]");
  expect(logged()).not.toContain(EMAIL);
  expect(logged()).not.toContain("Key (email)");
}

describe("requestMyData", () => {
  const form = () => {
    const fd = new FormData();
    fd.set("email", EMAIL);
    return fd;
  };
  const generic = { error: "Odkaz se nepodařilo připravit. Zkuste to prosím znovu." };

  it("chyba dotazu na připomínky: obecná hláška a log bez e-mailu", async () => {
    mocks.withPoolDb.mockResolvedValue(true);
    mocks.where.mockRejectedValue(dbError());
    expect(await requestMyData({}, form())).toEqual(generic);
    expect(mocks.where).toHaveBeenCalled();
    expectCleanLog("osobní údaje: odkaz se nepodařilo připravit");
  });

  it("chyba už při kontrole limitu: totéž", async () => {
    mocks.withPoolDb.mockRejectedValue(dbError());
    expect(await requestMyData({}, form())).toEqual(generic);
    expectCleanLog("osobní údaje: odkaz se nepodařilo připravit");
  });
});

describe("GET /ochrana-udaju/export", () => {
  it("chyba databáze: stav 500 bez detailu a log bez e-mailu", async () => {
    mocks.withPoolDb.mockRejectedValue(dbError());
    const res = await exportData(new NextRequest(`http://localhost/ochrana-udaju/export?t=${encodeURIComponent(signDataToken(SECRET, EMAIL))}`));
    expect(res.status).toBe(500);
    expect(await res.text()).toBe("Stažení se nepodařilo. Zkuste to prosím znovu.");
    expectCleanLog("osobní údaje: export se nepodařil");
  });
});

describe("GET /cron/retence", () => {
  it("chyba databáze: stav 500 bez detailu a log bez e-mailu", async () => {
    vi.stubEnv("CRON_SECRET", "spravne-tajemstvi");
    mocks.withPoolDb.mockRejectedValue(dbError());
    const res = await retention(new NextRequest("http://localhost/cron/retence", { headers: { authorization: "Bearer spravne-tajemstvi" } }));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain(EMAIL);
    expectCleanLog("cron: mazání podle lhůt se nepodařilo");
  });
});
