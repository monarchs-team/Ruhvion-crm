"use client";

import { useEffect, useRef } from "react";

/** Opens the view named in the address, such as #quotation/<id>, when the page loads and when the address changes. */
export function useHashView(open: (view: string, id: string) => void) {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    const read = () => {
      const [view, id = ""] = decodeURIComponent(window.location.hash.slice(1)).split("/");
      if (view) latest.current(view, id);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
}
