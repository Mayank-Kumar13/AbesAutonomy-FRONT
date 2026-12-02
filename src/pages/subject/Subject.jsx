import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import "./Subject.css";
import { useLocation, Link } from "react-router-dom";
import {
  FileText,
  Download,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  BookOpen,
  AlertCircle,
  Inbox,
  Loader2,
  GripVertical,
  ArrowUpDown,
  ListOrdered,
  RotateCcw,
  Check,
  ShieldCheck,
  Calendar,
  ArrowLeft,
} from "lucide-react";
import { notesApi } from "../../services/api";
import { downloadNoteFile } from "../../utils/downloadHelper";
import { useAuth } from "../../auth/AuthContext";
import ResourceCover from "../../component/ui/ResourceCover";
import PremiumUpgradeModal from "../../component/premium/PremiumUpgradeModal";

function arrayMove(items, fromIndex, toIndex) {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return items;
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

const ARCHIVE_SESSION_KEY = "__archive__";

function parseSessionStartYear(label) {
  const match = String(label || "").match(/\b(19|20)\d{2}\b/);
  return match ? Number(match[0]) : -1;
}

function buildPyqSessions(notesList) {
  const sessionMap = new Map();
  for (const note of notesList) {
    const rawSession = typeof note.sessionYear === "string" ? note.sessionYear.trim() : "";
    const key = rawSession || ARCHIVE_SESSION_KEY;
    if (!sessionMap.has(key)) {
      sessionMap.set(key, {
        key,
        label: rawSession || "General Archive",
        isArchive: !rawSession,
        notes: [],
      });
    }
    sessionMap.get(key).notes.push(note);
  }

  return Array.from(sessionMap.values()).sort((a, b) => {
    if (a.isArchive !== b.isArchive) return a.isArchive ? 1 : -1;
    const yearA = parseSessionStartYear(a.label);
    const yearB = parseSessionStartYear(b.label);
    if (yearA !== yearB) return yearB - yearA;
    return b.label.localeCompare(a.label);
  });
}

function replaceSubsetOrder(allNotes, reorderedSubset) {
  const subsetIds = new Set(reorderedSubset.map((n) => n._id));
  let idx = 0;
  return allNotes.map((note) => (subsetIds.has(note._id) ? reorderedSubset[idx++] : note));
}

function groupNotesByUnit(notesList, fallbackLabel = "General Notes") {
  const groups = notesList.reduce((acc, note) => {
    const unit = note.unit ? `Unit ${note.unit}` : fallbackLabel;
    if (!acc[unit]) acc[unit] = [];
    acc[unit].push(note);
    return acc;
  }, {});
  return Object.entries(groups);
}

function reorderNoteInUnit(notesList, unitName, sourceId, targetId, fallbackLabel = "General Notes") {
  const entries = groupNotesByUnit(notesList, fallbackLabel);
  let changed = false;

  const updated = entries.flatMap(([name, unitNotes]) => {
    if (name !== unitName) return unitNotes;
    const fromIndex = unitNotes.findIndex((n) => n._id === sourceId);
    const toIndex = unitNotes.findIndex((n) => n._id === targetId);
    if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) {
      return unitNotes;
    }
    changed = true;
    return arrayMove(unitNotes, fromIndex, toIndex);
  });

  return changed ? updated : null;
}

function nudgeNoteInUnit(notesList, unitName, noteId, delta, fallbackLabel = "General Notes") {
  const entries = groupNotesByUnit(notesList, fallbackLabel);
  let changed = false;

  const updated = entries.flatMap(([name, unitNotes]) => {
    if (name !== unitName) return unitNotes;
    const fromIndex = unitNotes.findIndex((n) => n._id === noteId);
    const toIndex = fromIndex + delta;
    if (fromIndex === -1 || toIndex < 0 || toIndex >= unitNotes.length) {
      return unitNotes;
    }
    changed = true;
    return arrayMove(unitNotes, fromIndex, toIndex);
  });

  return changed ? updated : null;
}

