import React, { useEffect, useRef, useState } from "react";
import { exportStudentData, deleteStudentAccount } from "../../shared/lib/api/account";
import Icon from "../../shared/ui/Icon";
import Modal from "../../shared/ui/Modal";

interface PrivacyModalProps {
  studentId: string;
  onClose: () => void;
}

export default function PrivacyModal({ studentId, onClose }: PrivacyModalProps) {
  const [exported, setExported] = useState(false);
  const [exportError, setExportError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const reloadTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (reloadTimerRef.current !== null) {
        window.clearTimeout(reloadTimerRef.current);
      }
    };
  }, []);

  const handleExport = async () => {
    setExportError("");
    try {
      const data = await exportStudentData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `mindsahaay-data-${(studentId || "student").slice(0, 8)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setExported(true);
    } catch {
      setExportError("Export failed. Please check your connection and try again.");
    }
  };

  const handleDeleteConfirm = async () => {
    if (deleting) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await deleteStudentAccount();
      setDeleted(true);
      setConfirmDelete(false);
      reloadTimerRef.current = window.setTimeout(() => {
        window.location.reload();
      }, 1500);
    } catch {
      setDeleteError("Deletion failed. Please try again.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Modal onClose={onClose} ariaLabel="Privacy and Data Rights">
      <div className="modal-head">
        <div>
          <span className="eyebrow green">DPDP ACT 2023 COMPLIANCE</span>
          <h3>Privacy & Data Rights</h3>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close modal">
          <Icon name="x" />
        </button>
      </div>
      <div className="care-plan-list">
        <div className="care-step">
          <span className="soft-icon mint"><Icon name="shield" /></span>
          <div>
            <strong>Strict Confidentiality</strong>
            <p>Under Section 23 of the Mental Healthcare Act 2017, all assessment scores, notes, and therapist appointments are legally protected.</p>
          </div>
        </div>
        <div className="care-step">
          <span className="soft-icon lilac"><Icon name="download" /></span>
          <div>
            <strong>Right to Data Portability (Sec. 11)</strong>
            <p>Download an export of all your wellness check-ins, mood logs, and appointments in JSON format.</p>
            <button type="button" className="text-btn" onClick={() => void handleExport()} style={{ marginTop: 6 }}>
              {exported ? "✓ Data Exported" : "Download My Wellness Archive"}
            </button>
            {exportError && (
              <p role="alert" style={{ color: "var(--danger)", fontSize: 12, fontWeight: 600, marginTop: 4 }}>
                {exportError}
              </p>
            )}
          </div>
        </div>
        <div className="care-step">
          <span className="soft-icon peach"><Icon name="trash" /></span>
          <div>
            <strong>Right to Erasure (Right to be Forgotten)</strong>
            <p>Permanently delete all records of your assessments, chat history, and identity from this device and server.</p>
            {confirmDelete ? (
              <div style={{ marginTop: 8 }}>
                <p style={{ fontSize: 12, fontWeight: 600, color: "var(--danger)", marginBottom: 6 }}>
                  Are you sure you want to permanently erase all your data from this device and server? This action cannot be undone under DPDP Act 2023.
                </p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="primary-btn"
                    disabled={deleting}
                    style={{ background: "var(--danger)", fontSize: 12, padding: "6px 12px" }}
                    onClick={() => void handleDeleteConfirm()}
                  >
                    {deleting ? "Erasing…" : "Yes, permanently erase"}
                  </button>
                  <button
                    type="button"
                    className="outline-btn"
                    disabled={deleting}
                    style={{ fontSize: 12, padding: "6px 12px" }}
                    onClick={() => setConfirmDelete(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="text-btn"
                onClick={() => {
                  setDeleteError("");
                  setConfirmDelete(true);
                }}
                style={{ color: "var(--danger)", marginTop: 6 }}
              >
                {deleted ? "Records Erased..." : "Permanently Erase All My Data"}
              </button>
            )}
            {deleteError && (
              <p role="alert" style={{ color: "var(--danger)", fontSize: 12, fontWeight: 600, marginTop: 4 }}>
                {deleteError}
              </p>
            )}
          </div>
        </div>
      </div>
      <button type="button" className="primary-btn full" onClick={onClose}>Close</button>
    </Modal>
  );
}
