"use client";
import { useEffect } from "react";
const dirtySections = new Set<symbol>();
const message = "There are unsaved changes. Leave and discard those edits?";
function unload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = "";
}
function navigate(event: MouseEvent) {
  const anchor = (event.target as Element).closest("a[href]");
  if (!anchor) return;
  const destination = new URL(anchor.getAttribute("href")!, window.location.href);
  if (
    destination.origin === location.origin &&
    destination.pathname === location.pathname &&
    destination.search === location.search
  )
    return;
  if (!window.confirm(message)) {
    event.preventDefault();
    event.stopPropagation();
  }
}
function submit(event: SubmitEvent) {
  if (
    (event.target as Element).matches("form[data-workspace-navigation]") &&
    !window.confirm(message)
  ) {
    event.preventDefault();
    event.stopPropagation();
  }
}
export function useUnsavedPatientChanges(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const token = Symbol();
    if (!dirtySections.size) {
      window.addEventListener("beforeunload", unload);
      document.addEventListener("click", navigate, true);
      document.addEventListener("submit", submit, true);
    }
    dirtySections.add(token);
    return () => {
      dirtySections.delete(token);
      if (!dirtySections.size) {
        window.removeEventListener("beforeunload", unload);
        document.removeEventListener("click", navigate, true);
        document.removeEventListener("submit", submit, true);
      }
    };
  }, [dirty]);
}
