import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PenLine, Trash2 } from "lucide-react";
import { ConfirmModal } from "../../components/ConfirmModal";
import {
  deleteScratchSketch,
  isScratchSketchEmpty,
  loadScratchSketch,
} from "../../utils/scratchStore";

export const ScratchSketchBanner: React.FC = () => {
  const navigate = useNavigate();
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadScratchSketch()
      .then((sketch) => {
        if (!cancelled && sketch && !isScratchSketchEmpty(sketch))
          setUpdatedAt(sketch.updatedAt);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  if (updatedAt === null) return null;
  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border-2 border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
    >
      <PenLine size={18} className="shrink-0" />
      <span className="min-w-0 flex-1">
        <strong className="font-semibold">You have an unsaved sketch</strong>{" "}
        <span className="text-amber-800/80 dark:text-amber-200/70">
          · last edited {new Date(updatedAt).toLocaleString()}
        </span>
      </span>
      <button
        onClick={() => navigate("/scratch")}
        className="ui-button-secondary h-9 px-3"
      >
        Open sketch
      </button>
      <button
        onClick={() => setConfirmDelete(true)}
        className="ui-button-secondary h-9 gap-2 px-3"
        aria-label="Delete unsaved sketch"
      >
        <Trash2 size={15} />
        Delete
      </button>
      <ConfirmModal
        isOpen={confirmDelete}
        title="Delete sketch?"
        message="This deletes the unsaved sketch from this browser. It can't be recovered."
        onConfirm={() => {
          setConfirmDelete(false);
          void deleteScratchSketch()
            .then(() => setUpdatedAt(null))
            .catch(() => {});
        }}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
};
