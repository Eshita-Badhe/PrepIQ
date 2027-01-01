import React, {
  useEffect,
  useRef,
  forwardRef,
  useImperativeHandle,
} from "react";

const DEFAULT_W = 720;
const DEFAULT_H = 480;
const MIN_W = 420;
const MIN_H = 260;
const TASKBAR_H = 48;
const EDGE = 8; // keep a small gap from the viewport edges

// Largest size a window may take on the current viewport.
function maxSize() {
  return {
    w: Math.max(240, window.innerWidth - EDGE * 2),
    h: Math.max(200, window.innerHeight - TASKBAR_H - EDGE * 2),
  };
}

// Clamp a size/position so the whole window stays on the desktop.
function clampWindow({ x, y, w, h }) {
  const max = maxSize();
  const cw = Math.min(Math.max(w, Math.min(MIN_W, max.w)), max.w);
  const ch = Math.min(Math.max(h, Math.min(MIN_H, max.h)), max.h);
  return {
    w: cw,
    h: ch,
    x: Math.min(Math.max(x, EDGE), Math.max(EDGE, window.innerWidth - cw - EDGE)),
    y: Math.min(
      Math.max(y, EDGE),
      Math.max(EDGE, window.innerHeight - TASKBAR_H - ch - EDGE)
    ),
  };
}

export const Win = forwardRef(function Win(
  {
    win,
    focused,
    onFocus,
    onClose,
    onMinimize,
    onMaximize,
    onUpdate,
    openWindow,
  },
  ref
) {
  const nodeRef = useRef();
  const dragging = useRef(false);
  const resizing = useRef(null); // "br" etc.
  const rel = useRef({ x: 0, y: 0 });
  const sizeRel = useRef({ w: DEFAULT_W, h: DEFAULT_H, x: 0, y: 0 });

  useImperativeHandle(ref, () => ({ node: nodeRef.current }));

  // Center window on first mount if x/y are not set, sized to fit
  useEffect(() => {
    if (win.x == null || win.y == null) {
      const max = maxSize();
      const w = Math.min(win.w || DEFAULT_W, max.w);
      const h = Math.min(win.h || DEFAULT_H, max.h);
      onUpdate(
        win.id,
        clampWindow({
          x: (window.innerWidth - w) / 2,
          y: (window.innerHeight - TASKBAR_H - h) / 2,
          w,
          h,
        })
      );
    }
  }, [win.id, win.x, win.y, win.w, win.h, onUpdate]);

  // Keep the window on-screen when the viewport shrinks (e.g. rotation)
  useEffect(() => {
    function onResize() {
      if (win.state === "maximized" || win.x == null || win.y == null) return;
      const next = clampWindow({
        x: win.x,
        y: win.y,
        w: win.w || DEFAULT_W,
        h: win.h || DEFAULT_H,
      });
      if (
        next.x !== win.x ||
        next.y !== win.y ||
        next.w !== win.w ||
        next.h !== win.h
      ) {
        onUpdate(win.id, next);
      }
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [win.id, win.x, win.y, win.w, win.h, win.state, onUpdate]);

  useEffect(() => {
    function onMove(e) {
      if (dragging.current) {
        const { x, y } = clampWindow({
          x: e.clientX - rel.current.x,
          y: e.clientY - rel.current.y,
          w: win.w || DEFAULT_W,
          h: win.h || DEFAULT_H,
        });
        onUpdate(win.id, { x, y });
      } else if (resizing.current) {
        const dx = e.clientX - sizeRel.current.x;
        const dy = e.clientY - sizeRel.current.y;

        let newW = sizeRel.current.w;
        let newH = sizeRel.current.h;

        if (resizing.current === "br") {
          const max = maxSize();
          newW = Math.min(
            Math.max(Math.min(MIN_W, max.w), sizeRel.current.w + dx),
            Math.max(240, window.innerWidth - (win.x || 0) - EDGE)
          );
          newH = Math.min(
            Math.max(Math.min(MIN_H, max.h), sizeRel.current.h + dy),
            Math.max(200, window.innerHeight - TASKBAR_H - (win.y || 0) - EDGE)
          );
        }

        onUpdate(win.id, { w: newW, h: newH });
      }
    }

    function onUp() {
      dragging.current = false;
      resizing.current = null;
      document.body.style.userSelect = "";
    }

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [win.id, win.x, win.y, win.w, win.h, onUpdate]);

  function headerDown(e) {
    e.stopPropagation();
    onFocus(win.id);
    if (win.state === "maximized") return;
    dragging.current = true;
    rel.current = {
      x: e.clientX - (win.x || 0),
      y: e.clientY - (win.y || 0),
    };
    document.body.style.userSelect = "none";
  }

  function resizeDown(e, direction) {
    e.stopPropagation();
    onFocus(win.id);
    if (win.state === "maximized") return;
    resizing.current = direction;
    sizeRel.current = {
      w: win.w || DEFAULT_W,
      h: win.h || DEFAULT_H,
      x: e.clientX,
      y: e.clientY,
    };
    document.body.style.userSelect = "none";
  }

  const styles = {
    position: "absolute",
    left: win.x ?? 0,
    top: win.y ?? 0,
    width: win.w || DEFAULT_W,
    height: win.h || DEFAULT_H,
    zIndex: focused ? 1000 : 200 + (win.id % 20),
    display: win.state === "minimized" ? "none" : "flex",
    flexDirection: "column",
  };

  if (win.state === "maximized") {
    styles.left = 0;
    styles.top = 0;
    styles.width = "100vw";
    styles.height = "calc(100vh - 48px)";
  }

  const renderedContent =
    typeof win.content === "function"
      ? win.content({ id: win.id, openWindow })
      : win.content;

  return (
    <div
      ref={nodeRef}
      className="window"
      style={styles}
      onMouseDown={() => onFocus(win.id)}
    >
      <div className="window-header" onMouseDown={headerDown}>
        <div style={{ fontWeight: 600 }}>{win.name}</div>
        <div className="window-buttons">
          <button
            onClick={(e) => {
              e.stopPropagation();
              onMinimize(win.id);
            }}
          >
            —
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onMaximize(win.id);
            }}
          >
            □
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onClose(win.id);
            }}
          >
            ✕
          </button>
        </div>
      </div>

      <div className="window-content">{renderedContent}</div>

      {/* bottom-right resize handle */}
      {win.state !== "maximized" && (
        <div
          className="window-resize-br"
          onMouseDown={(e) => resizeDown(e, "br")}
        />
      )}
    </div>
  );
});
