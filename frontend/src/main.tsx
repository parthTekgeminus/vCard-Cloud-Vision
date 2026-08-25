import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Routes, Route } from "react-router-dom";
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
import { Settings } from "./pages/auth/Settings";
import { VerifyEmail } from "./pages/auth/VerifyEmail";
import { ForgotPassword } from "./pages/auth/ForgotPassword";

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
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />

          <Route element={<App />}>
            <Route index element={<Dashboard />} />
            <Route path="scan" element={<Capture />} />
            <Route path="review/:jobId" element={<Review />} />
            <Route path="contacts" element={<Contacts />} />
            <Route path="contacts/:contactId" element={<ContactEdit />} />
            <Route path="settings" element={<Settings />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  </React.StrictMode>
);