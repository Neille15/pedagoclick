import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";

export default function Drawer({ title, onClose, children, wide = false, busy = false }) {
  const dialog = useRef(null);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement;
    element.showModal();
    return () => {
      if (element.open) element.close();
      if (opener?.isConnected) opener.focus();
      else document.getElementById("workspace-content")?.focus();
    };
  }, []);

  function dismiss(event) {
    const element = event.currentTarget.closest("dialog");
    if (busy || !element?.open || element.hasAttribute("data-closing")) return;

    // Keep the dialog modal until its exit finishes so focus cannot move behind it.
    element.dataset.closing = "";
    const fade = element
      .getAnimations()
      .find((animation) => animation.transitionProperty === "opacity");
    if (!fade) {
      onClose();
      return;
    }

    function finish() {
      if (element.isConnected) onClose();
    }
    fade.finished.then(finish, finish);
  }

  return (
    <dialog
      ref={dialog}
      className={wide ? "workspace-dialog workspace-dialog-wide" : "workspace-dialog"}
      aria-labelledby={titleId}
      onClickCapture={(event) => {
        if (!event.currentTarget.hasAttribute("data-closing")) return;
        event.preventDefault();
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        if (event.currentTarget.hasAttribute("data-closing")) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        if (CSS.supports("selector(select:open)") && event.target.closest("select:open")) return;
        event.preventDefault();
        event.stopPropagation();
        dismiss(event);
      }}
      onCancel={(event) => {
        event.preventDefault();
        dismiss(event);
      }}
    >
      <header className="dialog-heading">
        <h2 id={titleId}>{title}</h2>
        <button
          className="dialog-close"
          type="button"
          disabled={busy}
          aria-label="Close"
          onClick={dismiss}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </header>
      <div className="dialog-content stack">
        {typeof children === "function" ? children(dismiss) : children}
      </div>
    </dialog>
  );
}
