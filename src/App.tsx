/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect } from "react";
import { BrowserRouter, Routes, Route, useNavigate, useLocation } from "react-router-dom";
import Layout from "./components/Layout";
import Dashboard from "./pages/Dashboard";
import AddEntry from "./pages/AddEntry";
import Reports from "./pages/Reports";
import Settings from "./pages/Settings";
import Profile from "./pages/Profile";
import WorkProofCamera from "./pages/WorkProofCamera";
import { BankSmsScreen } from "./modules/bank-sms";
import { Capacitor } from '@capacitor/core';
import { CapacitorUpdater } from '@capgo/capacitor-updater';
import { App as CapApp } from '@capacitor/app';

import LanguageSettings from "./pages/settings/Language";
import NotificationSettings from "./pages/settings/Notifications";
import OvertimeSettings from "./pages/settings/Overtime";
import TimeFormatSettings from "./pages/settings/TimeFormat";
import SecuritySettings from "./pages/settings/Security";
import DataManagement from "./pages/settings/DataManagement";
import AppearanceSettings from "./pages/settings/Appearance";

function BackButtonHandler() {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const backButtonListener = CapApp.addListener('backButton', () => {
      if (location.pathname === '/') {
        CapApp.exitApp();
      } else {
        navigate(-1);
      }
    });

    return () => {
      backButtonListener.then(l => l.remove());
    };
  }, [location.pathname, navigate]);

  return null;
}

export default function App() {
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    // Notify Capgo that the local bundle loaded cleanly (autoUpdate is disabled for offline operation)
    CapacitorUpdater.notifyAppReady().catch((e) => {
      console.warn("CapacitorUpdater notifyAppReady failed", e);
    });
  }, []);

  return (
    <BrowserRouter>
      <BackButtonHandler />
      <Routes>
        <Route path="/" element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="add" element={<AddEntry />} />
          <Route path="edit/:id" element={<AddEntry />} />
          <Route path="reports" element={<Reports />} />
          <Route path="work-proof" element={<WorkProofCamera />} />
          <Route path="bank-sms" element={<BankSmsScreen />} />
          <Route path="settings" element={<Settings />} />
          <Route path="profile" element={<Profile />} />
          <Route path="settings/language" element={<LanguageSettings />} />
          <Route path="settings/notifications" element={<NotificationSettings />} />
          <Route path="settings/overtime" element={<OvertimeSettings />} />
          <Route path="settings/time-format" element={<TimeFormatSettings />} />
          <Route path="settings/security" element={<SecuritySettings />} />
          <Route path="settings/data-management" element={<DataManagement />} />
          <Route path="settings/appearance" element={<AppearanceSettings />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
