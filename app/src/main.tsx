import "./polyfills";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

// Imported after the polyfills so Anchor finds Buffer.
const { App } = await import("./App");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
