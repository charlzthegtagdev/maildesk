import { useEffect, useRef, useState } from "react";
import { Button, Field, InlineError, Modal } from "./ui";

/** Square size of the editor preview, in CSS pixels. */
const PREVIEW = 240;
/** What gets uploaded: a square that looks right at 34px and on retina screens. */
const OUTPUT = 512;

/**
 * Position and zoom a picture before it becomes a profile picture. The preview
 * and the exported file are drawn with the same maths, so what you see in the
 * circle is what other people see.
 */
export function AvatarCropModal({
  file,
  onCancel,
  onSave,
}: {
  file: File;
  onCancel: () => void;
  onSave: (blob: Blob) => Promise<void>;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const [ready, setReady] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [posX, setPosX] = useState(0.5);
  const [posY, setPosY] = useState(0.5);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      imageRef.current = image;
      setReady(true);
    };
    image.onerror = () => setError("That image could not be opened. Try a different file.");
    image.src = url;
    return () => {
      URL.revokeObjectURL(url);
      imageRef.current = null;
    };
  }, [file]);

  function draw(target: HTMLCanvasElement, size: number) {
    const image = imageRef.current;
    const ctx = target.getContext("2d");
    if (!image || !ctx) return;

    const ratio = image.width / image.height;
    let width = size;
    let height = size;
    if (ratio > 1) width = size * ratio;
    else height = size / ratio;
    width *= zoom;
    height *= zoom;

    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(image, -(width - size) * posX, -(height - size) * posY, width, height);
  }

  useEffect(() => {
    if (!ready || !canvasRef.current) return;
    draw(canvasRef.current, PREVIEW);
  }, [ready, zoom, posX, posY]);

  async function save() {
    setError("");
    if (!imageRef.current) {
      setError("The image is still loading");
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = OUTPUT;
    canvas.height = OUTPUT;
    draw(canvas, OUTPUT);

    setBusy(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
      if (!blob) throw new Error("Could not prepare the picture");
      await onSave(blob);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save the picture");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title="Position your picture"
      onClose={onCancel}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            Save picture
          </Button>
        </>
      }
    >
      <InlineError>{error}</InlineError>
      <div className="crop-stage">
        <canvas ref={canvasRef} width={PREVIEW} height={PREVIEW} className="crop-canvas" />
      </div>
      <Field label="Zoom" hint="1× fits the short edge; 3× is a close crop.">
        <input
          type="range"
          min={1}
          max={3}
          step={0.05}
          value={zoom}
          onChange={(event) => setZoom(Number(event.target.value))}
        />
      </Field>
      <div className="two-col">
        <Field label="Left ↔ right">
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={posX}
            onChange={(event) => setPosX(Number(event.target.value))}
          />
        </Field>
        <Field label="Up ↔ down">
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={posY}
            onChange={(event) => setPosY(Number(event.target.value))}
          />
        </Field>
      </div>
    </Modal>
  );
}
