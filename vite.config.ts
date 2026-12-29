import { defineConfig } from "vite";
import { reactRouter } from "@react-router/dev/vite";

export default defineConfig({
    plugins: [reactRouter()],
    server: {
        proxy: { "/api": { target: "http://127.0.0.1:38890", changeOrigin: true } },
    },
});
