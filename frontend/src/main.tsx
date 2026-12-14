import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import PwaStatus from "./pwa/PwaStatus";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { ThemeProvider } from "./ThemeProvider";
import "./styles.css";
import "./styles/professional.css";
import "./styles/responsive.css";
import "./styles/theme.css";
import "./styles/ash-pencil.css";

const queryClient = new QueryClient();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <BrowserRouter>
            <PwaStatus />
            <App />
          </BrowserRouter>
        </ThemeProvider>
      </QueryClientProvider>
    </AppErrorBoundary>
  </React.StrictMode>,
);
