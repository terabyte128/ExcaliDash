import "@excalidraw/excalidraw/index.css";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { Excalidraw, MainMenu, getSceneVersion } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { ArrowLeft, Loader2, Save, Trash2 } from "lucide-react";
import * as api from "../api";
import type { Collection } from "../types";
import { ConfirmModal } from "../components/ConfirmModal";
import { useTheme } from "../context/ThemeContext";
import { usePreference } from "../context/PreferencesContext";
import { getInitialLangCode } from "../components/LanguageSelector";
import { DEFAULT_GRID_STEP } from "../components/GridStepSelector";
import { makeSvgPreview } from "../utils/importHelpers";
import {
  deleteScratchSketch,
  loadScratchSketch,
  saveScratchSketch,
  type ScratchSketch,
} from "../utils/scratchStore";
import {
  UIOptions,
  getPersistedAppState,
  hasRenderableElements,
  validateEmbeddableUrl,
} from "./editor/shared";
import { useKeyboardLayoutFix } from "./editor/useKeyboardLayoutFix";

const AUTOSAVE_DELAY_MS = 400;

function SaveSketchDialog({
  saving,
  error,
  onSave,
  onCancel,
}: {
  saving: boolean;
  error: string;
  onSave: (name: string, collectionId: string | null) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("Untitled Sketch");
  const [collectionId, setCollectionId] = useState("");
  const [collections, setCollections] = useState<Collection[]>([]);
  useEffect(() => {
    api
      .getCollections()
      .then((all) =>
        setCollections(
          all.filter(
            (collection) =>
              collection.id !== "trash" &&
              (collection.isOwner !== false ||
                collection.sharedRole === "edit"),
          ),
        ),
      )
      .catch(() => setCollections([]));
  }, []);

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-neutral-900/20 backdrop-blur-sm"
        onClick={saving ? undefined : onCancel}
      />
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Save sketch"
        className="relative w-full max-w-md space-y-4 rounded-2xl border-2 border-slate-800 bg-white p-6 shadow-[3px_3px_0px_0px_rgba(30,41,59,0.9)] dark:border-neutral-700 dark:bg-neutral-900"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape" && !saving) onCancel();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          onSave(name.trim() || "Untitled Sketch", collectionId || null);
        }}
      >
        <h2 className="text-xl font-bold text-neutral-900 dark:text-neutral-100">
          Save sketch
        </h2>
        <label className="block text-sm font-semibold text-neutral-700 dark:text-neutral-300">
          Name
          <input
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={255}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 font-normal focus:outline-indigo-500 dark:border-neutral-700"
          />
        </label>
        <label className="block text-sm font-semibold text-neutral-700 dark:text-neutral-300">
          Collection
          <select
            value={collectionId}
            onChange={(event) => setCollectionId(event.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 font-normal focus:outline-indigo-500 dark:border-neutral-700 dark:bg-neutral-900"
          >
            <option value="">Unorganized</option>
            {collections.map((collection) => (
              <option key={collection.id} value={collection.id}>
                {collection.name}
              </option>
            ))}
          </select>
        </label>
        {error && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="ui-button-secondary flex-1 px-4 py-2.5"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="ui-button-primary flex-1 gap-2 px-4 py-2.5"
          >
            {saving && <Loader2 size={16} className="animate-spin" />}
            Save
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

export const Scratch: React.FC = () => {
  useKeyboardLayoutFix();
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const [langCode] = usePreference("language", getInitialLangCode());
  const [gridStep] = usePreference("gridStep", DEFAULT_GRID_STEP);
  const [initialData, setInitialData] = useState<any>(null);
  const [hasContent, setHasContent] = useState(false);
  const [showSave, setShowSave] = useState(false);
  const [showDiscard, setShowDiscard] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const excalidrawAPI = useRef<ExcalidrawImperativeAPI | null>(null);
  const pending = useRef<ScratchSketch | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSignature = useRef("");
  const hasStoredSketch = useRef(false);
  // Once saved or discarded, stop writing so the sketch isn't recreated.
  const closed = useRef(false);

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const sketch = pending.current;
    pending.current = null;
    if (!sketch || closed.current) return;
    try {
      await saveScratchSketch(sketch);
      hasStoredSketch.current = true;
    } catch (error) {
      console.error("Failed to save sketch locally", error);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadScratchSketch()
      .catch(() => null)
      .then((sketch) => {
        if (cancelled) return;
        hasStoredSketch.current = !!sketch;
        setHasContent(hasRenderableElements(sketch?.elements));
        setInitialData({
          elements: sketch?.elements ?? [],
          appState: {
            gridStep,
            ...sketch?.appState,
            collaborators: new Map(),
          },
          files: sketch?.files ?? {},
          scrollToContent: true,
        });
      });
    return () => {
      cancelled = true;
    };
    // Load once; later preference changes don't reset the canvas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
      void flush();
    };
  }, [flush]);

  const handleChange = (
    elements: readonly any[],
    appState: any,
    files: Record<string, any>,
  ) => {
    if (closed.current) return;
    const persistedAppState = getPersistedAppState(appState);
    const signature = `${getSceneVersion(elements)}|${Object.keys(files).length}|${JSON.stringify(persistedAppState)}`;
    if (signature === lastSignature.current) return;
    lastSignature.current = signature;
    const renderable = hasRenderableElements(elements);
    setHasContent(renderable);
    // Opening an empty sketch shouldn't create one.
    if (!renderable && !hasStoredSketch.current) return;
    pending.current = {
      elements,
      appState: persistedAppState,
      files,
      updatedAt: Date.now(),
    };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), AUTOSAVE_DELAY_MS);
  };

  const leave = async () => {
    await flush();
    navigate("/");
  };

  const save = async (name: string, collectionId: string | null) => {
    const editor = excalidrawAPI.current;
    if (!editor) return;
    setSaving(true);
    setSaveError("");
    try {
      const elements = editor.getSceneElements();
      const appState = getPersistedAppState(editor.getAppState());
      const files = editor.getFiles();
      const preview = await makeSvgPreview([...elements], appState, files)
        .then((svg) => svg.outerHTML)
        .catch(() => null);
      const { id } = await api.createDrawingFromScene({
        name,
        collectionId,
        elements,
        appState,
        files,
        preview,
      });
      closed.current = true;
      if (timer.current) clearTimeout(timer.current);
      pending.current = null;
      await deleteScratchSketch().catch(() => {});
      navigate(`/editor/${id}`, { replace: true });
    } catch (error) {
      setSaveError(
        api.isAxiosError(error)
          ? (error.response?.data?.message ??
              error.response?.data?.error ??
              "Unable to save the sketch. Please try again.")
          : "Unable to save the sketch. Please try again.",
      );
      setSaving(false);
    }
  };

  const discard = async () => {
    closed.current = true;
    if (timer.current) clearTimeout(timer.current);
    pending.current = null;
    await deleteScratchSketch().catch(() => {});
    navigate("/");
  };

  return (
    <div
      className="flex h-screen flex-col overflow-hidden bg-white dark:bg-neutral-950"
      onKeyDownCapture={(event) => {
        if (event.altKey && event.shiftKey && event.code === "KeyD") {
          event.preventDefault();
          event.stopPropagation();
          toggleTheme();
        }
      }}
    >
      <header className="z-10 flex h-16 shrink-0 items-center justify-between border-b border-gray-200 bg-white px-4 dark:border-neutral-800 dark:bg-neutral-900">
        <div className="flex min-w-0 items-center gap-4">
          <button
            onClick={() => void leave()}
            aria-label="Back to dashboard"
            className="rounded-full p-2 text-gray-600 transition-all duration-200 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-neutral-800"
          >
            <ArrowLeft size={20} />
          </button>
          <h1 className="truncate font-medium text-gray-900 dark:text-white">
            Sketch
          </h1>
          <span
            className="hidden whitespace-nowrap rounded-full border border-amber-200 bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900 sm:inline dark:border-amber-800 dark:bg-amber-900/30 dark:text-amber-200"
            title="This sketch is stored only in this browser until you save it."
          >
            Not saved · this browser only
          </span>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => setShowDiscard(true)}
            disabled={!initialData}
            className="ui-button-secondary gap-2 px-3"
          >
            <Trash2 size={16} />
            <span className="hidden sm:inline">Discard</span>
          </button>
          <button
            onClick={() => {
              setSaveError("");
              setShowSave(true);
            }}
            disabled={!initialData || !hasContent}
            title={hasContent ? undefined : "Draw something to save"}
            className="ui-button-primary gap-2 px-4"
          >
            <Save size={16} />
            Save to ExcaliDash
          </button>
        </div>
      </header>
      <div className="relative w-full flex-1">
        {initialData ? (
          <Excalidraw
            theme={theme === "dark" ? "dark" : "light"}
            langCode={langCode}
            initialData={initialData}
            onChange={handleChange}
            excalidrawAPI={(editor) => {
              excalidrawAPI.current = editor;
            }}
            UIOptions={UIOptions}
            validateEmbeddable={validateEmbeddableUrl}
          >
            <MainMenu>
              <MainMenu.Item onSelect={toggleTheme} shortcut="Shift+Alt+D">
                {theme === "dark" ? "Light mode" : "Dark mode"}
              </MainMenu.Item>
              <MainMenu.DefaultItems.SaveAsImage />
              <MainMenu.DefaultItems.ClearCanvas />
              <MainMenu.DefaultItems.ChangeCanvasBackground />
              <MainMenu.DefaultItems.Help />
            </MainMenu>
          </Excalidraw>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-sm font-medium text-gray-500 dark:text-gray-400">
            Loading sketch...
          </div>
        )}
      </div>
      {showSave && (
        <SaveSketchDialog
          saving={saving}
          error={saveError}
          onSave={(name, collectionId) => void save(name, collectionId)}
          onCancel={() => setShowSave(false)}
        />
      )}
      <ConfirmModal
        isOpen={showDiscard}
        title="Discard sketch?"
        message="This deletes the sketch from this browser. It can't be recovered."
        confirmText="Discard"
        onConfirm={() => void discard()}
        onCancel={() => setShowDiscard(false)}
      />
    </div>
  );
};