const Subject = () => {
  const location = useLocation();
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";

  const {
    heading = "SUBJECT",
    para = "Subject Resources",
    year = 1,
    resourceType = "theory",
    resourceTitle = "THEORY NOTES",
    branch = "electrical",
  } = location.state || {};

  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isDownloadingAll, setIsDownloadingAll] = useState(false);
  const [showPremiumModal, setShowPremiumModal] = useState(false);
  const [downloadingId, setDownloadingId] = useState(null);
  const [freePdfResetAt, setFreePdfResetAt] = useState(null);
  const [selectedSession, setSelectedSession] = useState(null);

  const isPyq = String(resourceType).toLowerCase() === "pyq";
  const defaultGroupLabel = isPyq ? "Question Papers" : "General Notes";

  // Admin on-page reorder states
  const [isArrangeMode, setIsArrangeMode] = useState(false);
  const [showOrderList, setShowOrderList] = useState(false);
  const [dragState, setDragState] = useState(null); // { id, unitName }
  const [dragOverId, setDragOverId] = useState(null);
  const [previousNotes, setPreviousNotes] = useState(null);
  const [saveStatus, setSaveStatus] = useState("idle"); // 'idle' | 'saving' | 'saved' | 'error'
  const [saveError, setSaveError] = useState(null);

  const slotRefs = useRef({});
  const draggedInfoRef = useRef(null);
  const pendingOrderRef = useRef(null);
  const isFlushingRef = useRef(false);
  const savedTimerRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    const fetchNotes = async () => {
      setLoading(true);
      setError(null);
      setPreviousNotes(null);
      setSaveStatus("idle");
      setSaveError(null);
      setSelectedSession(null);
      setIsArrangeMode(false);
      setShowOrderList(false);
      try {
        const result = await notesApi.list({
          subject: heading,
          year: year,
          resourceType: resourceType,
          branch: branch,
          limit: 100,
          sort: "unit",
        }, { signal: controller.signal });

        setNotes(result.data || []);
      } catch (err) {
        if (err.name === 'AbortError') return;
        console.error("Failed to fetch notes:", err);
        setError("Failed to load notes. Please try again.");
        setNotes([]);
      } finally {
        setLoading(false);
      }
    };

    fetchNotes();

    return () => controller.abort();
  }, [heading, year, resourceType, branch]);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    };
  }, []);

  const persistOrder = useCallback(async (orderedNotes) => {
    if (!isAdmin || !orderedNotes || orderedNotes.length === 0) return;

    pendingOrderRef.current = orderedNotes.map((n) => n._id);
    if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    setSaveStatus("saving");
    setSaveError(null);

    if (isFlushingRef.current) return;
    isFlushingRef.current = true;

    try {
      while (pendingOrderRef.current) {
        const noteIds = pendingOrderRef.current;
        pendingOrderRef.current = null;
        await notesApi.reorder(noteIds, { subject: heading });
      }
      setSaveStatus("saved");
      savedTimerRef.current = setTimeout(() => {
        setSaveStatus((curr) => (curr === "saved" ? "idle" : curr));
      }, 3000);
    } catch (err) {
      pendingOrderRef.current = null;
      console.error("Failed to persist note order:", err);
      setSaveStatus("error");
      setSaveError(err?.message || "Failed to save new order");
    } finally {
      isFlushingRef.current = false;
    }
  }, [heading, isAdmin]);

  const commitNotesOrder = useCallback((nextNotes, snapshotBeforeMove) => {
    if (!nextNotes) return;
    setPreviousNotes(snapshotBeforeMove);
    setNotes(nextNotes);
    persistOrder(nextNotes);
  }, [persistOrder]);

  const handleDragStart = useCallback((e, note, unitName) => {
    if (!isAdmin) return;
    const info = { id: note._id, unitName };
    draggedInfoRef.current = info;
    setDragState(info);
    setDragOverId(null);

    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", note._id);
      const slotEl = slotRefs.current[note._id];
      if (!isArrangeMode && slotEl && typeof e.dataTransfer.setDragImage === "function") {
        try {
          e.dataTransfer.setDragImage(slotEl, Math.round(slotEl.offsetWidth / 2), 24);
        } catch {
          // Ignore custom drag image failures in headless/synthetic environments
        }
      }
    }
  }, [isAdmin, isArrangeMode]);

  const handleDragOver = useCallback((e, targetNote, unitName) => {
    if (!isAdmin) return;
    const active = draggedInfoRef.current || dragState;
    if (!active || active.unitName !== unitName) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "move";
    }
    if (active.id !== targetNote._id && dragOverId !== targetNote._id) {
      setDragOverId(targetNote._id);
    }
  }, [dragOverId, dragState, isAdmin]);

  const handleDragLeave = useCallback((e, targetNoteId) => {
    if (!e.currentTarget.contains(e.relatedTarget) && dragOverId === targetNoteId) {
      setDragOverId(null);
    }
  }, [dragOverId]);

  const pyqSessions = useMemo(
    () => (isPyq ? buildPyqSessions(notes) : []),
    [isPyq, notes]
  );

  const activeSession = useMemo(() => {
    if (!isPyq || !selectedSession) return null;
    return pyqSessions.find((s) => s.key === selectedSession) || null;
  }, [isPyq, pyqSessions, selectedSession]);

  const visibleNotes = useMemo(() => {
    if (!isPyq) return notes;
    return activeSession ? activeSession.notes : [];
  }, [activeSession, isPyq, notes]);

  const showPyqSessionsView = isPyq && !activeSession;

  const handleDrop = useCallback((e, targetNote, unitName) => {
    e.preventDefault();
    if (!isAdmin) return;

    const active = draggedInfoRef.current;
    const sourceId = active?.id || e.dataTransfer?.getData("text/plain");
    const sourceUnit = active?.unitName || unitName;

    setDragOverId(null);
    setDragState(null);
    draggedInfoRef.current = null;

    if (!sourceId || sourceUnit !== unitName || sourceId === targetNote._id) return;

    const reorderedVisible = reorderNoteInUnit(
      visibleNotes,
      unitName,
      sourceId,
      targetNote._id,
      defaultGroupLabel
    );
    if (reorderedVisible) {
      const nextNotes = isPyq ? replaceSubsetOrder(notes, reorderedVisible) : reorderedVisible;
      commitNotesOrder(nextNotes, notes);
    }
  }, [commitNotesOrder, defaultGroupLabel, isAdmin, isPyq, notes, visibleNotes]);

  const handleDragEnd = useCallback(() => {
    draggedInfoRef.current = null;
    setDragState(null);
    setDragOverId(null);
  }, []);

  const handleNudge = useCallback((unitName, noteId, delta) => {
    if (!isAdmin) return;
    const reorderedVisible = nudgeNoteInUnit(
      visibleNotes,
      unitName,
      noteId,
      delta,
      defaultGroupLabel
    );
    if (reorderedVisible) {
      const nextNotes = isPyq ? replaceSubsetOrder(notes, reorderedVisible) : reorderedVisible;
      commitNotesOrder(nextNotes, notes);
    }
  }, [commitNotesOrder, defaultGroupLabel, isAdmin, isPyq, notes, visibleNotes]);

  const handleUndo = useCallback(() => {
    if (!isAdmin || !previousNotes) return;
    const restored = previousNotes;
    setPreviousNotes(null);
    setNotes(restored);
    persistOrder(restored);
  }, [isAdmin, persistOrder, previousNotes]);

  const handleDownloadSingle = async (e, note) => {
    e.stopPropagation();
    if (downloadingId === note._id) return;
    setDownloadingId(note._id);
    try {
      await downloadNoteFile({
        noteId: note._id,
        pdfUrl: note.pdfUrl,
        title: note.title,
      });
    } catch (err) {
      console.error("Download failed:", err);
      if (err.status === 403 || err.data?.code === 'PREMIUM_REQUIRED' || err.data?.code === 'PREMIUM_DOWNLOAD_REQUIRED') {
        if (err.data?.freePdfResetAt) setFreePdfResetAt(err.data.freePdfResetAt);
        setShowPremiumModal(true);
      }
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDownloadAll = async () => {
    const downloadList = isPyq && activeSession ? visibleNotes : notes;
    if (!downloadList || downloadList.length === 0) {
      alert("No notes available to download.");
      return;
    }

    if (isDownloadingAll) return;
    setIsDownloadingAll(true);

    try {
      for (let i = 0; i < downloadList.length; i++) {
        const note = downloadList[i];
        try {
          await downloadNoteFile(
            {
              noteId: note._id,
              pdfUrl: note.pdfUrl,
              title: note.title,
            },
            i
          );
        } catch (err) {
          console.error("Blob download failed for:", note.title, err);
          if (err.status === 403 || err.data?.code === 'PREMIUM_REQUIRED') {
            setShowPremiumModal(true);
            break;
          }
        }
      }
    } finally {
      setIsDownloadingAll(false);
    }
  };

  const groupedEntries = useMemo(
    () => groupNotesByUnit(visibleNotes, defaultGroupLabel),
    [defaultGroupLabel, visibleNotes]
  );
  const effectiveArrangeMode = !showPyqSessionsView && isAdmin && isArrangeMode && visibleNotes.length > 1;
  const hasReorderableGroup = groupedEntries.some(([, group]) => group.length > 1);

  return (
    <div className="subject-page-wrapper">
      <div className="subject-ambient-light" aria-hidden="true" />

      <div className="subject-page-container">
        {/* Breadcrumb Navigation */}
        <nav className="subject-breadcrumb" aria-label="Breadcrumb">
          <Link to="/resources" className="breadcrumb-link">RESOURCES</Link>
          <ChevronRight size={14} className="breadcrumb-sep" />
          <Link
            to="/ChooseSubject"
            state={{ resourceType, resourceTitle }}
            className="breadcrumb-link"
          >
            {resourceTitle.toUpperCase()}
          </Link>
          <ChevronRight size={14} className="breadcrumb-sep" />
          {isPyq && activeSession ? (
            <>
              <button
                type="button"
                className="breadcrumb-link breadcrumb-link--btn"
                onClick={() => {
                  setSelectedSession(null);
                  setIsArrangeMode(false);
                  setShowOrderList(false);
                }}
              >
                {heading}
              </button>
              <ChevronRight size={14} className="breadcrumb-sep" />
              <span className="breadcrumb-current">{activeSession.label.toUpperCase()}</span>
            </>
          ) : (
            <span className="breadcrumb-current">{heading}</span>
          )}
        </nav>

        {/* Subject Header */}
        <header className="subject-header">
          <div className="subject-header-info">
            <div className="subject-tags-row">
              <span className="subject-tag">Year {year}</span>
              <span className="subject-tag">{branch.toUpperCase()}</span>
              {isPyq && activeSession ? (
                <>
                  <span className="subject-tag">Session {activeSession.label}</span>
                  <span className="subject-tag">{visibleNotes.length} Paper{visibleNotes.length === 1 ? "" : "s"}</span>
                </>
              ) : isPyq ? (
                <>
                  <span className="subject-tag">{pyqSessions.length} Session{pyqSessions.length === 1 ? "" : "s"}</span>
                  <span className="subject-tag">{notes.length} Papers</span>
                </>
              ) : (
                <span className="subject-tag">{notes.length} Documents</span>
              )}
            </div>
            <h1 className="subject-main-title">
              {isPyq && activeSession ? `${heading} · ${activeSession.label}` : heading}
            </h1>
            <p className="subject-main-subtitle">
              {isPyq && !activeSession
                ? `${heading} Question Papers grouped by session year (${pyqSessions.length} session${pyqSessions.length === 1 ? "" : "s"}, ${notes.length} files)`
                : isPyq && activeSession
                ? `${heading} Question Papers for ${activeSession.label} (${visibleNotes.length} file${visibleNotes.length === 1 ? "" : "s"})`
                : para}
            </p>
          </div>

          {/* Action Row */}
          {notes.length > 0 && (
            <div className="subject-header-actions">
              {isPyq && activeSession && (
                <button
                  type="button"
                  className="glass-btn-secondary back-sessions-btn"
                  onClick={() => {
                    setSelectedSession(null);
                    setIsArrangeMode(false);
                    setShowOrderList(false);
                  }}
                >
                  <ArrowLeft size={16} />
                  <span>All Session Years</span>
                </button>
              )}
              <button
                type="button"
                className="glass-btn-secondary download-all-btn"
                onClick={handleDownloadAll}
                disabled={isDownloadingAll}
              >
                {isDownloadingAll ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    <span>Downloading Archive...</span>
                  </>
                ) : (
                  <>
                    <Download size={16} />
                    <span>
                      {isPyq && activeSession ? `Download ${activeSession.label}` : "Download All Notes"}
                    </span>
                  </>
                )}
              </button>
            </div>
          )}
        </header>

        {/* Admin-Only On-Page Container Order Interface */}
        {isAdmin && !loading && !error && !showPyqSessionsView && visibleNotes.length > 0 && (
          <section className="admin-order-panel glass-clear" aria-label="Admin container order interface">
            <div className="admin-order-panel__bar">
              <div className="admin-order-panel__info">
                <div className="admin-order-panel__title-row">
                  <span className="admin-order-badge">
                    <ShieldCheck size={13} />
                    <span>ADMIN</span>
                  </span>
                  <h2 className="admin-order-panel__title">Container Display Order</h2>
                </div>
                <p className="admin-order-panel__status" aria-live="polite">
                  {!hasReorderableGroup ? (
                    "Add at least 2 notes inside a section to adjust container order."
                  ) : saveStatus === "saving" ? (
                    <span className="admin-status-inline is-saving">
                      <Loader2 size={14} className="animate-spin" />
                      Saving new container order...
                    </span>
                  ) : saveStatus === "error" ? (
                    <span className="admin-status-inline is-error">
                      <AlertCircle size={14} />
                      <span>{saveError || "Failed to save order."}</span>
                    </span>
                  ) : saveStatus === "saved" ? (
                    <span className="admin-status-inline is-saved">
                      <Check size={14} />
                      <span>Order saved — now live for all students.</span>
                    </span>
                  ) : effectiveArrangeMode ? (
                    "Arrange Mode ON — drag any container directly in the grid below, or use ← / → controls."
                  ) : (
                    "Drag any card's # handle, toggle Arrange Containers to drag whole cards, or open Order List."
                  )}
                </p>
              </div>

              {hasReorderableGroup && (
                <div className="admin-order-panel__actions">
                  {saveStatus === "error" && (
                    <button
                      type="button"
                      className="admin-order-btn admin-order-btn--retry"
                      onClick={() => persistOrder(notes)}
                    >
                      Retry Save
                    </button>
                  )}

                  {previousNotes && (
                    <button
                      type="button"
                      className="admin-order-btn"
                      onClick={handleUndo}
                      disabled={saveStatus === "saving"}
                      title="Undo last order change"
                    >
                      <RotateCcw size={15} />
                      <span>Undo</span>
                    </button>
                  )}

                  <button
                    type="button"
                    className={`admin-order-btn ${showOrderList ? "is-active" : ""}`}
                    onClick={() => setShowOrderList((prev) => !prev)}
                    aria-expanded={showOrderList}
                  >
                    <ListOrdered size={15} />
                    <span>Order List</span>
                    {showOrderList ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </button>

                  <button
                    type="button"
                    className={`admin-order-btn admin-order-btn--primary ${effectiveArrangeMode ? "is-active" : ""}`}
                    onClick={() => setIsArrangeMode((prev) => !prev)}
                    aria-pressed={effectiveArrangeMode}
                  >
                    {effectiveArrangeMode ? <Check size={15} /> : <ArrowUpDown size={15} />}
                    <span>{effectiveArrangeMode ? "Done Arranging" : "Arrange Containers"}</span>
                  </button>
                </div>
              )}
            </div>

            {showOrderList && hasReorderableGroup && (
              <div className="admin-order-drawer">
                {groupedEntries.map(([unitName, unitNotes]) => (
                  <div key={unitName} className="admin-order-group">
                    <div className="admin-order-group__head">
                      <span>{unitName}</span>
                      <span>{unitNotes.length} file{unitNotes.length > 1 ? "s" : ""}</span>
                    </div>
                    <ul className="admin-order-list" aria-label={`Reorder list for ${unitName}`}>
                      {unitNotes.map((note, idx) => {
                        const isRowDragging = dragState?.id === note._id;
                        const isRowOver =
                          dragOverId === note._id &&
                          dragState?.unitName === unitName &&
                          dragState?.id !== note._id;

                        return (
                          <li
                            key={note._id}
                            className={`admin-order-row ${isRowDragging ? "is-dragging" : ""} ${isRowOver ? "is-drop-target" : ""}`}
                            draggable={unitNotes.length > 1}
                            onDragStart={(e) => handleDragStart(e, note, unitName)}
                            onDragOver={(e) => handleDragOver(e, note, unitName)}
                            onDragLeave={(e) => handleDragLeave(e, note._id)}
                            onDrop={(e) => handleDrop(e, note, unitName)}
                            onDragEnd={handleDragEnd}
                          >
                            <span className="admin-order-row__grip" aria-hidden="true">
                              <GripVertical size={15} />
                            </span>
                            <span className="admin-order-row__index">#{idx + 1}</span>
                            <span className="admin-order-row__title">{note.title}</span>
                            {unitNotes.length > 1 && (
                              <div className="admin-order-row__btns">
                                <button
                                  type="button"
                                  className="admin-order-mini-btn"
                                  onClick={() => handleNudge(unitName, note._id, -1)}
                                  disabled={idx === 0}
                                  aria-label={`Move ${note.title} up`}
                                  title="Move up"
                                >
                                  <ChevronUp size={14} />
                                </button>
                                <button
                                  type="button"
                                  className="admin-order-mini-btn"
                                  onClick={() => handleNudge(unitName, note._id, 1)}
                                  disabled={idx === unitNotes.length - 1}
                                  aria-label={`Move ${note.title} down`}
                                  title="Move down"
                                >
                                  <ChevronDown size={14} />
                                </button>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Content Section */}
        {loading ? (
          <div className="subject-loading-state">
            {[1, 2, 3].map((i) => (
              <div key={i} className="subject-unit-skeleton skeleton-shimmer" />
            ))}
          </div>
        ) : error ? (
          <div className="subject-error-state glass-clear">
            <AlertCircle size={32} className="error-icon" />
            <h3>Unable to Load Notes</h3>
            <p>{error}</p>
          </div>
        ) : notes.length === 0 ? (
          <div className="subject-empty-state glass-clear">
            <div className="empty-bubble">
              <Inbox size={32} />
            </div>
            <h3>No Notes Uploaded Yet</h3>
            <p>Notes for {heading} are currently being curated and uploaded by our academic coordinators.</p>
          </div>
        ) : showPyqSessionsView ? (
          <div className="subject-units-flow">
            <section className="unit-cover-section" aria-label="PYQ Session Years">
              <div className="unit-panel-header">
                <div className="unit-title-wrap">
                  <Calendar size={18} className="unit-icon" />
                  <h2 className="unit-title">Select Session Year</h2>
                </div>
                <span className="unit-notes-count">
                  {pyqSessions.length} session{pyqSessions.length === 1 ? "" : "s"}
                </span>
              </div>

              {isAdmin && (
                <p className="pyq-admin-session-note">
                  Select a session year below to view or arrange the question papers inside it.
                </p>
              )}

              <div className="resource-shelf__grid">
                {pyqSessions.map((session, idx) => (
                  <ResourceCover
                    key={session.key}
                    colourIndex={idx}
                    heading="h3"
                    title={session.label}
                    icon={<Calendar size={30} strokeWidth={1.25} />}
                    detail={`${session.notes.length} paper${session.notes.length === 1 ? "" : "s"} · Click to open`}
                    onClick={() => {
                      setSelectedSession(session.key);
                      setIsArrangeMode(false);
                      setShowOrderList(false);
                    }}
                  />
                ))}
              </div>
            </section>
          </div>
        ) : (
          <div className="subject-units-flow">
            {groupedEntries.map(([unitName, unitNotes], unitIndex) => (
              <section key={unitName} className="unit-cover-section" aria-label={unitName}>
                <div className="unit-panel-header">
                  <div className="unit-title-wrap">
                    <BookOpen size={18} className="unit-icon" />
                    <h2 className="unit-title">{unitName}</h2>
                  </div>
                  <span className="unit-notes-count">{unitNotes.length} file{unitNotes.length > 1 ? 's' : ''}</span>
                </div>

                <div className="resource-shelf__grid">
                  {unitNotes.map((note, index) => {
                    const canReorder = isAdmin && unitNotes.length > 1;
                    const isCardDragging = dragState?.id === note._id;
                    const isDropTarget =
                      dragOverId === note._id &&
                      dragState?.unitName === unitName &&
                      dragState?.id !== note._id;

                    const adminTopHandle = canReorder ? (
                      <div
                        className={`resource-cover__admin-handle ${effectiveArrangeMode ? "is-active" : ""}`}
                        draggable={!effectiveArrangeMode}
                        onDragStart={!effectiveArrangeMode ? (e) => handleDragStart(e, note, unitName) : undefined}
                        onDragEnd={!effectiveArrangeMode ? handleDragEnd : undefined}
                        title={effectiveArrangeMode ? "Drag container to reorder" : "Drag handle to reorder container"}
                        aria-label={`Reorder ${note.title}, position ${index + 1}`}
                      >
                        <GripVertical size={13} aria-hidden="true" />
                        <span>#{index + 1}</span>
                      </div>
                    ) : null;

                    const cardAction = effectiveArrangeMode ? (
                      <div className="resource-cover__nudge-group">
                        <button
                          type="button"
                          aria-label={`Move ${note.title} earlier`}
                          title="Move earlier"
                          disabled={index === 0}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleNudge(unitName, note._id, -1);
                          }}
                        >
                          <ChevronLeft size={15} />
                        </button>
                        <button
                          type="button"
                          aria-label={`Move ${note.title} later`}
                          title="Move later"
                          disabled={index === unitNotes.length - 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleNudge(unitName, note._id, 1);
                          }}
                        >
                          <ChevronRight size={15} />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Download ${note.title}`}
                        disabled={downloadingId === note._id}
                        onClick={(e) => handleDownloadSingle(e, note)}
                      >
                        {downloadingId === note._id ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
                      </button>
                    );

                    return (
                      <div
                        key={note._id}
                        ref={(el) => {
                          slotRefs.current[note._id] = el;
                        }}
                        className={[
                          "subject-note-slot",
                          canReorder ? "is-admin-reorderable" : "",
                          effectiveArrangeMode ? "is-arranging" : "",
                          isCardDragging ? "is-dragging" : "",
                          isDropTarget ? "is-drop-target" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        draggable={effectiveArrangeMode && canReorder}
                        onDragStart={effectiveArrangeMode && canReorder ? (e) => handleDragStart(e, note, unitName) : undefined}
                        onDragOver={canReorder ? (e) => handleDragOver(e, note, unitName) : undefined}
                        onDragLeave={canReorder ? (e) => handleDragLeave(e, note._id) : undefined}
                        onDrop={canReorder ? (e) => handleDrop(e, note, unitName) : undefined}
                        onDragEnd={canReorder ? handleDragEnd : undefined}
                      >
                        <ResourceCover
                          colourIndex={unitIndex + index}
                          heading="h3"
                          title={note.title}
                          icon={<FileText size={30} strokeWidth={1.25} />}
                          detail={[unitName, note.viewsCount > 0 && `${note.viewsCount} reads`].filter(Boolean).join(' · ')}
                          to="/pdfpreview"
                          state={{
                            pdfUrl: note.pdfUrl,
                            title: note.title,
                            noteId: note._id,
                            subject: note.subject,
                            isImage: /\.(png|jpe?g|webp)$/i.test((note.pdfUrl || '').split('?')[0]),
                          }}
                          disableNavigation={effectiveArrangeMode}
                          disableTilt={effectiveArrangeMode || Boolean(dragState)}
                          topControl={adminTopHandle}
                          action={cardAction}
                        />
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}

        {/* Premium Upgrade Modal if user hits premium gate */}
        {showPremiumModal && (
          <PremiumUpgradeModal
            isOpen={showPremiumModal}
            freePdfResetAt={freePdfResetAt}
            onClose={() => setShowPremiumModal(false)}
          />
        )}
      </div>
    </div>
  );
};

export default Subject;
