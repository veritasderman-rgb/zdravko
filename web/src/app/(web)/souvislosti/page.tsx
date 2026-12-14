import { NextStep, PageHero, Section } from "@/components/web/ui";
import { VazbyMapFigure } from "@/components/study-figures/diagrams/vazby-map";
import { VazbyMatrixFigure, VazbyOrgFigure } from "@/components/study-figures/diagrams/vazby-org";
import { pageMeta } from "@/lib/seo";

export const metadata = pageMeta("/souvislosti");

export default function SouvislostiPage() {
  return (
    <>
      <PageHero
        eyebrow="Jak to do sebe zapadá"
        title="Co na co navazuje a co se kde ovlivňuje"
        lead="Reforma má desítky opatření. Na jednom obrázku je vidět, která musí přijít dřív, která na nich stojí a kterým ukazatelem poznáme, že fungují. Všechno vychází ze studie a z jejího registru opatření."
      />

      <Section
        id="mapa"
        tone="paper"
        eyebrow="Mapa vazeb"
        title="Klikněte na opatření a uvidíte celý řetězec"
        lead="Vlevo je opozice, vpravo vláda. Šipka vede vždy od toho, co musí přijít dřív. Silné šipky leží na kritické cestě: když se tam něco zdrží, zdrží se celá reforma."
      >
        <VazbyMapFigure />
      </Section>

      <Section
        id="organigramy"
        eyebrow="Organigramy pilířů"
        title="Každé opatření navazuje na to, čím se začíná"
        lead="Pět pilířů a oblasti Manifestu. Nahoře výchozí opatření a podmínky, pod nimi opatření, která na ně navazují. Kliknutím otevřete opatření ve studii."
      >
        <VazbyOrgFigure />
      </Section>

      <Section
        id="ukazatele"
        tone="paper"
        eyebrow="Co se kde ovlivňuje"
        title="Kterým ukazatelem poznáme, že opatření funguje"
        lead="Řádky jsou opatření, sloupce ukazatele H1 až H8. Plná tečka znamená, že ukazatel měří účinek opatření."
      >
        <VazbyMatrixFigure />
      </Section>

      <NextStep
        title="Všechny grafy závislostí ze studie"
        text="Kritická cesta, co na co navazuje v penězích, lidech, péči a síti, mapa vazeb, organigramy a matice, každý s textem ze studie a odkazem na své místo v ní."
        href="/studie/zavislosti"
        label="Grafy závislostí"
      />
    </>
  );
}
