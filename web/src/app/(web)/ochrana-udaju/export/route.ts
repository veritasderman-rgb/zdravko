import { NextResponse, type NextRequest } from "next/server";
import { withPoolDb } from "@/db/pool";
import { exportPersonalData, openDataToken } from "@/lib/privacy-core";
import { privacySecret } from "@/lib/privacy";
import { logError } from "@/lib/log";

export const dynamic = "force-dynamic";

/** Stažení vlastních údajů jako JSON; přístup jen s platným odkazem z e-mailu. */
export async function GET(req: NextRequest) {
  const email = openDataToken(privacySecret(), req.nextUrl.searchParams.get("t") ?? undefined);
  if (!email) return new NextResponse("Odkaz neplatí nebo vypršel.", { status: 403, headers: { "content-type": "text/plain; charset=utf-8" } });
  let data: Awaited<ReturnType<typeof exportPersonalData>>;
  try {
    data = await withPoolDb((db) => exportPersonalData(db, email));
  } catch (e) {
    // Nezachycenou chybu by Next zalogoval celou, i s e-mailem v parametrech dotazu.
    logError("osobní údaje: export se nepodařil", e);
    return new NextResponse("Stažení se nepodařilo. Zkuste to prosím znovu.", { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="moje-pripominky-${new Date().toISOString().slice(0, 10)}.json"`,
      "cache-control": "no-store",
    },
  });
}
