import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { FloatingFocusApp } from "./FloatingFocusApp";
import "./styles.css";
import "./floatingFocus.css";

const rendererView = new URLSearchParams(window.location.search).get("view");
const isFloatingView = rendererView === "floating";
document.documentElement.dataset.rendererView = isFloatingView ? "floating" : "main";
if (isFloatingView) document.title = "专注队列";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isFloatingView ? <FloatingFocusApp /> : <App />}
  </React.StrictMode>
);

if (!isFloatingView && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register(new URL("sw.js", window.location.href));
  });
}
