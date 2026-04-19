import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import Layout from "@/components/Layout";
import HomePage from "@/pages/HomePage";
import LogsPage from "@/pages/LogsPage";
import StrategyPage from "@/pages/StrategyPage";
import NotFoundPage from "@/pages/NotFoundPage";

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/strategy" element={<StrategyPage />} />
          <Route path="/pipeline" element={<LogsPage />} />
          <Route path="/logs" element={<Navigate to="/pipeline" replace />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
