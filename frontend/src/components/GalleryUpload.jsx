import { useEffect, useRef, useState } from "react";
import { uploadErrorMessage, uploadPhoto } from "./PhotoUpload";
import { Icon } from "./ui";

const MAX_EXTRA = 4;

// Up to four extra photos besides the cover. Several files can be picked
// at once; they are compressed and uploaded one after another.
export default function GalleryUpload({ value = [], onChange, onBusyChange }) {
  const inputRef = useRef(null);
  const [pending, setPending] = useState([]); // [{ id, preview, progress }]
  const [error, setError] = useState("");
  // Uploads finish one by one; always append to the newest list.
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);

  const busy = pending.length > 0;
  useEffect(() => onBusyChange?.(busy), [busy, onBusyChange]);

  async function addFiles(fileList) {
    setError("");
    const room = MAX_EXTRA - value.length - pending.length;
    const files = Array.from(fileList || []).slice(0, Math.max(0, room));
    if (fileList?.length > files.length) setError(`You can add up to ${MAX_EXTRA} extra photos.`);
    const jobs = files.map((file) => ({ id: `${file.name}-${Math.random()}`, file, preview: URL.createObjectURL(file), progress: 0 }));
    setPending((p) => [...p, ...jobs]);

    for (const job of jobs) {
      try {
        const url = await uploadPhoto(job.file, (_, pct) =>
          setPending((p) => p.map((x) => (x.id === job.id ? { ...x, progress: pct } : x)))
        );
        onChange([...latest.current, url]);
      } catch (err) {
        setError(uploadErrorMessage(err));
      } finally {
        URL.revokeObjectURL(job.preview);
        setPending((p) => p.filter((x) => x.id !== job.id));
      }
    }
    if (inputRef.current) inputRef.current.value = "";
  }

  const canAdd = value.length + pending.length < MAX_EXTRA;

  return (
    <div>
      <input ref={inputRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => addFiles(e.target.files)} />
      <div className="grid grid-cols-4 gap-2.5">
        {value.map((url, i) => (
          <div key={url} className="group relative aspect-square overflow-hidden rounded-lg border border-line">
            <img src={url} alt={`Extra photo ${i + 1}`} className="h-full w-full object-cover" />
            <button
              type="button"
              onClick={() => onChange(value.filter((u) => u !== url))}
              className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white opacity-100 transition sm:opacity-0 sm:group-hover:opacity-100"
              aria-label={`Remove photo ${i + 1}`}
            >
              <Icon.X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
        {pending.map((job) => (
          <div key={job.id} className="relative aspect-square overflow-hidden rounded-lg border border-line">
            <img src={job.preview} alt="" className="h-full w-full object-cover opacity-60" />
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/40">
              <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              <span className="text-[11px] font-medium text-white">{job.progress ? `${job.progress}%` : "Optimising"}</span>
            </div>
          </div>
        ))}
        {canAdd && (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              addFiles(e.dataTransfer.files);
            }}
            className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-line-strong text-mute transition hover:border-gold/50 hover:bg-gold/5 hover:text-gold"
          >
            <Icon.Plus className="h-5 w-5" />
            <span className="text-[11px]">Add photo</span>
          </button>
        )}
      </div>
      {error && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-live">
          <Icon.Alert className="h-3.5 w-3.5 shrink-0" /> {error}
        </p>
      )}
    </div>
  );
}
