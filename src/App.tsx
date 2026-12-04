/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from "react";
import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation } from "react-router-dom";
import Layout from "./components/Layout";
import Dashboard from "./pages/Dashboard";
import AddEntry from "./pages/AddEntry";
import Reports from "./pages/Reports";
import Settings from "./pages/Settings";
import Profile from "./pages/Profile";
import WorkProofCamera from "./pages/WorkProofCamera";
import { FirebaseProvider } from "./components/FirebaseProvider";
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

import { APP_VERSION } from "./constants/version";

function BackButtonHandler() {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const backButtonListener = CapApp.addListener('backButton', ({ canGoBack }) => {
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

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export default function App() {
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    // Notify Capgo that the app has successfully loaded
    // This prevents the app from rolling back to the previous version
    CapacitorUpdater.notifyAppReady().catch((e) => {
      console.warn("CapacitorUpdater notifyAppReady failed", e);
    });

    let isChecking = false;

    const checkForUpdates = async () => {
      const platform = Capacitor.getPlatform();
      if (isChecking || (platform !== 'android' && platform !== 'ios')) return;
      isChecking = true;

      try {
        const HOSTING_URL = "https://my-overtime-app.web.app";
        const response = await fetch(`${HOSTING_URL}/version.json?t=${Date.now()}`);
        if (!response.ok) throw new Error(`Failed to fetch version info (${response.status})`);

        const remoteData = await response.json();
        const remoteVersion = typeof remoteData?.version === 'string' ? remoteData.version : '';
        const remoteUrl = typeof remoteData?.url === 'string' ? remoteData.url : '';

        if (!remoteVersion || !remoteUrl) {
          throw new Error("Invalid version.json payload");
        }

        if (compareSemver(remoteVersion, APP_VERSION) > 0) {
          const bundle = await CapacitorUpdater.download({
            url: remoteUrl,
            version: remoteVersion
          });
          await CapacitorUpdater.set(bundle);
          await CapacitorUpdater.reload();
        }
      } catch (e) {
        console.error("OTA update check failed", e);
      } finally {
        isChecking = false;
      }
    };

    checkForUpdates();

    const handleAppStateChange = (state: { isActive: boolean }) => {
      if (state.isActive) {
        checkForUpdates();
      }
    };

    const listener = CapApp.addListener('appStateChange', handleAppStateChange);

    return () => {
      listener.then(l => l.remove());
    };
  }, []);

  return (
    <FirebaseProvider>
      <BrowserRouter>
        <BackButtonHandler />
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route index element={<Dashboard />} />
            <Route path="add" element={<AddEntry />} />
            <Route path="edit/:id" element={<AddEntry />} />
            <Route path="reports" element={<Reports />} />
            <Route path="work-proof" element={<WorkProofCamera />} />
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
    </FirebaseProvider>
  );
}
