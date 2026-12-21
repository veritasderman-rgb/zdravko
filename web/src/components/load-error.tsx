import { unstable_rethrow } from "next/navigation";
import { logError } from "@/lib/log";

export const LOAD_ERROR = "Stránku se nepodařilo načíst. Zkuste to prosím znovu.";

/**
 * Načtení dat serverové stránky. Nezachycenou chybu by Next zalogoval celou, u Drizzle i s parametry
 * dotazu (e-mail, hledaný text). Chyba se proto zapíše přes logError a vrátí se null; stránka pak
 * vykreslí LoadError. Řídicí výjimky Next (redirect, notFound) procházejí dál.
 */
export async function tryLoad<T>(context: string, load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch (e) {
    unstable_rethrow(e);
    logError(context, e);
    return null;
  }
}

export function LoadError() {
  return (
    <div className="mx-auto max-w-[1100px] px-4 py-16">
      <p role="alert">{LOAD_ERROR}</p>
    </div>
  );
}
