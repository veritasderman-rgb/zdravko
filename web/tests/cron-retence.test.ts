import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Pool DB se nesmí otevřít: autorizace selže dřív, než se DB použije.
vi.mock("@/db/pool", () => ({ withPoolDb: vi.fn(async () => ({ smazano: 0 })) }));

import { GET } from "@/app/cron/retence/route";

const req = (auth?: string) =>
  new NextRequest("http://localhost/cron/retence", { headers: auth ? { authorization: auth } : {} });

describe("cron /cron/retence – autorizace", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("bez nastaveného CRON_SECRET odmítne (503)", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await GET(req("Bearer x"))).status).toBe(503);
  });

  it("se špatným tajemstvím odmítne (401)", async () => {
    vi.stubEnv("CRON_SECRET", "spravne-tajemstvi");
    expect((await GET(req("Bearer spatne"))).status).toBe(401);
    expect((await GET(req())).status).toBe(401);
  });

  it("se správným tajemstvím projde", async () => {
    vi.stubEnv("CRON_SECRET", "spravne-tajemstvi");
    expect((await GET(req("Bearer spravne-tajemstvi"))).status).toBe(200);
  });
});
