export const REMOTE_CSS = `
[data-remote-plugin] .remote-card {
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  padding: 12px;
  margin: 4px 0;
  font-size: 13px;
  line-height: 1.5;
}
[data-remote-plugin] .remote-card.remote-card-waiting {
  border-color: var(--dsw-alias-state-warn-primary);
}
[data-remote-plugin] .remote-head {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 600;
}
[data-remote-plugin] .remote-badge {
  margin-left: auto;
  font-weight: 500;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 999px;
  padding: 0 8px;
}
[data-remote-plugin] .remote-muted {
  color: var(--dsw-alias-label-tertiary);
}
[data-remote-plugin] .remote-summary {
  margin-top: 2px;
  color: var(--dsw-alias-label-secondary);
  font-family: var(--dsw-font-family-mono, ui-monospace, monospace);
  font-size: 12px;
  overflow-wrap: anywhere;
}
[data-remote-plugin] .remote-grid {
  display: grid;
  grid-template-columns: minmax(90px, max-content) 1fr;
  gap: 4px 12px;
  margin-top: 10px;
}
[data-remote-plugin] .remote-grid dt {
  color: var(--dsw-alias-label-tertiary);
}
[data-remote-plugin] .remote-grid dd {
  margin: 0;
  overflow-wrap: anywhere;
}
[data-remote-plugin] .remote-fingerprint {
  font-family: var(--dsw-font-family-mono, ui-monospace, monospace);
  font-size: 12px;
  overflow-wrap: anywhere;
  color: var(--dsw-alias-label-primary);
}
[data-remote-plugin] .remote-field {
  display: grid;
  gap: 4px;
  margin-top: 10px;
}
[data-remote-plugin] .remote-field label {
  color: var(--dsw-alias-label-secondary);
  font-weight: 500;
}
[data-remote-plugin] .remote-input,
[data-remote-plugin] .remote-textarea {
  box-sizing: border-box;
  width: 100%;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  padding: 6px 8px;
  font: inherit;
}
[data-remote-plugin] .remote-input:focus,
[data-remote-plugin] .remote-textarea:focus {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}
[data-remote-plugin] .remote-textarea {
  min-height: 54px;
  resize: vertical;
}
[data-remote-plugin] .remote-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 12px;
}
[data-remote-plugin] .remote-button {
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  padding: 5px 12px;
  font: inherit;
  cursor: pointer;
}
[data-remote-plugin] .remote-button:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
[data-remote-plugin] .remote-button:disabled {
  opacity: 0.55;
  cursor: default;
}
[data-remote-plugin] .remote-button-primary {
  background: var(--dsw-alias-brand-primary);
  border-color: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-label-primary-foreground);
}
[data-remote-plugin] .remote-button-danger {
  color: var(--dsw-alias-state-error-primary);
}
[data-remote-plugin] .remote-error {
  margin-top: 8px;
  color: var(--dsw-alias-state-error-primary);
}
[data-remote-plugin] .remote-warning {
  margin-top: 8px;
  color: var(--dsw-alias-state-warn-label);
}
[data-remote-plugin] .remote-composer-root {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  padding: 8px calc(var(--dsh-composer-side-clearance) + 16px) 12px;
}
[data-remote-plugin] .remote-composer-card {
  overflow: hidden;
  width: 100%;
  max-width: var(--dsh-composer-card-max-width);
  border: 1px solid var(--dsw-alias-state-warn-secondary);
  border-radius: var(--dsw-radius-xl);
  background: var(--dsw-specific-input-major);
  box-shadow: var(--dsw-shadow-lv2);
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
}
[data-remote-plugin] .remote-composer-strip {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  background: var(--dsw-alias-state-warn-tertiary);
  color: var(--dsw-alias-state-warn-primary);
  font-size: 13px;
  line-height: 18px;
}
[data-remote-plugin] .remote-composer-dot {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 999px;
  background: var(--dsw-alias-state-warn-primary);
}
[data-remote-plugin] .remote-composer-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  box-sizing: border-box;
  max-height: var(--dsh-composer-text-max-height);
  overflow-y: auto;
  padding: 12px 16px 4px;
}
[data-remote-plugin] .remote-composer-note {
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 20px;
}
[data-remote-plugin] .remote-composer-title {
  color: var(--dsw-alias-label-primary);
  font-size: 15px;
  font-weight: 500;
  line-height: 24px;
}
[data-remote-plugin] .remote-composer-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 16px 14px;
}
[data-remote-plugin] .remote-composer-button {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 36px;
  border: none;
  border-radius: var(--dsw-radius-md);
  cursor: pointer;
  padding: 0 14px;
  font-size: 14px;
  line-height: 22px;
  color: var(--dsw-alias-label-primary);
  background: transparent;
}
[data-remote-plugin] .remote-composer-button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}
[data-remote-plugin] .remote-composer-button-outline {
  border: 0.5px solid transparent;
  background: transparent;
  box-shadow: inset 0 0 0 var(--dsh-hairline-width, 0.5px) var(--dsw-alias-border-l3);
}
[data-remote-plugin] .remote-composer-button-primary {
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
}
@media (hover: hover) {
  [data-remote-plugin] .remote-composer-button-outline:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover);
  }
  [data-remote-plugin] .remote-composer-button-primary:hover:not(:disabled) {
    background: var(--dsw-alias-button-primary-hover);
  }
}
[data-remote-plugin] .remote-pre {
  margin: 8px 0 0;
  padding: 8px;
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-family: var(--dsw-font-family-mono, ui-monospace, monospace);
  font-size: 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 320px;
  overflow: auto;
}
[data-remote-plugin] .remote-details {
  margin-top: 8px;
}
[data-remote-plugin] .remote-details > summary {
  cursor: pointer;
  color: var(--dsw-alias-label-secondary);
}
[data-remote-plugin] .remote-settings {
  max-width: 680px;
  padding: 4px 0 32px;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.6;
}
[data-remote-plugin] .remote-settings-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.4;
}
[data-remote-plugin] .remote-settings-intro {
  margin: 8px 0 0;
  color: var(--dsw-alias-label-secondary);
}
[data-remote-plugin] .remote-settings-notes {
  margin: 10px 0 0;
  padding-left: 18px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
[data-remote-plugin] .remote-settings-group {
  margin: 22px 0 0;
  padding-top: 16px;
  border-top: 1px solid var(--dsw-alias-border-l2);
}
[data-remote-plugin] .remote-settings-group-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
[data-remote-plugin] .remote-settings-list {
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
}
[data-remote-plugin] .remote-settings-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 8px 6px 12px;
}
[data-remote-plugin] .remote-settings-row + .remote-settings-row {
  border-top: 1px solid var(--dsw-alias-border-l2);
}
[data-remote-plugin] .remote-settings-entry {
  flex: 1;
  min-width: 0;
  font-family: var(--dsw-font-family-mono, ui-monospace, monospace);
  font-size: 12px;
  overflow-wrap: anywhere;
}
[data-remote-plugin] .remote-settings-add {
  display: grid;
  gap: 6px;
  margin-top: 16px;
}
[data-remote-plugin] .remote-settings-label {
  font-weight: 600;
}
[data-remote-plugin] .remote-settings-add-row {
  display: flex;
  gap: 8px;
}
[data-remote-plugin] .remote-settings-add-row .remote-input {
  flex: 1;
  min-width: 0;
  font-family: var(--dsw-font-family-mono, ui-monospace, monospace);
}
[data-remote-plugin] .remote-settings-hint {
  margin: 0;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
}
[data-remote-plugin] .remote-settings-muted {
  margin: 10px 0 0;
  color: var(--dsw-alias-label-tertiary);
}
`
