import { useEffect, useId, useRef, type ReactNode } from "react";
import { ArrowLeft, ChevronRight, House, X } from "lucide-react";
import { createPortal } from "react-dom";

/** Native modal dialog provides focus containment, Escape, and focus restoration. */
export function ProfileDialog({
  title,
  close,
  children,
  personProfile = false,
  busy = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  personProfile?: boolean;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current!;
    const previousOverflow = document.body.style.overflow;

    dialog.showModal();

    if (personProfile) {
      document.body.style.overflow = "hidden";
      titleRef.current?.focus();
    }

    return () => {
      dialog.close();

      if (personProfile) {
        document.body.style.overflow = previousOverflow;

        requestAnimationFrame(() => {
          document
            .querySelector<HTMLElement>(
              ".profiling .resident-profile-actions button, .profiling .profile-page-header button",
            )
            ?.focus();
        });
      }
    };
  }, [personProfile]);

  function requestClose() {
    if (!busy) close();
  }

  const content = (
    <>
      {personProfile && (
        <div className="person-form-masthead">
          <div className="person-form-brand">
            <House size={32} aria-hidden="true" />
            <strong>Payahan</strong>
            <span>
              Barangay Payahan
              <br />
              Barangay Information System
            </span>
          </div>
          <div className="person-form-breadcrumb">
            Profiling Module
            <ChevronRight size={17} aria-hidden="true" />
            <span>Person Profile</span>
          </div>
        </div>
      )}
      <div className="profile-dialog-header">
        {personProfile ? (
          <>
            <button
              type="button"
              className="secondary person-back-button"
              onClick={requestClose}
              aria-label="Close form"
              disabled={busy}
            >
              <ArrowLeft size={18} aria-hidden="true" />
              Back
            </button>

            <div>
              <h2 id={titleId} ref={titleRef} tabIndex={-1}>
                {title}
              </h2>

              <p>Complete known information. Fields marked * are required.</p>
            </div>
          </>
        ) : (
          <>
            <h2>{title}</h2>

            <button
              type="button"
              className="secondary"
              onClick={requestClose}
              aria-label="Close form"
              disabled={busy}
            >
              <X size={19} aria-hidden="true" />
            </button>
          </>
        )}
      </div>

      <div className="profile-dialog-body">{children}</div>
    </>
  );

  const dialog = (
    <dialog
      ref={ref}
      className={`profile-dialog${personProfile ? " person-profile-dialog resident-form-page" : ""}`}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
    >
      {content}
    </dialog>
  );

  return personProfile ? createPortal(dialog, document.body) : dialog;
}
