import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

// Restyled to the Claude Design canvas: 44px targets, 8px radius, semibold 14px.
// No ring classes: the global solid 3px blue :focus-visible outline applies (globals.css).
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md border text-sm font-semibold whitespace-nowrap transition-colors select-none disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "border-primary bg-primary text-primary-foreground hover:bg-primary-strong hover:text-primary-foreground",
        outline:
          "border-border-control bg-card text-foreground hover:bg-muted",
        "ghost-info":
          "border-transparent bg-transparent text-info-fg hover:bg-info-subtle",
        info: "border-info bg-info text-white hover:bg-info-fg",
        "info-outline":
          "border-info bg-card text-info hover:bg-info-surface",
        "destructive-outline":
          "border-destructive bg-card text-destructive hover:bg-danger-subtle",
        destructive:
          "border-destructive bg-destructive text-white hover:bg-danger-ink",
      },
      size: {
        default: "min-h-11 px-4",
        sm: "min-h-10 px-3.5",
        lg: "min-h-12 px-5.5 text-base",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  type,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      type={asChild ? type : (type ?? "button")}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
