import React, { useState } from "react";
import { useStrings } from "../../hooks/useStrings";
import { StorageService } from "../../services/storage";
import { Download, Upload, Trash2, AlertTriangle, ArrowLeft } from "lucide-react";
import { useNavigate } from "react-router-dom";

export default function DataManagement() {
  const STRINGS = useStrings();
  const navigate = useNavigate();
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleClearData = () => {
    setShowClearConfirm(false);
    StorageService.clearAllData();
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setErrorMessage(null);
    const success = await StorageService.importData(file);
    if (!success) {
      setErrorMessage("Failed to import data. Please ensure the file is a valid backup.");
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex items-center space-x-4">
        <button onClick={() => navigate(-1)} className="p-2 -ml-2 text-on-surface-variant hover:text-primary transition-colors">
          <ArrowLeft className="w-6 h-6" />
        </button>
        <h1 className="text-2xl font-bold text-on-surface">{STRINGS.settings.dataManagement}</h1>
      </header>

      {errorMessage && (
        <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-500 text-sm font-medium">
          {errorMessage}
        </div>
      )}

      <div className="space-y-4">
        <button
          onClick={() => StorageService.exportData()}
          className="w-full flex items-center space-x-4 p-5 bg-surface-variant/30 rounded-2xl border border-outline/10 hover:bg-primary/5 transition-colors"
        >
          <div className="p-2 bg-primary/10 rounded-xl">
            <Download className="w-5 h-5 text-primary" />
          </div>
          <div className="text-left">
            <p className="font-medium text-on-surface">{STRINGS.settings.exportData}</p>
            <p className="text-xs text-on-surface-variant opacity-60">{STRINGS.settings.saveJsonDesc}</p>
          </div>
        </button>

        <label className="w-full flex items-center space-x-4 p-5 bg-surface-variant/30 rounded-2xl border border-outline/10 hover:bg-secondary/5 transition-colors cursor-pointer">
          <input
            type="file"
            accept=".json"
            onChange={handleImport}
            className="hidden"
          />
          <div className="p-2 bg-secondary/10 rounded-xl">
            <Upload className="w-5 h-5 text-secondary" />
          </div>
          <div className="text-left">
            <p className="font-medium text-on-surface">{STRINGS.settings.importData}</p>
            <p className="text-xs text-on-surface-variant opacity-60">{STRINGS.settings.restoreJsonDesc}</p>
          </div>
        </label>

        <div className="pt-4">
          <div className="bg-red-500/5 border border-red-500/20 rounded-3xl p-6 space-y-4">
            <div className="flex items-center space-x-2 text-red-500">
              <AlertTriangle className="w-5 h-5" />
              <p className="font-bold uppercase tracking-wider text-xs">{STRINGS.settings.dangerZone}</p>
            </div>
            <p className="text-sm text-on-surface-variant">
              {STRINGS.settings.clearDataDescription}
            </p>
            <button
              onClick={() => setShowClearConfirm(true)}
              className="w-full flex items-center justify-center space-x-2 p-4 bg-red-500 text-white rounded-2xl font-bold hover:bg-red-600 active:scale-95 transition-all"
            >
              <Trash2 className="w-5 h-5" />
              <span>{STRINGS.settings.clearData}</span>
            </button>
          </div>
        </div>
      </div>

      {showClearConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            onClick={() => setShowClearConfirm(false)}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
          />
          <div className="relative bg-surface p-6 rounded-3xl shadow-2xl max-w-sm w-full space-y-4">
            <div className="flex items-center space-x-3 text-red-500">
              <AlertTriangle className="w-6 h-6" />
              <h3 className="text-lg font-bold">{STRINGS.settings.clearData}</h3>
            </div>
            <p className="text-on-surface-variant text-sm leading-relaxed">
              {STRINGS.settings.clearDataConfirm}
            </p>
            <div className="flex space-x-3 pt-2">
              <button
                onClick={() => setShowClearConfirm(false)}
                className="flex-1 py-3 px-4 rounded-xl font-bold text-on-surface-variant hover:bg-surface-variant transition-colors"
              >
                {STRINGS.common.cancel}
              </button>
              <button
                onClick={handleClearData}
                className="flex-1 py-3 px-4 rounded-xl font-bold bg-red-500 text-white hover:bg-red-600 shadow-lg shadow-red-500/20 transition-all active:scale-95"
              >
                {STRINGS.common.delete}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
