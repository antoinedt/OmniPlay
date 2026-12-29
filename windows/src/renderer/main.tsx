import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.js";
import "./styles.css";
import { startGamepad } from "./lib/gamepad.js";

// Game controllers (Xbox-style pads, ROG Ally…) drive the whole app.
startGamepad();

const container = document.getElementById("root");
if (!container) throw new Error("Missing #root element");

createRoot(container).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
