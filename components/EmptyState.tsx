"use client";

import { IconImage, IconVideo, IconWand, IconLayers } from "./icons";

export interface Example {
  title: string;
  prompt: string;
  kind: "image" | "video" | "edit" | "plan";
  hint: string;
}

/** One click starts a real task, so a first-time user sees a result without typing. */
export const EXAMPLES: Example[] = [
  {
    title: "Product shot",
    prompt: "A matte black water bottle standing on wet slate, soft studio light, water droplets, dark moody background, product photography",
    kind: "image",
    hint: "Image · a few cents",
  },
  {
    title: "Short video",
    prompt: "A 5-second cinematic video of ocean waves rolling onto a beach at golden hour, slow drone shot",
    kind: "video",
    hint: "Video · asks before spending",
  },
  {
    title: "Edit my photo",
    prompt: "Turn this photo into a soft watercolour painting, keep the face recognisable",
    kind: "edit",
    hint: "Attach a photo first",
  },
  {
    title: "Logo idea",
    prompt: "Design a logo for my coffee brand called Ember",
    kind: "plan",
    hint: "The agent asks a few questions",
  },
];

const ICON = { image: IconImage, video: IconVideo, edit: IconWand, plan: IconLayers };

export function EmptyState({ onPick, disabled }: { onPick: (e: Example) => void; disabled: boolean }) {
  return (
    <div className="empty">
      <h1 className="empty-title">
        What do you want to <em>make</em>?
      </h1>
      <p className="empty-sub">
        Describe it in plain words. The agent picks the right model, asks when something is unclear, and shows its work as it goes. Then
        refine it by chatting.
      </p>
      <div className="examples">
        {EXAMPLES.map((ex) => {
          const Icon = ICON[ex.kind];
          return (
            <button key={ex.title} className="example" onClick={() => onPick(ex)} disabled={disabled}>
              <span className="example-icon">
                <Icon size={16} />
              </span>
              <span className="example-title">{ex.title}</span>
              <span className="example-prompt">{ex.prompt}</span>
              <span className="example-hint">{ex.hint}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
