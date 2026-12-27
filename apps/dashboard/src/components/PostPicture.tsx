import { useEffect, useState } from "react";
import type { Picture } from "@hexxo/shared";
import { fetchPicture } from "../api";

type Props = {
  id: string;
  picture: Picture;
  version: string; // the item's fingerprint: a rewrite changes it, so the picture is drawn again
  fileName: string;
  thinking: boolean; // the writer is redoing the post, and may change this picture too
};

/** The post's picture as it will look when posted, and a download for posting it yourself. */
export function PostPicture({ id, picture, version, fileName, thinking }: Props) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    let url: string | null = null;
    setSrc(null);
    setFailed(false);
    fetchPicture(id).then(
      (u) => { if (live) setSrc((url = u)); else URL.revokeObjectURL(u); },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [id, version]);

  // What the picture says, for screen readers.
  const alt = [picture.headline, picture.subline, ...(picture.points ?? [])].filter(Boolean).join(". ");

  return (
    <figure className="mt-3 max-w-sm md:w-2/5 md:shrink-0">
      <div className={`aspect-[4/5] w-full overflow-hidden rounded-lg bg-neutral-800 ${thinking ? "thinking-picture" : ""}`} aria-busy={!src && !failed}>
        {src && <img src={src} alt={alt} className="h-full w-full object-cover" />}
      </div>
      {failed ? (
        <p className="mt-1 text-xs text-amber-200">Couldn't load the picture. Refresh to try again.</p>
      ) : (
        // Button-sized like the card's other buttons, so it's easy to tap on a phone.
        src && (
          <a href={src} download={fileName} className="mt-2 inline-flex min-h-10 items-center rounded-lg bg-neutral-800 px-3 text-sm font-medium text-neutral-100 hover:bg-neutral-700">
            Download picture
          </a>
        )
      )}
    </figure>
  );
}
