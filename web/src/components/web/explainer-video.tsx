import { VIDEO, type VideoData } from "@/content/video";

/**
 * Vysvětlující video s titulky. Načte se až po spuštění (preload="none"), do té doby je
 * vidět jen náhled; celý text je pod videem i pro ty, kdo si ho pustit nemohou.
 */
export function ExplainerVideo({ video = VIDEO, textId = "video-text" }: { video?: VideoData; textId?: string } = {}) {
  const min = Math.floor(video.seconds / 60);
  const sec = String(video.seconds % 60).padStart(2, "0");
  return (
    <figure className="flex max-w-[960px] flex-col gap-3">
      <video
        controls
        preload="none"
        playsInline
        poster={video.poster}
        width={1280}
        height={720}
        aria-describedby={textId}
        className="aspect-video h-auto w-full rounded-card border border-line bg-paper"
      >
        <source src={video.src} type="video/mp4" />
        <track kind="captions" src={video.captions} srcLang="cs" label="Čeština" default />
      </video>
      <figcaption className="text-[15px] text-muted">
        {min}:{sec} min, s titulky. {video.voice}
      </figcaption>
      <details id={textId} className="group">
        <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-forest underline">Celý text videa</summary>
        <div className="mt-2 flex max-w-[44em] flex-col gap-3 text-[17px] leading-relaxed text-ink-2">
          {video.paragraphs.map((p) => (
            <p key={p[0]}>{p.join(" ")}</p>
          ))}
        </div>
      </details>
    </figure>
  );
}
