import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import "@fortawesome/fontawesome-free/css/all.min.css";
import App from "./App";
import Dashboard from "./pages/Dashboard";
import Capture from "./pages/Capture";
import Review from "./pages/Review";
import Contacts from "./pages/Contacts";
import ContactEdit from "./pages/ContactEdit";
import "./index.css";

import { AuthProvider } from "./context/AuthContext";
import { Login } from "./pages/auth/Login";
import { Signup } from "./pages/auth/Signup";
import Account from "./pages/Account";

import { registerSW } from 'virtual:pwa-register';


if ('serviceWorker' in navigator) {
  registerSW({ immediate: true });
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AuthProvider>
      <BrowserRouter basename="/">
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />

          <Route element={<App />}>
            <Route index element={<Dashboard />} />
            <Route path="cards" element={<Contacts key="cards" filter="all" />} />
            <Route path="contacts" element={<Navigate to="/cards" replace />} />
            <Route path="starred" element={<Contacts key="starred" filter="starred" />} />
            <Route path="account" element={<Account />} />
            <Route path="settings" element={<Navigate to="/account" replace />} />
            <Route path="dashboard" element={<Navigate to="/" replace />} />
            <Route path="scan" element={<Capture />} />
            <Route path="review/:jobId" element={<Review />} />
            <Route path="contacts/:contactId" element={<ContactEdit />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  </React.StrictMode>
);