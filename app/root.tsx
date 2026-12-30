import type { ReactNode } from "react";
import { Links, Outlet, Scripts } from "react-router";
import { ThemeProvider } from "@mui/material/styles";
import CssBaseline from "@mui/material/CssBaseline";
import CircularProgress from "@mui/material/CircularProgress";
import { theme } from "./theme";
import "./app.css";

export function Layout({ children }: { children: ReactNode }) {
    return (
        <html lang="en">
            <head>
                <meta charSet="utf-8" />
                <meta name="viewport" content="width=device-width, initial-scale=1" />
                <title>FluxDown Auto Extract</title>
                <link rel="icon" type="image/svg+xml" href="/icon.svg" />
                <Links />
            </head>
            <body>
                {children}
                <Scripts />
            </body>
        </html>
    );
}

export function HydrateFallback() {
    return (
        <div className="loading">
            <CircularProgress aria-label="Loading settings" />
        </div>
    );
}

export default function App() {
    return (
        <ThemeProvider theme={theme}>
            <CssBaseline />
            <Outlet />
        </ThemeProvider>
    );
}
