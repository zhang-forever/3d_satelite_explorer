"use client";

import type { RefObject } from "react";

import type { ObjectClass, PropagatedObject } from "@/lib/orbit";

export type GlobePopupLabels = {
  classification: string;
  altitude: string;
  speed: string;
  period: string;
};

export const DEFAULT_POPUP_LABELS: GlobePopupLabels = {
  classification: "Class",
  altitude: "Altitude",
  speed: "Speed",
  period: "Period"
};

export type GlobeFollowLabels = {
  following: string;
  exit: string;
};

export const DEFAULT_FOLLOW_LABELS: GlobeFollowLabels = {
  following: "Following",
  exit: "Exit"
};

type GlobeCardsProps = {
  popup: PropagatedObject | null;
  hover: PropagatedObject | null;
  follow: PropagatedObject | null;
  popupId: string | null;
  followingId: string | null;
  popupRef: RefObject<HTMLDivElement | null>;
  hoverRef: RefObject<HTMLDivElement | null>;
  popupLabels: GlobePopupLabels;
  followLabels: GlobeFollowLabels;
  classLabel?: (type: ObjectClass) => string;
  periodMinutes: number;
  onExitFollow: () => void;
};

/**
 * The three DOM overlays that ride on top of the canvas: the follow badge, the
 * click popup and the hover card. Their transforms are written per frame by
 * the render loop; this component only owns the text.
 */
export function GlobeCards({
  popup,
  hover,
  follow,
  popupId,
  followingId,
  popupRef,
  hoverRef,
  popupLabels,
  followLabels,
  classLabel,
  periodMinutes,
  onExitFollow
}: GlobeCardsProps) {
  return (
    <>
      {follow ? (
        <div className="sat-follow" role="status">
          <span className="sat-follow-dot" aria-hidden />
          <span className="sat-follow-text">
            {followLabels.following} · <strong>{follow.name}</strong>
          </span>
          <button type="button" className="sat-follow-exit" onClick={onExitFollow}>
            {followLabels.exit}
          </button>
        </div>
      ) : null}
      {popup ? (
        <div
          ref={popupRef}
          className={`sat-popup${followingId && popupId === followingId ? " sat-popup-pinned" : ""}`}
          role="tooltip"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="sat-popup-card">
            <div className="sat-popup-header">{popup.name}</div>
            <div className="sat-popup-row">
              <span>NORAD ID</span>
              <strong>{popup.noradId}</strong>
            </div>
            <div className="sat-popup-row">
              <span>{popupLabels.classification}</span>
              <strong>{classLabel ? classLabel(popup.objectType) : popup.objectType}</strong>
            </div>
            <div className="sat-popup-row">
              <span>{popupLabels.altitude}</span>
              <strong>{popup.altitudeKm.toFixed(1)} km</strong>
            </div>
            <div className="sat-popup-row">
              <span>{popupLabels.speed}</span>
              <strong>{popup.speedKmS.toFixed(3)} km/s</strong>
            </div>
            <div className="sat-popup-row">
              <span>{popupLabels.period}</span>
              <strong>{periodMinutes.toFixed(1)} min</strong>
            </div>
          </div>
        </div>
      ) : null}
      {hover ? (
        <div ref={hoverRef} className="sat-hover" aria-hidden>
          <span className="sat-hover-name">{hover.name}</span>
          <span className="sat-hover-meta">
            {hover.noradId} · {hover.altitudeKm.toFixed(0)} km
            {classLabel ? ` · ${classLabel(hover.objectType)}` : ""}
          </span>
        </div>
      ) : null}
    </>
  );
}
