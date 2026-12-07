"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import type { Attachment } from "@/lib/types";
import { shrinkImage, uid, uploadFile } from "@/lib/client/api";
import { IconArrowUp, IconImage, IconLink, IconPaperclip, IconStop, IconVideo, IconX } from "./icons";

export type DraftAttachment = Attachment & { localId: string; uploading?: boolean };

export interface Draft {
  text: string;
  attachments: DraftAttachment[];
}

export interface Prefs {
  quality: "auto" | "draft" | "best";
  aspect: "auto" | "square" | "portrait" | "landscape";
  askBeforeGuessing: boolean;
}

const VIDEO_EXT = /\.(mp4|mov|webm|m4v)(\?|#|$)/i;
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|avif)(\?|#|$)/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|ogg)(\?|#|$)/i;

function kindFromUrl(url: string): { kind: "image" | "video" | "file"; mimeType?: string } {
  if (IMAGE_EXT.test(url)) return { kind: "image" };
  if (VIDEO_EXT.test(url)) return { kind: "video", mimeType: "video/mp4" };
  if (AUDIO_EXT.test(url)) return { kind: "file", mimeType: "audio/mpeg" };
  return { kind: "image" }; // Most pasted links are images; the agent reads the URL either way.
}

export function Composer({
  draft,
  setDraft,
  prefs,
  setPrefs,
  busy,
  disabled,
  onSend,
  onStop,
  onError,
  inputRef,
  compact,
}: {
  draft: Draft;
  setDraft: (fn: (d: Draft) => Draft) => void;
  prefs: Prefs;
  setPrefs: (p: Prefs) => void;
  busy: boolean;
  disabled: boolean;
  onSend: () => void;
  onStop: () => void;
  onError: (message: string) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  compact: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState("");
  const [dragging, setDragging] = useState(false);

  // Grow the text box with its content.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [draft.text, inputRef]);

  const uploading = draft.attachments.some((a) => a.uploading);
  const canSend = !busy && !disabled && !uploading && (draft.text.trim().length > 0 || draft.attachments.length > 0);

  const addFiles = async (files: File[]) => {
    for (const file of files.slice(0, 6 - draft.attachments.length)) {
      const isImage = file.type.startsWith("image/");
      const isVideo = file.type.startsWith("video/");
      const isAudio = file.type.startsWith("audio/");
      if (!isImage && !isVideo && !isAudio) {
        onError(`${file.name}: only images, videos and audio can be attached.`);
        continue;
      }
      if (!isImage && file.size > 4 * 1024 * 1024) {
        onError(`${file.name} is over 4 MB. Upload it somewhere public and paste the link instead.`);
        continue;
      }
      const localId = uid();
      const preview = isImage ? URL.createObjectURL(file) : undefined;
      setDraft((d) => ({
        ...d,
        attachments: [
          ...d.attachments,
          {
            localId,
            kind: isImage ? "image" : isVideo ? "video" : "file",
            url: "",
            name: file.name || "upload",
            mimeType: file.type,
            source: "upload",
            previewUrl: preview,
            uploading: true,
          },
        ],
      }));
      try {
        const blob = isImage ? await shrinkImage(file) : file;
        const url = await uploadFile(blob, file.name || "upload");
        setDraft((d) => ({
          ...d,
          attachments: d.attachments.map((a) =>
            a.localId === localId && a.kind !== "artifact"
              ? { ...a, url, previewUrl: isImage ? url : undefined, mimeType: blob.type || file.type, uploading: false }
              : a,
          ),
        }));
      } catch (err) {
        onError(err instanceof Error ? err.message : "Upload failed.");
        setDraft((d) => ({ ...d, attachments: d.attachments.filter((a) => a.localId !== localId) }));
      } finally {
        if (preview) setTimeout(() => URL.revokeObjectURL(preview), 30000);
      }
    }
  };

  const addLink = () => {
    const value = link.trim();
    try {
      const u = new URL(value);
      if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error();
    } catch {
      onError("That doesn't look like a link. It should start with https://");
      return;
    }
    const { kind, mimeType } = kindFromUrl(value);
    const name = decodeURIComponent(new URL(value).pathname.split("/").pop() || new URL(value).hostname);
    setDraft((d) => ({
      ...d,
      attachments: [
        ...d.attachments,
        { localId: uid(), kind, url: value, name: name.slice(0, 40), mimeType, source: "link", previewUrl: kind === "image" ? value : undefined },
      ],
    }));
    setLink("");
    setLinkOpen(false);
    inputRef.current?.focus();
  };

  return (
    <div
      className={`composer ${dragging ? "composer-drag" : ""} ${compact ? "" : "composer-hero"}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void addFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {draft.attachments.length > 0 && (
        <div className="draft-atts">
          {draft.attachments.map((a) => {
            const isVideo = a.kind === "video" || (a.kind === "artifact" && a.mediaType === "video");
            return (
              <div key={a.localId} className={`draft-att ${a.uploading ? "draft-att-up" : ""}`} title={a.name}>
                {a.previewUrl && !isVideo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={a.previewUrl} alt="" />
                ) : (
                  <span className="draft-att-icon">{isVideo ? <IconVideo size={16} /> : <IconImage size={16} />}</span>
                )}
                {a.uploading && <span className="spinner draft-att-spin" />}
                <span className="draft-att-tag">{a.kind === "artifact" ? "from chat" : a.source === "link" ? "link" : a.uploading ? "uploading" : "upload"}</span>
                <button
                  className="draft-att-x"
                  aria-label={`Remove ${a.name}`}
                  onClick={() => setDraft((d) => ({ ...d, attachments: d.attachments.filter((x) => x.localId !== a.localId) }))}
                >
                  <IconX size={11} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <textarea
        ref={inputRef}
        className="composer-input"
        rows={compact ? 1 : 2}
        value={draft.text}
        placeholder={
          draft.attachments.length ? "What should the agent do with this? e.g. “make the background a sunset beach”" : "Describe an image or video you want…"
        }
        maxLength={4000}
        onChange={(e) => setDraft((d) => ({ ...d, text: e.target.value }))}
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files);
          if (files.length) {
            e.preventDefault();
            void addFiles(files);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (canSend) onSend();
          }
        }}
        aria-label="Message"
      />

      {linkOpen && (
        <div className="link-row">
          <input
            autoFocus
            className="ask-input"
            placeholder="Paste an image or video link (https://…)"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") addLink();
              if (e.key === "Escape") setLinkOpen(false);
            }}
          />
          <button className="btn btn-small" onClick={addLink}>
            Add
          </button>
        </div>
      )}

      <div className="composer-bar">
        <div className="composer-tools">
          <input
            ref={fileRef}
            type="file"
            accept="image/*,video/*,audio/*"
            multiple
            hidden
            onChange={(e) => {
              void addFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <button className="tool-btn" onClick={() => fileRef.current?.click()} title="Attach a photo, video or audio file" disabled={disabled}>
            <IconPaperclip size={16} />
            <span className="tool-label">Attach</span>
          </button>
          <button className="tool-btn" onClick={() => setLinkOpen((v) => !v)} title="Add a link to an image or video" disabled={disabled}>
            <IconLink size={16} />
            <span className="tool-label">Link</span>
          </button>
          <span className="tool-sep" />
          <label className="pill" title="Speed and cost versus quality. The agent picks the exact model.">
            <select value={prefs.quality} onChange={(e) => setPrefs({ ...prefs, quality: e.target.value as Prefs["quality"] })}>
              <option value="auto">Quality: Auto</option>
              <option value="draft">Quality: Fast draft</option>
              <option value="best">Quality: Best</option>
            </select>
          </label>
          <label className="pill" title="Shape of the result">
            <select value={prefs.aspect} onChange={(e) => setPrefs({ ...prefs, aspect: e.target.value as Prefs["aspect"] })}>
              <option value="auto">Shape: Auto</option>
              <option value="square">Square 1:1</option>
              <option value="portrait">Portrait 9:16</option>
              <option value="landscape">Landscape 16:9</option>
            </select>
          </label>
          <label className="toggle" title="When your request is unclear, the agent asks instead of guessing">
            <input
              type="checkbox"
              checked={prefs.askBeforeGuessing}
              onChange={(e) => setPrefs({ ...prefs, askBeforeGuessing: e.target.checked })}
            />
            <span className="toggle-track" />
            <span className="tool-label">Ask before guessing</span>
          </label>
        </div>
        {busy ? (
          <button className="send send-stop" onClick={onStop} title="Stop the agent" aria-label="Stop">
            <IconStop size={14} />
          </button>
        ) : (
          <button className="send" onClick={onSend} disabled={!canSend} title={uploading ? "Waiting for upload…" : "Send (Enter)"} aria-label="Send">
            <IconArrowUp size={17} />
          </button>
        )}
      </div>
    </div>
  );
}
