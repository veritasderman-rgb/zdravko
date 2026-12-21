/** Logování chyb na serveru: parametry dotazu, `detail` ani adresy se do logu nedostanou. */
import { format } from "node:util";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { afterEach, describe, expect, it, vi } from "vitest";
import { logError } from "@/lib/log";

const EMAIL = "test@example.com";
const BODY = "Tajný text připomínky.\n    at druhý řádek textu";

function logged(e: unknown): string {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  logError("zkouška", e);
  return format(...log.mock.calls[0]);
}
afterEach(() => vi.restoreAllMocks());

describe("logError", () => {
  it("chybu dotazu zapíše bez parametrů a detailu, s kódem, příčinou a zásobníkem", () => {
    const cause = Object.assign(new Error("duplicate key pro druhy@example.com"), { code: "23505", detail: `Key (body)=(${BODY}) already exists.`, request: { body: BODY } });
    const out = logged(new DrizzleQueryError("insert into comments values ($1, $2)", [EMAIL, BODY], cause));
    expect(out).not.toContain("example.com");
    expect(out).not.toContain("Tajný text");
    expect(out).not.toContain("druhý řádek");
    expect(out).not.toContain("insert into");
    expect(out).toContain("zkouška");
    expect(out).toContain("DrizzleQueryError");
    expect(out).toContain("[23505]: duplicate key pro [e-mail]");
    expect(out).toMatch(/\n\s+at .*log\.test\.ts/);
  });

  it("hodnotu parametru zopakovanou ve zprávě příčiny vyškrtne", () => {
    const cause = Object.assign(new Error('invalid input syntax for type integer: "Tajný text"'), { code: "22P02" });
    const out = logged(new DrizzleQueryError("select $1", ["Tajný text"], cause));
    expect(out).not.toContain("Tajný text");
    expect(out).toContain('invalid input syntax for type integer: "[parametr]"');
  });

  it("objekt, který není Error, ani řetězec nevypíše celý", () => {
    const out = logged({ message: `spojení selhalo pro ${EMAIL}`, request: { body: "Tajný text" } });
    expect(out).toContain("spojení selhalo pro [e-mail]");
    expect(out).not.toContain("Tajný text");
    vi.restoreAllMocks();
    expect(logged(`chyba u ${EMAIL}`)).toContain("chyba u [e-mail]");
  });
});
