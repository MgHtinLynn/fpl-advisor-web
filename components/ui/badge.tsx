import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

// Restyled to the Claude Design canvas: 6px radius, 12px text.
// Availability, decision and fixture-difficulty colours come from lookup maps passed as className.
const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1 rounded-sm px-2.25 py-1 text-xs font-medium whitespace-nowrap",
  {
    variants: {
      variant: {
        neutral: "bg-secondary text-secondary-foreground",
        ink: "bg-ink font-mono text-meta font-semibold text-white",
        warn: "border border-warn-border bg-warn-subtle font-semibold text-warn",
        info: "bg-info-subtle font-mono font-semibold text-info-fg",
        outline:
          "rounded-[4px] border border-border px-1.25 py-px text-2xs text-muted-foreground",
        plain: "",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  }
)

function Badge({
  className,
  variant = "neutral",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
