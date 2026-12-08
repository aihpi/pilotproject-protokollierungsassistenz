import { useCallback, useEffect, useRef, useState } from 'react';
import type { LLMConfigPublic } from '../types';
import UsageNotesDialog from './UsageNotesDialog';

export interface LLMSettings {
  configId: string;
  model: string;
  systemPrompt: string;
  // True once the user has edited the prompt for the current (editable) config.
  // Lets hydration keep a user-customised prompt while reseeding an untouched one
  // from the backend (so prompt-file updates reach users and a removed preset's
  // prompt is not carried over to another config).
  promptModified: boolean;
}

interface LLMSettingsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  settings: LLMSettings;
  onSettingsChange: (settings: LLMSettings) => void;
  configs: LLMConfigPublic[];
}

export const DEFAULT_LLM_SETTINGS: LLMSettings = {
  // Seeded from the backend default_id once /api/llm-configs loads.
  configId: '',
  model: '',
  // Seeded from the selected configuration's prompt once /api/llm-configs loads.
  systemPrompt: '',
  promptModified: false,
};

export default function LLMSettingsPanel({
  isOpen,
  onClose,
  settings,
  onSettingsChange,
  configs,
}: LLMSettingsPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  // "Hinweise zur Nutzung" dialog for the selected configuration.
  const [notesOpen, setNotesOpen] = useState(false);
  const closeNotes = useCallback(() => setNotesOpen(false), []);

  // Close on escape key (not while the notes dialog is open: it handles escape itself)
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !notesOpen) onClose();
    };
    if (isOpen) {
      document.addEventListener('keydown', handleEscape);
      return () => document.removeEventListener('keydown', handleEscape);
    }
  }, [isOpen, onClose, notesOpen]);

  // Close on click outside (clicks on the notes dialog and its backdrop do not count)
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (notesOpen) return;
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    if (isOpen) {
      // Delay to prevent immediate close on the same click that opened it
      const timer = setTimeout(() => {
        document.addEventListener('mousedown', handleClickOutside);
      }, 0);
      return () => {
        clearTimeout(timer);
        document.removeEventListener('mousedown', handleClickOutside);
      };
    }
  }, [isOpen, onClose, notesOpen]);

  // The dialog does not outlive the drawer.
  useEffect(() => {
    if (!isOpen) setNotesOpen(false);
  }, [isOpen]);

  const selectedConfig = configs.find((c) => c.id === settings.configId);
  const promptEditable = selectedConfig?.prompt_editable ?? true;
  const usageNotes = selectedConfig?.usage_notes ?? null;
  // Editable configs show the user's (possibly customised) prompt; locked
  // configs show their fixed prompt read-only.
  const displayedPrompt = promptEditable
    ? settings.systemPrompt
    : selectedConfig?.system_prompt ?? '';

  const handleConfigChange = (configId: string) => {
    const cfg = configs.find((c) => c.id === configId);
    setNotesOpen(false);
    onSettingsChange({
      ...settings,
      configId,
      model: cfg?.model ?? settings.model,
      // Load the newly selected preset's prompt instead of carrying over the
      // prompt edited for the previous config.
      systemPrompt: cfg?.system_prompt ?? settings.systemPrompt,
      promptModified: false,
    });
  };

  const handlePromptChange = (systemPrompt: string) => {
    onSettingsChange({ ...settings, systemPrompt, promptModified: true });
  };

  const handleResetPrompt = () => {
    onSettingsChange({
      ...settings,
      systemPrompt: selectedConfig?.system_prompt ?? '',
      promptModified: false,
    });
  };

  if (!isOpen) return null;

  return (
    <>
      {/* Backdrop */}
      <div className="fixed inset-0 bg-black/20 z-40 transition-opacity" />

      {/* Panel */}
      <div
        ref={panelRef}
        className="fixed right-0 top-0 h-full w-96 bg-white shadow-xl z-50 flex flex-col transform transition-transform duration-200 ease-out"
        style={{ transform: isOpen ? 'translateX(0)' : 'translateX(100%)' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900">KI-Einstellungen</h2>
          <button
            onClick={onClose}
            className="p-1 hover:bg-gray-100 rounded-lg transition-colors"
          >
            <svg className="w-5 h-5 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Model configuration */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-3">
              Modellkonfiguration
            </label>
            <select
              value={settings.configId}
              onChange={(e) => handleConfigChange(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none bg-white"
            >
              {configs.length === 0 ? (
                <option value={settings.configId}>{settings.configId}</option>
              ) : (
                configs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} ({c.model})
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Usage notes (only for configurations that ship them) */}
          {usageNotes && (
            <div>
              <button
                type="button"
                onClick={() => setNotesOpen(true)}
                className="w-full flex items-center gap-2 px-3 py-2 text-sm font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors"
              >
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                Hinweise zur Nutzung
              </button>
            </div>
          )}

          {/* System Prompt */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <label className="block text-sm font-medium text-gray-700">
                System-Prompt
              </label>
              {promptEditable && (
                <button
                  onClick={handleResetPrompt}
                  className="text-xs text-blue-600 hover:text-blue-700 flex items-center gap-1"
                >
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                  Standard
                </button>
              )}
            </div>
            <textarea
              value={displayedPrompt}
              onChange={(e) => handlePromptChange(e.target.value)}
              readOnly={!promptEditable}
              rows={16}
              className={`w-full px-3 py-2 text-sm border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none resize-none ${
                promptEditable ? '' : 'bg-gray-100 text-gray-500'
              }`}
              placeholder="System-Prompt eingeben..."
            />
            {promptEditable ? (
              <>
                <p className="mt-2 text-xs text-gray-500">
                  Der System-Prompt definiert, wie die KI die Zusammenfassungen erstellt.
                </p>
                <p className="mt-1 text-xs text-amber-600">
                  {selectedConfig?.prompt_note ??
                    'Hinweis: Eine Änderung des Prompts kann die Qualität verringern, wenn das Modell auf den Standard-Prompt abgestimmt ist.'}
                </p>
              </>
            ) : (
              <p className="mt-2 text-xs text-amber-600">
                Dieser Prompt ist auf das trainierte Modell abgestimmt und kann nicht
                geändert werden.
              </p>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-200 bg-gray-50">
          <p className="text-xs text-gray-500 text-center">
            Einstellungen werden automatisch gespeichert
          </p>
        </div>
      </div>

      {/* Rendered as a sibling of the panel: the panel's inline transform would
          clamp a position:fixed child to the drawer's width. */}
      <UsageNotesDialog
        isOpen={notesOpen}
        title={`Hinweise zur Nutzung: ${selectedConfig?.label ?? ''}`}
        markdown={usageNotes ?? ''}
        onClose={closeNotes}
      />
    </>
  );
}
