"use client";

import type { Thread } from "@/lib/client/store";
import { threadThumbnail } from "@/lib/client/store";
import { IconPlus, IconSparkle, IconTrash, IconX } from "./icons";

function relativeTime(ts: number): string {
  const diff = Date.now() - ts;
  const min = Math.round(diff / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return d < 7 ? `${d}d ago` : new Date(ts).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export function Sidebar({
  threads,
  activeId,
  open,
  runningIds,
  onSelect,
  onNew,
  onDelete,
  onClose,
}: {
  threads: Thread[];
  activeId: string | null;
  open: boolean;
  runningIds: Set<string>;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  const sorted = [...threads].sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <>
      <div className={`scrim ${open ? "scrim-on" : ""}`} onClick={onClose} />
      <aside className={`sidebar ${open ? "sidebar-open" : ""}`} aria-label="Conversations">
        <div className="brand">
          <span className="brand-mark">
            <IconSparkle size={16} />
          </span>
          <span className="brand-name">Muse</span>
          <span className="brand-tag">creative agent</span>
          <button className="icon-btn sidebar-close" onClick={onClose} aria-label="Close menu">
            <IconX size={16} />
          </button>
        </div>
        <button className="new-chat" onClick={onNew}>
          <IconPlus size={16} /> New chat
        </button>
        <div className="threads-label">History</div>
        <nav className="threads">
          {sorted.length === 0 && <p className="threads-empty">Your chats and generations will appear here.</p>}
          {sorted.map((t) => {
            const thumb = threadThumbnail(t);
            const running = runningIds.has(t.id);
            return (
              <div key={t.id} className={`thread ${t.id === activeId ? "thread-on" : ""}`}>
                <button className="thread-main" onClick={() => onSelect(t.id)}>
                  <span className="thread-thumb">
                    {thumb ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={thumb} alt="" />
                    ) : (
                      <IconSparkle size={13} />
                    )}
                  </span>
                  <span className="thread-text">
                    <span className="thread-title">{t.title}</span>
                    <span className="thread-meta">
                      {running ? <span className="live-dot">working</span> : relativeTime(t.updatedAt)}
                      {typeof t.costUsd === "number" && t.costUsd > 0 && ` · $${t.costUsd.toFixed(2)}`}
                    </span>
                  </span>
                </button>
                <button
                  className="thread-del"
                  aria-label={`Delete ${t.title}`}
                  title="Delete from this browser"
                  onClick={() => {
                    if (window.confirm("Delete this chat from your history? Generated files stay in your fal account.")) onDelete(t.id);
                  }}
                >
                  <IconTrash size={14} />
                </button>
              </div>
            );
          })}
        </nav>
        <div className="sidebar-foot">History is saved in this browser only.</div>
      </aside>
    </>
  );
}
