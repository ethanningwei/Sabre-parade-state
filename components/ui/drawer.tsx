"use client"

import * as React from "react"
import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer"
import { cn } from "cn"
import { XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"

/*
 * A bottom sheet on Base UI's Drawer: it slides up on the drawer curve,
 * follows the finger and closes on a swipe down (or the X, Escape, or a tap
 * outside), and keeps the focused field above the phone's keyboard
 * (VirtualKeyboardProvider). The popup runs --bleed past the bottom edge so
 * an overshooting swipe never shows a gap.
 */

function Drawer({ ...props }: DrawerPrimitive.Root.Props) {
  return <DrawerPrimitive.Root data-slot="drawer" {...props} />
}

function DrawerTrigger({ ...props }: DrawerPrimitive.Trigger.Props) {
  return <DrawerPrimitive.Trigger data-slot="drawer-trigger" {...props} />
}

function DrawerClose({ ...props }: DrawerPrimitive.Close.Props) {
  return <DrawerPrimitive.Close data-slot="drawer-close" {...props} />
}

function DrawerContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: DrawerPrimitive.Popup.Props & {
  showCloseButton?: boolean
}) {
  return (
    <DrawerPrimitive.VirtualKeyboardProvider>
      <DrawerPrimitive.Portal>
        <DrawerPrimitive.Backdrop
          data-slot="drawer-overlay"
          className="fixed inset-0 z-50 min-h-dvh bg-black/20 opacity-[calc(1-var(--drawer-swipe-progress,0))] transition-opacity duration-450 ease-drawer data-swiping:duration-0 data-starting-style:opacity-0 data-ending-style:opacity-0 data-ending-style:duration-[calc(var(--drawer-swipe-strength,1)*300ms)] motion-reduce:duration-200 supports-[-webkit-touch-callout:none]:absolute dark:bg-black/50"
        />
        <DrawerPrimitive.Viewport data-slot="drawer-viewport" className="fixed inset-0 z-50 flex items-end justify-center">
          <DrawerPrimitive.Popup
            data-slot="drawer-content"
            className={cn(
              "[--bleed:3rem] relative -mb-(--bleed) flex max-h-[calc(92dvh+var(--bleed))] w-full max-w-2xl flex-col overflow-y-auto overscroll-contain rounded-t-2xl border border-transparent bg-popover pb-(--bleed) text-sm text-popover-foreground shadow-float outline-none touch-auto",
              // follows the finger; slides its full height on the drawer curve, snappier out
              "[transform:translateY(var(--drawer-swipe-movement-y,0px))] transition-[transform,opacity] duration-450 ease-drawer data-swiping:select-none data-swiping:duration-0 data-starting-style:[transform:translateY(calc(100%-var(--bleed)+2px))] data-ending-style:[transform:translateY(calc(100%-var(--bleed)+2px))] data-ending-style:duration-[calc(var(--drawer-swipe-strength,1)*300ms)]",
              // reduced motion: a fade, nothing slides
              "motion-reduce:duration-200 motion-reduce:data-starting-style:[transform:translateY(0)] motion-reduce:data-starting-style:opacity-0 motion-reduce:data-ending-style:[transform:translateY(0)] motion-reduce:data-ending-style:opacity-0",
              className
            )}
            {...props}
          >
            <div aria-hidden data-slot="drawer-handle" className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-muted-foreground/25" />
            <DrawerPrimitive.Content data-slot="drawer-body" className="flex flex-col">
              {children}
            </DrawerPrimitive.Content>
            {showCloseButton && (
              <DrawerPrimitive.Close
                data-slot="drawer-close"
                render={<Button variant="ghost" className="absolute top-3 right-3" size="icon-sm" />}
              >
                <XIcon />
                <span className="sr-only">Close</span>
              </DrawerPrimitive.Close>
            )}
          </DrawerPrimitive.Popup>
        </DrawerPrimitive.Viewport>
      </DrawerPrimitive.Portal>
    </DrawerPrimitive.VirtualKeyboardProvider>
  )
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="drawer-header" className={cn("flex flex-col gap-0.5 p-4", className)} {...props} />
}

function DrawerFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="drawer-footer" className={cn("mt-auto flex flex-col gap-2 p-4", className)} {...props} />
}

function DrawerTitle({ className, ...props }: DrawerPrimitive.Title.Props) {
  return (
    <DrawerPrimitive.Title
      data-slot="drawer-title"
      className={cn("font-heading text-base font-medium text-foreground", className)}
      {...props}
    />
  )
}

function DrawerDescription({ className, ...props }: DrawerPrimitive.Description.Props) {
  return (
    <DrawerPrimitive.Description
      data-slot="drawer-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export { Drawer, DrawerTrigger, DrawerClose, DrawerContent, DrawerHeader, DrawerFooter, DrawerTitle, DrawerDescription }
