import { useState, useEffect } from "react";
import Layout from "./components/Layout";
import StepIndicator from "./components/StepIndicator";
import UploadStep from "./components/UploadStep";
import ProcessingStep from "./components/ProcessingStep";
import AssignmentStep from "./components/AssignmentStep";
import SummaryStep from "./components/SummaryStep";
import LLMSettingsPanel, {
  DEFAULT_LLM_SETTINGS,
  type LLMSettings,
} from "./components/LLMSettingsPanel";
import {
  startTranscription as apiStartTranscription,
  pollTranscription,
  generateSummary,
  checkBackendHealth,
  reportSessionComplete,
  getLLMConfigs,
} from "./api";
import type { TranscriptLine, LLMConfigPublic } from "./types";

// LocalStorage key for LLM settings
const LLM_SETTINGS_KEY = "llm-settings";

// Implicit TOP title when no TOPs are defined
const DEFAULT_TOP_TITLE = "Gesamtes Gespräch";

export default function App() {
  // Current step in wizard
  const [currentStep, setCurrentStep] = useState(1);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingProgress, setProcessingProgress] = useState(0);
  const [processingStatus, setProcessingStatus] = useState("");
  const [processingError, setProcessingError] = useState<string | null>(null);

  // Backend status
  const [backendAvailable, setBackendAvailable] = useState<boolean | null>(
    null
  );

  // Data state
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [tops, setTops] = useState<string[]>(["", "", ""]);
  const [transcript, setTranscript] = useState<TranscriptLine[]>([]);
  const [assignments, setAssignments] = useState<(number | null)[]>([]);
  const [summaries, setSummaries] = useState<Record<number, string>>({});
  const [isGeneratingSummary, setIsGeneratingSummary] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [speakerNames, setSpeakerNames] = useState<Record<string, string>>({});
  const [skippedAssignment, setSkippedAssignment] = useState(false);

  // Helper to apply speaker name mappings to transcript lines for summarization
  const applySpeakerNames = (lines: TranscriptLine[]): TranscriptLine[] => {
    return lines.map((line) => ({
      ...line,
      speaker: speakerNames[line.speaker]?.trim() || line.speaker,
    }));
  };

  // Telemetry state
  const [jobId, setJobId] = useState<string | null>(null);

  // LLM Settings state
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [llmSettings, setLlmSettings] = useState<LLMSettings>(() => {
    // Load from localStorage on initial render
    try {
      const saved = localStorage.getItem(LLM_SETTINGS_KEY);
      if (saved) {
        // Merge over defaults so older entries gain new fields (e.g. configId)
        return { ...DEFAULT_LLM_SETTINGS, ...JSON.parse(saved) };
      }
    } catch (e) {
      console.error("Failed to load LLM settings from localStorage:", e);
    }
    return DEFAULT_LLM_SETTINGS;
  });

  // Available model configurations, fetched from the backend
  const [llmConfigs, setLlmConfigs] = useState<LLMConfigPublic[]>([]);
  // System prompt used for the no-TOP "whole conversation" path
  const [genericPrompt, setGenericPrompt] = useState<string>("");
  // Prompt for the no-TOP path. A fine-tuned config keeps its own prompt there.
  const noTopPrompt =
    llmConfigs.find((c) => c.id === llmSettings.configId)?.uses_generic_prompt ===
    false
      ? llmSettings.systemPrompt
      : genericPrompt;
  // Whether the initial /api/llm-configs fetch has settled. Config-dependent
  // requests (summary, telemetry) must wait for this so they don't go out with
  // the empty seed values in DEFAULT_LLM_SETTINGS.
  const [configsReady, setConfigsReady] = useState(false);

  // Check backend availability on mount
  useEffect(() => {
    checkBackendHealth().then(setBackendAvailable);
  }, []);

  // Load model configurations on mount and seed the prompt/model if unset
  useEffect(() => {
    getLLMConfigs()
      .then((data) => {
        setLlmConfigs(data.configs);
        setGenericPrompt(data.generic_prompt);
        setLlmSettings((prev) => {
          // Validate the stored configId: if it is unset or no longer offered
          // by the backend, fall back to the backend default_id rather than
          // sending an unknown id (the backend rejects unknown ids with KeyError).
          const known = data.configs.some((c) => c.id === prev.configId);
          const configId = known ? prev.configId : data.default_id;
          const active = data.configs.find((c) => c.id === configId);
          // Only keep the stored prompt when the user explicitly edited it for a
          // config that is still offered and still editable. Otherwise reseed from
          // the config so backend prompt-file updates reach users and a removed
          // preset's prompt is never sent under a different config.
          const keepPrompt =
            known && prev.promptModified && (active?.prompt_editable ?? false);
          return {
            ...prev,
            configId,
            model: active?.model || prev.model || "",
            systemPrompt: keepPrompt
              ? prev.systemPrompt
              : active?.system_prompt ?? "",
            promptModified: keepPrompt ? prev.promptModified : false,
          };
        });
      })
      .catch((e) => console.error("Failed to load LLM configs:", e))
      // Mark hydration as settled either way: on failure the backend still
      // resolves an empty config_id to its default, so the flow should proceed.
      .finally(() => setConfigsReady(true));
  }, []);

  // Save LLM settings to localStorage when they change
  useEffect(() => {
    try {
      localStorage.setItem(LLM_SETTINGS_KEY, JSON.stringify(llmSettings));
    } catch (e) {
      console.error("Failed to save LLM settings to localStorage:", e);
    }
  }, [llmSettings]);

  // Start transcription via backend API
  const startTranscription = async () => {
    if (!audioFile) return;

    setIsProcessing(true);
    setProcessingProgress(0);
    setProcessingStatus("Audio wird hochgeladen...");
    setProcessingError(null);

    try {
      // Start transcription job
      const job = await apiStartTranscription(audioFile);

      // Store job ID for telemetry
      setJobId(job.job_id);

      // Poll for completion
      const completedJob = await pollTranscription(
        job.job_id,
        (progress, message) => {
          setProcessingProgress(progress);
          setProcessingStatus(message);
        }
      );

      // Set transcript and audio URL
      const transcriptResult = completedJob.transcript ?? [];
      setTranscript(transcriptResult);

      // Set audio URL for playback (use relative URL to go through nginx proxy)
      if (completedJob.audio_url) {
        const baseUrl = import.meta.env.VITE_API_URL || "";
        setAudioUrl(`${baseUrl}${completedJob.audio_url}`);
      }

      setIsProcessing(false);

      // Check if TOPs were defined
      const hasTops = tops.some((t) => t.trim() !== "");
      if (hasTops) {
        // Normal flow: go to assignment step
        setSkippedAssignment(false);
        setAssignments(new Array(transcriptResult.length).fill(null));
        setCurrentStep(2);
      } else {
        // No TOPs: create a single implicit TOP and auto-assign all lines
        setSkippedAssignment(true);
        setTops([DEFAULT_TOP_TITLE]);
        setAssignments(new Array(transcriptResult.length).fill(0));
        setCurrentStep(3);
        // Auto-generate summary for the entire conversation
        generateSummaryForAll(transcriptResult, job.job_id);
      }
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "Unbekannter Fehler";
      setProcessingError(errorMessage);
      setProcessingStatus(`Fehler: ${errorMessage}`);
      // Keep processing screen to show error
    }
  };

  // Generate summary for entire conversation (when no TOPs are defined)
  const generateSummaryForAll = async (
    transcriptLines: TranscriptLine[],
    currentJobId: string
  ) => {
    setIsGeneratingSummary(true);
    setSummaries({ 0: "Zusammenfassung wird generiert..." });

    try {
      const result = await generateSummary(
        DEFAULT_TOP_TITLE,
        applySpeakerNames(transcriptLines),
        {
          configId: llmSettings.configId,
          model: llmSettings.model,
          systemPrompt: noTopPrompt,
          topIndex: 1,
        }
      );
      setSummaries({ 0: result.summary });

      // Send telemetry
      if (currentJobId) {
        reportSessionComplete({
          jobId: currentJobId,
          topCount: 1,
          protocolCharCount: result.summary.length,
          summarizationDurationSeconds: result.durationSeconds,
          llmModel: llmSettings.model,
          systemPrompt: noTopPrompt,
          configId: llmSettings.configId,
        });
      }
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "Unbekannter Fehler";
      setSummaries({ 0: `Fehler: ${errorMessage}` });
    } finally {
      setIsGeneratingSummary(false);
    }
  };

  // Handle step navigation
  const handleStep1Next = () => {
    if (!backendAvailable) {
      // Show error - backend not available
      alert("Backend nicht erreichbar.");
      return;
    }
    if (!configsReady) {
      // Avoid starting a run before the config hydration has settled, which
      // would let the no-TOP auto-summary and telemetry go out with empty
      // config/model values.
      alert("Modellkonfigurationen werden noch geladen. Bitte erneut versuchen.");
      return;
    }
    startTranscription();
  };

  const handleStep2Next = async () => {
    // Move to step 3 first
    setCurrentStep(3);

    let totalDuration = 0;

    // Generate summaries for each TOP with assigned lines
    const validTops = tops.filter((t) => t.trim() !== "");
    const newSummaries: Record<number, string> = {};

    console.log(`[Summary] Starting generation for ${validTops.length} TOPs`);

    for (let index = 0; index < validTops.length; index++) {
      const topLines = transcript.filter((_, i) => assignments[i] === index);
      console.log(
        `[Summary] TOP ${index + 1}: ${topLines.length} lines assigned`
      );

      if (topLines.length > 0) {
        // Set placeholder while generating
        newSummaries[index] = "Zusammenfassung wird generiert...";
        setSummaries({ ...newSummaries });

        try {
          console.log(`[Summary] Generating summary for TOP ${index + 1}...`);
          const result = await generateSummary(
            validTops[index]!,
            applySpeakerNames(topLines),
            {
              configId: llmSettings.configId,
              model: llmSettings.model,
              systemPrompt: llmSettings.systemPrompt,
              topIndex: index + 1,
            }
          );
          console.log(
            `[Summary] TOP ${index + 1} complete, length: ${
              result.summary.length
            }, duration: ${result.durationSeconds}s`
          );
          newSummaries[index] = result.summary;
          totalDuration += result.durationSeconds;
          setSummaries({ ...newSummaries });
        } catch (error) {
          console.error(`[Summary] TOP ${index + 1} failed:`, error);
          const errorMessage =
            error instanceof Error ? error.message : "Unbekannter Fehler";
          newSummaries[index] = `Fehler: ${errorMessage}`;
          setSummaries({ ...newSummaries });
        }
      } else {
        console.log(`[Summary] TOP ${index + 1}: skipped (no lines)`);
      }
    }

    console.log(
      `[Summary] All TOPs processed, total duration: ${totalDuration}s`
    );

    // Send telemetry after all summaries are generated
    if (jobId) {
      const protocolCharCount = Object.values(newSummaries).reduce(
        (sum, s) => sum + (s?.length || 0),
        0
      );
      reportSessionComplete({
        jobId,
        topCount: validTops.length,
        protocolCharCount,
        summarizationDurationSeconds: totalDuration,
        llmModel: llmSettings.model,
        systemPrompt: llmSettings.systemPrompt,
        configId: llmSettings.configId,
      });
      console.log(`[Summary] Telemetry sent`);
    }
  };

  const handleStep2Back = () => {
    setCurrentStep(1);
    setTranscript([]);
    setAssignments([]);
    setProcessingError(null);
    setAudioUrl(null);
  };

  const handleStep3Back = () => {
    if (skippedAssignment) {
      // Go back to upload step, reset auto-created TOP
      setCurrentStep(1);
      setTops(["", "", ""]);
      setTranscript([]);
      setAssignments([]);
      setSummaries({});
      setAudioUrl(null);
      setSkippedAssignment(false);
      setIsGeneratingSummary(false);
    } else {
      setCurrentStep(2);
    }
  };

  const handleRegenerateSummary = async (topIndex: number) => {
    setIsGeneratingSummary(true);

    const validTops = tops.filter((t) => t.trim() !== "");
    const topLines = transcript.filter((_, i) => assignments[i] === topIndex);
    const prompt = skippedAssignment ? noTopPrompt : llmSettings.systemPrompt;

    try {
      const result = await generateSummary(
        validTops[topIndex]!,
        applySpeakerNames(topLines),
        {
          configId: llmSettings.configId,
          model: llmSettings.model,
          systemPrompt: prompt,
          topIndex: topIndex + 1,
        }
      );
      setSummaries((prev) => ({ ...prev, [topIndex]: result.summary }));
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "Unbekannter Fehler";
      setSummaries((prev) => ({
        ...prev,
        [topIndex]: `Fehler: ${errorMessage}`,
      }));
    }

    setIsGeneratingSummary(false);
  };

  const handleRetry = () => {
    setProcessingError(null);
    setIsProcessing(false);
  };

  // Filter out empty TOPs for display
  const validTops = tops.filter((t) => t.trim() !== "");

  return (
    <Layout onSettingsClick={() => setIsSettingsOpen(true)}>
      {/* LLM Settings Panel */}
      <LLMSettingsPanel
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={llmSettings}
        onSettingsChange={setLlmSettings}
        configs={llmConfigs}
      />

      {/* Backend status indicator */}
      {backendAvailable === false && (
        <div className="mb-4 p-3 bg-yellow-50 border border-yellow-200 rounded-lg text-sm text-yellow-800">
          Backend nicht erreichbar.
        </div>
      )}

      {!isProcessing && <StepIndicator currentStep={currentStep} />}

      {isProcessing ? (
        <div>
          <ProcessingStep
            progress={processingProgress}
            status={processingStatus}
          />
          {processingError && (
            <div className="mt-4 text-center">
              <p className="text-red-600 mb-4">{processingError}</p>
              <button
                onClick={handleRetry}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
              >
                Erneut versuchen
              </button>
            </div>
          )}
        </div>
      ) : currentStep === 1 ? (
        <UploadStep
          onNext={handleStep1Next}
          audioFile={audioFile}
          setAudioFile={setAudioFile}
          tops={tops}
          setTops={setTops}
          llmSettings={llmSettings}
        />
      ) : currentStep === 2 ? (
        <AssignmentStep
          onNext={handleStep2Next}
          onBack={handleStep2Back}
          tops={validTops}
          transcript={transcript}
          assignments={assignments}
          setAssignments={setAssignments}
          audioUrl={audioUrl ?? undefined}
          speakerNames={speakerNames}
          setSpeakerNames={setSpeakerNames}
        />
      ) : (
        <SummaryStep
          onBack={handleStep3Back}
          tops={validTops}
          transcript={transcript}
          assignments={assignments}
          summaries={summaries}
          setSummaries={setSummaries}
          onRegenerateSummary={handleRegenerateSummary}
          isGenerating={isGeneratingSummary}
          audioUrl={audioUrl ?? undefined}
          speakerNames={speakerNames}
        />
      )}
    </Layout>
  );
}
