"use client";

import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";

/** A bottom sheet in the Mini App's look (it renders outside .tg-app, so it carries the class itself). */
export function TgSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent className="tg-app pb-[calc(max(1rem,env(safe-area-inset-bottom))+var(--bleed))]">
        <DrawerHeader className="pb-2">
          <DrawerTitle className="pr-8 text-lg">{title}</DrawerTitle>
          {description && <DrawerDescription>{description}</DrawerDescription>}
        </DrawerHeader>
        <div className="flex flex-col gap-4 px-4">{children}</div>
      </DrawerContent>
    </Drawer>
  );
}
