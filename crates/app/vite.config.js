import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

// Tauri loads the built files from ./dist; in dev it points the window at this server.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  root: "src-ui",
  resolve: { alias: { "@": fileURLToPath(new URL("./src-ui", import.meta.url)) } },
  clearScreen: false,
  server: { port: 1420, strictPort: true, host: "localhost" },
  build: {
    outDir: "../dist", emptyOutDir: true, target: "es2022",
    // Two pages: the app, and the small floating meeting widget.
    rollupOptions: { input: { main: fileURLToPath(new URL("./src-ui/index.html", import.meta.url)), widget: fileURLToPath(new URL("./src-ui/widget.html", import.meta.url)) } },
  },
  test: { environment: "node" },
});
