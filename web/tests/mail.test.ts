/** Log při selhání odeslání: chybová odpověď Resend nesmí do logu dostat adresu příjemce. */
import { describe, expect, it, vi } from "vitest";
import { sendMail } from "@/lib/mail";

describe("sendMail", () => {
  it("z chybové odpovědi před zalogováním odstraní e-mailové adresy", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"message":"Invalid recipient jana.novakova+x@example.cz, use (petr@example.cz)"}', { status: 422 })));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await sendMail({ to: "jana.novakova+x@example.cz", subject: "s", text: "t" })).toBe(false);
    const out = log.mock.calls[0].join(" ");
    expect(out).toContain("422");
    expect(out).toContain("Invalid recipient [e-mail], use ([e-mail])");
    expect(out).not.toContain("@");
    log.mockRestore();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
});
