import { createRoot } from "react-dom/client";
import { App } from "./router";
import "@/app/globals.css";
import "@/app/auth.css";

const root = document.getElementById("root");
if (!root) throw new Error("Application root is missing.");
createRoot(root).render(<App />);
