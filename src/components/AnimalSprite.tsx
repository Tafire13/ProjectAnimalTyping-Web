"use client";

import type { CSSProperties } from "react";
import { ANIMAL_LABELS, type AnimalState, type AnimalType } from "@/lib/protocol";

const SPRITES: Record<AnimalType, string> = {
  "tiny-chick": "/images/tiny-chick.png",
  "honking-goose": "/images/honking-goose.png",
  "dainty-pig": "/images/dainty-pig.png",
};

export function AnimalSprite({
  animal,
  typed,
}: {
  animal: AnimalState;
  typed: string;
}) {
  const normalized = typed.trim().toLowerCase();
  const targeted =
    normalized.length > 0 && animal.word.startsWith(normalized);
  const scale = Math.min(1.12, Math.max(0.88, animal.size / 76));

  const style = {
    "--animal-x": `${((animal.x / 1000) * 100).toFixed(4)}cqw`,
    "--animal-y": `${((animal.y / 600) * 100).toFixed(4)}cqh`,
    "--animal-scale": scale.toFixed(2),
  } as CSSProperties;

  return (
    <div
      className={`animal ${targeted ? "is-targeted" : ""}`.trim()}
      style={style}
      aria-label={`${ANIMAL_LABELS[animal.type]} คำว่า ${animal.word}`}
    >
      <div className="animal-word">{animal.word}</div>
      <div className="animal-body">
        <div className="animal-shadow" aria-hidden="true" />
        <div
          className={`animal-sprite ${animal.direction < 0 ? "is-facing-left" : "is-facing-right"}`}
          style={{ backgroundImage: `url(${SPRITES[animal.type]})` }}
          aria-hidden="true"
        />
      </div>
    </div>
  );
}
