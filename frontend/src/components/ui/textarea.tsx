import * as React from "react";
import TextareaAutosize, { type TextareaAutosizeProps } from "react-textarea-autosize";

import { cn } from "@/lib/utils";

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaAutosizeProps>(
  ({ className, minRows = 3, ...props }, ref) => {
    return (
      <TextareaAutosize
        className={cn(
          "flex w-full resize-none rounded-md border border-input bg-card px-3 py-3 text-base placeholder:text-muted-foreground focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
        ref={ref}
        minRows={minRows}
        {...props}
      />
    );
  },
);
Textarea.displayName = "Textarea";

export { Textarea };
