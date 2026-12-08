"use client";

import { cn } from "cn";
import { Check, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { decideRecord, undoDecision } from "@/lib/wb/actions/records";
import { useAction } from "./form-bits";
import { tap, tick } from "./webapp";

// How far a card must travel before letting go decides it, and how far it has
// to move sideways before it counts as a swipe rather than a scroll or a tap.
const DECIDE_AT = 0.32;
const START_AT = 10;
// the icon grows from .8 to 1.1 toward the line; reduced motion: colour only
const ICON = "size-5 scale-[calc(0.8+0.3*var(--p,0))] motion-reduce:scale-100";

/**
 * Inbox's shortcut: swipe a request right to approve or left to reject (no
 * reason; "Say why" stays on the record), with Undo in the toast. The
 * Approve/Reject buttons inside the card are unchanged; this only adds a way.
 */
export function SwipeToDecide({ recordId, label, children }: { recordId: string; label: string; children: React.ReactNode }) {
  const router = useRouter();
  const { pending, error, call } = useAction();
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; id: number; on: boolean; past: boolean; dx: number } | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const swiped = useRef(false);
  // which way the card leans while dragged: the colour and label behind it
  const [lean, setLean] = useState<-1 | 0 | 1>(0);
  const [dragging, setDragging] = useState(false);
  // where the card flew off to once decided; back at 0 if the server refused
  const [off, setOff] = useState(0);

  const width = () => box.current?.offsetWidth ?? 320;

  // The card follows the finger by writing its transform straight to the DOM,
  // not through state: no re-render of the card per pointermove (cheap phones).
  const place = useCallback((x: number, gone = false) => {
    const el = card.current;
    if (!el) return;
    el.style.transform = `translateX(${x}px)`;
    el.style.opacity = gone ? "0" : "";
    // 0 to 1 over the way to the decide line: drives the colour and icon behind
    box.current?.style.setProperty("--p", String(Math.min(1, Math.abs(x) / ((box.current?.offsetWidth ?? 320) * DECIDE_AT))));
  }, []);

  // at rest: home, or flown off once decided (reduced motion: fades in place)
  const rest = off && !error ? off : 0;
  useLayoutEffect(() => {
    if (dragging) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (calm && rest) place(0, true);
    else place(rest);
  }, [rest, dragging, place]);
  const sign = (x: number) => (x > 0 ? 1 : x < 0 ? -1 : 0) as -1 | 0 | 1;
  const side = dragging ? lean : sign(rest);

  const decide = (dir: 1 | -1) => {
    // one light tap on release: the decision's own success/error buzz comes with its result (useAction)
    tap();
    setOff(dir * (width() + 24));
    const action = dir === 1 ? "approve" : "reject";
    call(
      () => decideRecord({ recordId, action }),
      () => {
        toast.success(`${dir === 1 ? "Approved" : "Rejected"} ${label}`, {
          action: {
            label: "Undo",
            onClick: async () => {
              setOff(0);
              const res = await undoDecision({ recordId });
              if (res.ok) router.refresh();
              else toast.error(res.error);
            },
          },
        });
        router.refresh();
      },
    );
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (pending || (off && !error) || e.button !== 0) return;
    // the buttons and the reason box inside the card keep their taps
    if ((e.target as Element).closest("button, textarea, input")) return;
    drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId, on: false, past: false, dx: 0 };
    swiped.current = false;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const moveX = e.clientX - d.x;
    if (!d.on) {
      if (Math.abs(e.clientY - d.y) > START_AT) return void (drag.current = null); // a scroll
      if (Math.abs(moveX) < START_AT) return;
      d.on = true;
      swiped.current = true;
      setDragging(true);
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    const past = Math.abs(moveX) > width() * DECIDE_AT;
    if (past !== d.past) {
      d.past = past;
      tick(); // crossing the line, either way
    }
    d.dx = moveX;
    place(moveX);
    const s = sign(moveX);
    setLean((prev) => (prev === s ? prev : s)); // the same value doesn't re-render
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    if (!d || d.id !== e.pointerId || !d.on) return;
    if (d.past) decide(d.dx > 0 ? 1 : -1);
  };

  // a swipe that ends over the card's link mustn't also open the record
  const onClickCapture = (e: React.MouseEvent) => {
    if (!swiped.current) return;
    swiped.current = false;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="flex flex-col gap-2">
      <div ref={box} className="relative overflow-hidden rounded-2xl">
        <div
          aria-hidden
          className={cn(
            "absolute inset-0 flex items-center px-6 font-semibold text-white",
            side >= 0 ? "justify-start bg-present" : "justify-end bg-destructive",
            side === 0 && "invisible",
          )}
          // deepens as the card nears the line (--p is written by place())
          style={{ opacity: "calc(0.4 + 0.6 * var(--p, 0))" }}
        >
          {side >= 0 ? (
            <span className="flex items-center gap-2">
              <Check className={ICON} strokeWidth={2.75} /> Approve
            </span>
          ) : (
            <span className="flex items-center gap-2">
              Reject <X className={ICON} strokeWidth={2.75} />
            </span>
          )}
        </div>
        <div
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            drag.current = null;
            setDragging(false);
          }}
          onClickCapture={onClickCapture}
          // a pressed link would start the browser's own drag and cancel the swipe
          onDragStart={(e) => e.preventDefault()}
          ref={card}
          className={cn("relative touch-pan-y select-none", !dragging && "transition-[transform,opacity] duration-200 ease-out")}
        >
          {children}
        </div>
      </div>
      {error && (
        <p role="alert" className="px-1 text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
