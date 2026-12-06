import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import "./vorp-theme.css";

// In a plain browser (pnpm dev without Tauri), serve sample data so the UI can be previewed.
if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) await import("./dev/mockTauri");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
