"use client";

/**
 * Standalone TLE/OMM import panel. It owns parsing and local feedback only;
 * persistence lives in `useCatalogLoader`. Labels are injected so this file
 * has no dependency on `src/lib/i18n.ts` until the drawer wires it up.
 */
import { useId, useState } from "react";
import type { ChangeEvent } from "react";

import type { OmmRecord } from "@/lib/orbit";
import { MAX_CUSTOM_RECORDS, parseCustomInput, type TleParseError } from "@/lib/tle";

export type CustomImportStats = { added: number; updated: number; droppedForLimit: number };

export type CustomImportLabels = {
  title: string;
  description: string;
  placeholder: string;
  import: string;
  clearAll: string;
  select: string;
  remove: string;
  empty: string;
  importedObjects: string;
  lineError: string;
  importSummary: string;
  limitWarning: string;
  selectObject: string;
};

const DEFAULT_LABELS: CustomImportLabels = {
  title: "Import custom orbits",
  description: "Paste 2-line or 3-line TLE sets, or OMM JSON (one object or an array).",
  placeholder: "ISS (ZARYA)\n1 25544U 98067A   26344.87284597  .00007686  00000+0  14332-3 0  9991\n2 25544  51.6304 145.6523 0007214 116.1012 244.0720 15.49825926599141",
  import: "Import",
  clearAll: "Clear all",
  select: "Select",
  remove: "Remove",
  empty: "No custom objects imported yet.",
  importedObjects: "Imported objects ({count})",
  lineError: "Line {line}: {reason}",
  importSummary: "{added} added, {updated} updated, {dropped} dropped by the {limit}-object limit.",
  limitWarning: "Only the first {limit} objects are kept.",
  selectObject: "Select {name}"
};

function formatLabel(template: string, values: Record<string, string | number>) {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match);
}

type CustomImportPanelProps = {
  records: OmmRecord[];
  onImport: (records: OmmRecord[]) => CustomImportStats;
  onRemove: (noradId: string) => void;
  onClear: () => void;
  onSelectObject?: (noradId: string) => void;
  labels?: Partial<CustomImportLabels>;
  className?: string;
};

export function CustomImportPanel({
  records,
  onImport,
  onRemove,
  onClear,
  onSelectObject,
  labels: labelOverrides,
  className
}: CustomImportPanelProps) {
  const labels = { ...DEFAULT_LABELS, ...labelOverrides };
  const textareaId = useId();
  const [text, setText] = useState("");
  const [errors, setErrors] = useState<TleParseError[]>([]);
  const [warning, setWarning] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    setText(event.target.value);
  };

  const handleImport = () => {
    const parsed = parseCustomInput(text);
    setErrors(parsed.errors);
    if (parsed.records.length === 0) {
      setWarning(null);
      setSummary(null);
      return;
    }
    const stats = onImport(parsed.records);
    setWarning(parsed.truncated || stats.droppedForLimit > 0
      ? formatLabel(labels.limitWarning, { limit: MAX_CUSTOM_RECORDS })
      : null);
    setSummary(formatLabel(labels.importSummary, {
      added: stats.added,
      updated: stats.updated,
      dropped: stats.droppedForLimit,
      limit: MAX_CUSTOM_RECORDS
    }));
    setText("");
  };

  return (
    <section className={className} aria-label={labels.title}>
      <h3 className="panel-title-main">{labels.title}</h3>
      <p>{labels.description}</p>

      <textarea
        id={textareaId}
        aria-label={labels.title}
        value={text}
        onChange={handleChange}
        placeholder={labels.placeholder}
        rows={6}
        spellCheck={false}
        style={{
          width: "100%",
          resize: "vertical",
          padding: "8px",
          border: "1px solid var(--line, rgba(255, 255, 255, 0.14))",
          borderRadius: "6px",
          background: "rgba(12, 12, 12, 0.9)",
          color: "inherit",
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          fontSize: "11px",
          lineHeight: 1.45
        }}
      />

      <div style={{ display: "flex", gap: "6px", margin: "8px 0" }}>
        <button
          className="text-button"
          type="button"
          onClick={handleImport}
          disabled={!text.trim()}
        >
          {labels.import}
        </button>
        <button
          className="mini-button"
          type="button"
          onClick={onClear}
          disabled={records.length === 0}
        >
          {labels.clearAll}
        </button>
      </div>

      {errors.length > 0 ? (
        <ul role="alert" style={{ margin: "0 0 8px", paddingLeft: "18px", color: "var(--danger, #fb7185)" }}>
          {errors.map((error, index) => (
            <li key={`${error.line}-${index}`}>
              {formatLabel(labels.lineError, { line: error.line, reason: error.reason })}
            </li>
          ))}
        </ul>
      ) : null}

      {warning ? <p role="status">{warning}</p> : null}
      {summary ? <p role="status">{summary}</p> : null}

      <h4 className="elements-title">
        {formatLabel(labels.importedObjects, { count: records.length })}
      </h4>
      {records.length === 0 ? (
        <p className="catalog-meta">{labels.empty}</p>
      ) : (
        <ul className="catalog-list">
          {records.map((record) => {
            const noradId = String(record.NORAD_CAT_ID);
            return (
              <li key={noradId} className="catalog-item">
                <span>
                  <strong>{record.OBJECT_NAME}</strong>
                  <small> · {noradId}</small>
                </span>
                <span className="panel-title-actions">
                  {onSelectObject ? (
                    <button
                      className="mini-button"
                      type="button"
                      aria-label={formatLabel(labels.selectObject, { name: record.OBJECT_NAME })}
                      onClick={() => onSelectObject(noradId)}
                    >
                      {labels.select}
                    </button>
                  ) : null}
                  <button
                    className="mini-button"
                    type="button"
                    aria-label={`${labels.remove} ${record.OBJECT_NAME}`}
                    onClick={() => onRemove(noradId)}
                  >
                    {labels.remove}
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
