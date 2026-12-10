/**
 * Vysvětlující video na úvodní stránce: komentář po odstavcích a větách. Věty jsou zároveň
 * titulky (čísla číslicemi, komentář je čte slovy) a textová verze pod videem. Video
 * a titulky vyrábí scripts/render-video.ts; každý odstavec je jedna scéna ve video/sceny.html.
 */
export const VIDEO = {
  src: "/video/vysvetleni.mp4",
  captions: "/video/vysvetleni.vtt",
  poster: "/video/vysvetleni.jpg",
  /** Délka v sekundách, jak ji vypíše render. */
  seconds: 85,
  voice: "Komentář namluvil syntetický hlas Aneta (ElevenLabs).",
  paragraphs: [
    ["Lidí nad 85 let je u nás dnes 200 tisíc.", "V roce 2050 jich bude přes půl milionu.", "Ti lidé už se narodili, takže s tím počítat musíme."],
    ["Přitom ze 100 Kč, které pojišťovny zaplatí, jde skoro 30 na akutní lůžka v nemocnicích.", "A praktikům pro dospělé jen něco přes 4 koruny."],
    ["Studie Zdraví blíž lidem navrhuje, jak to změnit.", "Každý člověk má mít svého lékaře a svou sestru blízko domova."],
    ["Praktici se mohou spojit do týmů s víc sestrami.", "Sestra přijede i domů a obec zajistí odvoz k lékaři."],
    ["Ke specialistovi se půjde podle toho, jak to spěchá.", "Lékař zaškrtne: do 2 týdnů, do 6 týdnů, nebo plánovaně.", "A pojišťovna za termín ručí."],
    ["Nemocnice zůstanou, jen se změní jejich úloha.", "Okresní nemocnice dostane jistou roli blízko domova: doléčení, rehabilitaci a jednodenní chirurgii."],
    [
      "Prevence dostane stálé peníze z daní z tichého vína a slazených nápojů.",
      "A v každém okrese bude mobilní paliativní tým, aby člověk mohl prožít konec života doma, když si to přeje.",
    ],
    ["Všechno po krocích.", "Nejdřív zkouška ve třech regionech a rozhoduje se podle dat."],
    ["Studie je návrh ke konzultaci a ještě se bude měnit.", "Přečtěte si ji a napište nám, co je špatně, přímo k odstavci.", "Na zdraviblizlidem.cz"],
  ],
} as const;

/**
 * Video na stránce Čísla: jak plán hlídají ukazatele. Kniha studie, 20 ukazatelů plánu
 * a 190 indikátorů HSPA Monitoru, detail ukazatele H5. Vyrobeno mimo tento repozitář
 * (canvas render, hlas ElevenLabs Bedřich); titulky jsou z časů vět komentáře.
 */
export const VIDEO_STRATEGIE = {
  src: "/video/strategie-indikatory.mp4",
  captions: "/video/strategie-indikatory.vtt",
  poster: "/video/strategie-indikatory.jpg",
  seconds: 60,
  voice: "Komentář namluvil syntetický hlas Bedřich (ElevenLabs).",
  paragraphs: [
    ["Většina strategií skončí po vydání v šuplíku.", "Tuhle budeme průběžně kontrolovat podle dat."],
    [
      "Každý cíl plánu Zdraví blíž lidem má svá čísla.",
      "20 ukazatelů plánu se opírá o 190 indikátorů v šesti oblastech: zdraví, dostupnost, kvalita, bezpečnost, efektivita a spravedlnost.",
    ],
    [
      "Třeba odvratitelné hospitalizace.",
      "Lidé, kteří skončí v nemocnici kvůli cukrovce, astmatu nebo srdečnímu selhání, i když se tomu dalo předejít u praktika.",
      "U nás je to 592 na 100 tisíc obyvatel, průměr OECD je 473.",
    ],
    [
      "Jakmile přijdou nová data z ÚZIS, OECD nebo Eurostatu, indikátory se přepočítají.",
      "Když se některý zhorší, uvidíme to hned a víme, kterou část plánu upravit.",
    ],
    ["Strategie, která ví, jak na tom je.", "Zdraví blíž lidem."],
  ],
} as const;

export type VideoData = {
  src: string;
  captions: string;
  poster: string;
  seconds: number;
  voice: string;
  paragraphs: readonly (readonly string[])[];
};
