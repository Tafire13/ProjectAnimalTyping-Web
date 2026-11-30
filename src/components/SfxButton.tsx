"use client";

import {
  forwardRef,
  type ButtonHTMLAttributes,
  type MouseEvent,
} from "react";
import { sound } from "@/lib/sound";

type SfxButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  hoverSound?: boolean;
};

export const SfxButton = forwardRef<HTMLButtonElement, SfxButtonProps>(
  function SfxButton(
    { onClick, onMouseEnter, hoverSound = true, type = "button", ...props },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type={type}
        {...props}
        onMouseEnter={(event: MouseEvent<HTMLButtonElement>) => {
          if (hoverSound && !props.disabled) sound.hover();
          onMouseEnter?.(event);
        }}
        onClick={(event: MouseEvent<HTMLButtonElement>) => {
          sound.click();
          onClick?.(event);
        }}
      />
    );
  },
);
