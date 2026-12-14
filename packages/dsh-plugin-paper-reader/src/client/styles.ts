export const PR_CSS = `
.pr-page {
  --pr-inset: clamp(16px, 3vw, 32px);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-size: 14px;
  line-height: 22px;
}
.pr-page *,
.pr-page *::before,
.pr-page *::after {
  box-sizing: border-box;
}
.pr-page button,
.pr-page input,
.pr-page textarea {
  font: inherit;
  color: inherit;
}
.pr-page :focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color);
  outline-offset: 1px;
}
.pr-header {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  padding: 20px var(--pr-inset) 12px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
}
.pr-header-title {
  min-width: 0;
  flex: 1 1 240px;
}
.pr-title {
  margin: 0;
  overflow: hidden;
  font-size: 18px;
  line-height: 26px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pr-subtitle {
  margin: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pr-header-actions,
.pr-button-row,
.pr-input-row,
.pr-timer-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.pr-primary,
.pr-secondary,
.pr-file-label {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  height: 28px;
  padding: 0 12px;
  border-radius: 14px;
  font-size: 13px;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.15s, opacity 0.15s;
}
.pr-primary {
  border: 0;
  background: var(--dsw-alias-state-business-primary);
  color: var(--dsw-alias-label-primary-foreground);
  font-weight: 500;
}
.pr-secondary,
.pr-file-label {
  border: 1px solid var(--dsw-alias-border-l2);
  background: transparent;
  color: var(--dsw-alias-label-primary);
}
.pr-secondary[aria-pressed="true"] {
  border-color: var(--dsw-alias-state-business-primary);
  color: var(--dsw-alias-state-business-primary);
}
.pr-text-button,
.pr-icon-button {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0 6px;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  cursor: pointer;
}
.pr-icon-button {
  width: 28px;
  height: 28px;
  font-size: 18px;
}
.pr-primary:disabled,
.pr-secondary:disabled,
.pr-text-button:disabled,
.pr-segment:disabled {
  opacity: 0.4;
  cursor: default;
}
.pr-view-toggle {
  display: inline-flex;
  min-width: 0;
  margin: 0;
  padding: 2px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 16px;
}
.pr-segment {
  height: 24px;
  padding: 0 10px;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  cursor: pointer;
}
.pr-segment[aria-pressed="true"] {
  background: var(--dsw-alias-state-business-primary);
  color: var(--dsw-alias-label-primary-foreground);
}
.pr-page input:not([type="checkbox"]):not([type="file"]),
.pr-page textarea {
  min-width: 0;
  padding: 5px 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-1);
  font-size: 13px;
}
.pr-page textarea {
  width: 100%;
  resize: vertical;
  line-height: 20px;
}
.pr-input-row input {
  flex: 1 1 200px;
}
.pr-file-label input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}
.pr-file-label {
  position: relative;
}
.pr-muted {
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
}
.pr-empty,
.pr-empty-state {
  padding: 24px var(--pr-inset);
}
.pr-error {
  color: var(--dsw-alias-state-error-primary);
}
.pr-notice {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 8px var(--pr-inset);
  padding: 8px 12px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-1);
  font-size: 13px;
}
.pr-notice > span {
  flex: 1 1 200px;
}
.pr-notice-error {
  border-color: var(--dsw-alias-state-error-primary);
  color: var(--dsw-alias-state-error-primary);
}
.pr-notice-success {
  border-color: var(--dsw-alias-state-success-primary);
}
.pr-notice-stack {
  flex-direction: column;
  align-items: stretch;
}
.pr-expiry {
  margin: 0;
  border-color: var(--dsw-alias-state-business-primary);
}
.pr-library-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 24px;
  flex: 1 1 auto;
  min-height: 0;
  padding: 16px var(--pr-inset);
  overflow: auto;
}
.pr-open-form,
.pr-library {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.pr-open-form h2,
.pr-library h2,
.pr-toc-title {
  margin: 0;
  font-size: 15px;
  line-height: 22px;
  font-weight: 500;
}
.pr-open-form form {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.pr-open-form label {
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.pr-upload {
  display: flex;
  align-items: center;
  gap: 8px;
}
.pr-candidates {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pr-candidates article {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 10px 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-md);
}
.pr-candidates h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
}
.pr-candidates p {
  margin: 0;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
}
.pr-candidates a,
.pr-references a {
  color: var(--dsw-alias-state-business-primary);
  font-size: 12px;
  word-break: break-all;
}
.pr-library-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.pr-library-list button,
.pr-toc-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: var(--dsw-radius-md);
  background: transparent;
  text-align: left;
  cursor: pointer;
}
.pr-library-list button > *,
.pr-toc-item > * {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pr-library-list small,
.pr-library-list span {
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
}
.pr-library-list [aria-current],
.pr-toc-item[aria-current] {
  background: var(--dsw-alias-interactive-bg-active);
}
.pr-workspace {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
}
.pr-reader-column {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.pr-status-bar {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px 24px;
  padding: 10px var(--pr-inset);
  border-bottom: 1px solid var(--dsw-alias-border-l1);
}
.pr-translation {
  display: flex;
  flex: 1 1 260px;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  font-size: 13px;
}
.pr-translation-text {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
}
.pr-translation[data-status="error"] .pr-translation-text > span:first-child {
  color: var(--dsw-alias-state-error-primary);
}
.pr-progress {
  flex: 1 1 120px;
  max-width: 240px;
  height: 4px;
  border: 0;
  border-radius: 2px;
  background: var(--dsw-alias-border-l1);
  accent-color: var(--dsw-alias-state-business-primary);
  appearance: none;
}
.pr-progress::-webkit-progress-bar {
  border-radius: 2px;
  background: var(--dsw-alias-border-l1);
}
.pr-progress::-webkit-progress-value {
  border-radius: 2px;
  background: var(--dsw-alias-state-business-primary);
}
.pr-progress::-moz-progress-bar {
  border-radius: 2px;
  background: var(--dsw-alias-state-business-primary);
}
.pr-timer {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.pr-countdown {
  min-width: 64px;
  font-size: 18px;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
}
.pr-duration-form {
  display: flex;
  align-items: center;
  gap: 6px;
}
.pr-duration-form label {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
}
.pr-duration-form input {
  width: 72px;
}
.pr-reader-layout {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
}
.pr-toc {
  flex: none;
  width: 240px;
  padding: 12px 8px 12px var(--pr-inset);
  overflow: auto;
  border-right: 1px solid var(--dsw-alias-border-l1);
}
.pr-toc ol {
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
}
.pr-toc-bucket {
  font-size: 13px;
  font-weight: 500;
}
.pr-toc-heading,
.pr-toc-count {
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
  line-height: 16px;
}
.pr-body {
  flex: 1 1 auto;
  min-width: 0;
  padding: 16px var(--pr-inset) 32px;
  overflow: auto;
}
.pr-section {
  max-width: 760px;
  margin: 0 auto;
}
.pr-section-heading h2 {
  margin: 0 0 16px;
  font-size: 17px;
  line-height: 26px;
  font-weight: 500;
}
.pr-sentence {
  position: relative;
  margin: 0 0 14px;
  padding: 2px 6px;
  border-radius: 6px;
  transition: background 0.2s;
}
.pr-sentence-play {
  position: absolute;
  top: 2px;
  left: -22px;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--dsw-alias-label-caption);
  font-size: 10px;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s;
}
.pr-sentence:hover .pr-sentence-play,
.pr-sentence-play:focus-visible {
  opacity: 1;
}
.pr-sentence[data-playing] {
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, transparent);
}
.pr-sentence[data-playing="en"] .pr-english,
.pr-sentence[data-playing="ja"] .pr-japanese {
  text-decoration: underline;
  text-decoration-color: var(--dsw-alias-state-business-primary);
  text-underline-offset: 4px;
}
.pr-figure {
  margin: 12px 0 6px;
  text-align: center;
}
.pr-figure img {
  max-width: 100%;
  height: auto;
  border-radius: 6px;
  background: var(--dsw-alias-bg-base);
}
.pr-figure-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  max-width: 100%;
  min-height: 80px;
  border: 1px dashed var(--dsw-alias-border-l2);
  border-radius: 6px;
  color: var(--dsw-alias-label-caption);
  font-size: 13px;
}
.pr-sentence-consult {
  position: absolute;
  top: 22px;
  left: -22px;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  background: transparent;
  font-size: 11px;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s;
}
.pr-sentence:hover .pr-sentence-consult,
.pr-sentence-consult:focus-visible {
  opacity: 1;
}
@media (hover: none) {
  .pr-sentence-play,
  .pr-sentence-consult {
    opacity: 0.55;
  }
}
.pr-section-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.pr-section-consult {
  flex: none;
}
.pr-selection-consult {
  position: sticky;
  bottom: 12px;
  z-index: 2;
  display: flex;
  margin: 8px auto;
  box-shadow: 0 2px 8px color-mix(in srgb, var(--dsw-alias-label-primary) 25%, transparent);
}
.pr-consult {
  position: sticky;
  bottom: 0;
  z-index: 3;
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0 var(--pr-inset);
  padding: 12px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1);
  box-shadow: 0 -2px 12px color-mix(in srgb, var(--dsw-alias-label-primary) 20%, transparent);
  font-size: 13px;
}
.pr-consult-head {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  align-items: baseline;
}
.pr-consult-quote {
  max-height: 120px;
  margin: 0;
  padding: 4px 10px;
  overflow: auto;
  border-left: 2px solid var(--dsw-alias-state-business-primary);
}
.pr-consult-quote p {
  margin: 0 0 4px;
}
.pr-consult-input {
  box-sizing: border-box;
  width: 100%;
  padding: 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 16px;
  resize: vertical;
}
.pr-consult-note {
  margin: 0;
  font-size: 12px;
}
.pr-consult-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.pr-player {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 16px;
  padding: 6px var(--pr-inset);
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  font-size: 13px;
}
.pr-player-controls,
.pr-player-actions,
.pr-player-status {
  display: flex;
  align-items: center;
  gap: 6px;
}
.pr-player-status {
  flex: 1 1 220px;
  flex-wrap: wrap;
  gap: 4px 10px;
}
.pr-player-status .pr-progress {
  flex: 1 1 120px;
  max-width: 220px;
}
.pr-player-speed select {
  height: 28px;
  padding: 0 6px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 14px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
}
.pr-visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
.pr-sentence[data-role="caption"] {
  padding-left: 10px;
  border-left: 2px solid var(--dsw-alias-border-l2);
}
.pr-english,
.pr-japanese {
  margin: 0;
}
.pr-japanese {
  margin-top: 2px;
  color: var(--dsw-alias-state-business-primary);
}
.pr-pending {
  color: var(--dsw-alias-label-caption);
  font-size: 12px;
  font-style: italic;
}
.pr-original-block {
  margin: 0 0 14px;
}
.pr-original-block figcaption {
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
}
.pr-original-block pre {
  margin: 2px 0 0;
  padding: 10px 12px;
  overflow: auto;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-1);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  line-height: 18px;
}
.pr-references ol {
  margin: 8px 0 0;
  padding-left: 0;
  list-style: none;
}
.pr-references li {
  margin-bottom: 8px;
  font-size: 13px;
}
.pr-reference-label {
  color: var(--dsw-alias-label-tertiary);
}
.pr-section-navigation {
  display: flex;
  justify-content: space-between;
  max-width: 760px;
  margin: 24px auto 0;
}
.pr-memo-panel {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 8px;
  width: min(380px, 40vw);
  padding: 12px var(--pr-inset) 24px 16px;
  overflow: auto;
  border-left: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
}
.pr-drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.pr-drawer-header h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 500;
}
.pr-save-state {
  margin: 0;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
}
.pr-memo-fields {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.pr-memo-question {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
}
.pr-memo-question label {
  font-size: 13px;
  font-weight: 500;
}
.pr-memo-question > .pr-secondary {
  align-self: flex-start;
}
.pr-reference-picker {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.pr-reference-picker > label {
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.pr-reference-options {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 280px;
  overflow: auto;
}
.pr-reference-option {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 12px;
  line-height: 18px;
}
.pr-tool-link {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 20px;
}
.pr-tool-link[data-failed] {
  color: var(--dsw-alias-state-error-primary);
}
.pr-tool-open {
  color: var(--dsw-alias-state-business-primary);
  font-weight: 500;
  text-decoration: none;
}
.pr-tool-details {
  flex: 1 1 100%;
}
.pr-tool-details summary {
  cursor: pointer;
}
.pr-tool-details pre {
  margin: 4px 0 0;
  white-space: pre-wrap;
  font-size: 12px;
}
@media (hover: hover) {
  .pr-secondary:hover:not(:disabled),
  .pr-file-label:hover,
  .pr-text-button:hover:not(:disabled),
  .pr-icon-button:hover,
  .pr-segment:hover:not([aria-pressed="true"]),
  .pr-library-list button:hover,
  .pr-toc-item:hover {
    background: var(--dsw-alias-interactive-bg-hover);
  }
  .pr-tool-open:hover {
    text-decoration: underline;
  }
}
@media (max-width: 900px) {
  .pr-library-layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .pr-toc {
    display: none;
  }
  .pr-memo-panel {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 2;
    width: min(420px, 100%);
    box-shadow: var(--dsw-elevation-prominent);
  }
  .pr-workspace {
    position: relative;
  }
}
@media (prefers-reduced-motion: reduce) {
  .pr-page *,
  .pr-tool-link * {
    transition: none;
  }
}
`
